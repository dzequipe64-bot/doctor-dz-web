import { cert, getApps, initializeApp } from 'npm:firebase-admin@14.5.0/app';
import { getAuth, type DecodedIdToken } from 'npm:firebase-admin@14.5.0/auth';
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.58.0';
import { sendEmail, siteUrl } from '../_shared/email.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-firebase-token',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const professionalRoles = new Set(['doctor', 'lab', 'pharmacy', 'radiology']);
const profileRoles = new Set(['patient', 'doctor', 'lab', 'pharmacy', 'doctor_staff', 'radiology', 'clinic', 'hospital']);
const profileStatuses = new Set(['ready', 'pending', 'blocked']);
const maxDocumentBytes = 5 * 1024 * 1024;

type Context = {
  decoded: DecodedIdToken;
  auth: ReturnType<typeof getAuth>;
  supabase: SupabaseClient;
};

function requiredEnv(name: string) {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing ${name}. Configure it in the Supabase Edge Function secrets.`);
  return value;
}

function getAuthClient() {
  const projectId = requiredEnv('FIREBASE_PROJECT_ID');
  const clientEmail = requiredEnv('FIREBASE_CLIENT_EMAIL');
  const privateKey = requiredEnv('FIREBASE_PRIVATE_KEY').replace(/\\n/g, '\n');
  const app = getApps().find((candidate) => candidate.name === 'doctor-dz-admin-operations') ??
    initializeApp(
      { credential: cert({ projectId, clientEmail, privateKey }), projectId },
      'doctor-dz-admin-operations',
    );
  return getAuth(app);
}

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function getBearerToken(request: Request) {
  return request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1] ?? '';
}

async function getContext(request: Request): Promise<Context> {
  const token = getBearerToken(request);
  if (!token) throw new Response('يلزم تسجيل الدخول إلى حساب Firebase.', { status: 401 });

  const auth = getAuthClient();
  let decoded: DecodedIdToken;
  try {
    decoded = await auth.verifyIdToken(token, true);
  } catch {
    throw new Response('تعذر التحقق من جلسة Firebase. سجّل الدخول مجدداً.', { status: 401 });
  }
  const hasProfileClaims = decoded.role === 'authenticated' && typeof decoded.app_role === 'string';
  if (decoded.admin !== true && !hasProfileClaims) {
    throw new Response('بيانات صلاحية حساب Doctor DZ غير موجودة.', { status: 403 });
  }
  const supabase = createClient(requiredEnv('SUPABASE_URL'), requiredEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return { decoded, auth, supabase };
}

async function requireAdmin(context: Context) {
  const { decoded, auth, supabase } = context;
  const firebaseIdentity = decoded.firebase as Record<string, unknown> | undefined;
  const totpAuthenticated = firebaseIdentity?.sign_in_second_factor === 'totp';
  const now = Math.floor(Date.now() / 1000);
  const recentlyAuthenticated = Number.isInteger(decoded.auth_time) &&
    decoded.auth_time <= now + 30 && now - decoded.auth_time <= 3600;
  if (decoded.admin !== true || !totpAuthenticated || !recentlyAuthenticated) {
    throw new Response('تتطلب هذه العملية حساب إدارة مخولاً وتسجيل دخول حديثاً باستخدام رمز TOTP.', { status: 403 });
  }

  let firebaseUser;
  try {
    firebaseUser = await auth.getUser(decoded.uid);
  } catch {
    throw new Response('تعذر التحقق من حساب الإدارة.', { status: 401 });
  }
  if (firebaseUser.disabled || firebaseUser.customClaims?.admin !== true) {
    throw new Response('حساب الإدارة معطل أو أُزيلت صلاحيته.', { status: 403 });
  }

  const { data: profile, error } = await supabase
    .from('profiles')
    .select('status')
    .eq('user_id', decoded.uid)
    .maybeSingle();
  if (error) throw new Response('تعذر التحقق من ملف حساب الإدارة.', { status: 500 });
  if (profile && profile.status !== 'ready') {
    throw new Response('لا يملك هذا الحساب صلاحية دخول لوحة الإدارة.', { status: 403 });
  }
}

async function verifyUser(context: Context) {
  const { decoded, supabase } = context;
  if (decoded.role !== 'authenticated' || !profileRoles.has(decoded.app_role)) {
    throw new Response('نوع الحساب غير مسموح بإرسال طلب تحقق.', { status: 403 });
  }
  if (!professionalRoles.has(decoded.app_role)) {
    throw new Response('طلبات التحقق مخصصة للحسابات المهنية فقط.', { status: 403 });
  }
  const { data: profile, error } = await supabase
    .from('profiles')
    .select('category, status, full_name, wilaya')
    .eq('user_id', decoded.uid)
    .maybeSingle();
  if (error) throw new Response('تعذر التحقق من ملف الحساب.', { status: 500 });
  if (!profile || profile.category !== decoded.app_role || profile.status === 'blocked') {
    throw new Response('الحساب غير مؤهل لإرسال مستندات التحقق.', { status: 403 });
  }
  if (profile.status === 'ready') {
    throw new Response('الحساب موثّق بالفعل.', { status: 409 });
  }
  return profile;
}

async function verificationStatus(context: Context) {
  const { decoded, supabase } = context;
  if (decoded.role !== 'authenticated' || !professionalRoles.has(decoded.app_role)) {
    return jsonResponse({ error: 'طلبات التحقق مخصصة للحسابات المهنية فقط.' }, 403);
  }
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('category, status')
    .eq('user_id', decoded.uid)
    .maybeSingle();
  if (profileError) return jsonResponse({ error: 'تعذر التحقق من ملف الحساب.' }, 500);
  if (!profile || profile.category !== decoded.app_role || profile.status === 'blocked') {
    return jsonResponse({ error: 'الحساب غير مؤهل لعرض حالة التحقق.' }, 403);
  }

  const { data: submission, error } = await supabase
    .from('verification_submissions')
    .select('status, review_reason, submitted_at, category')
    .eq('user_id', decoded.uid)
    .order('submitted_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return jsonResponse({ error: 'تعذر تحميل حالة طلب التحقق.' }, 500);
  return jsonResponse({ submission: submission ?? null });
}

function validDocument(file: File) {
  return file.size > 0 &&
    file.size <= maxDocumentBytes &&
    ['application/pdf', 'image/jpeg', 'image/png'].includes(file.type);
}

async function hasExpectedSignature(file: File) {
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (file.type === 'application/pdf') return new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-';
  if (file.type === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
}

async function submitVerification(request: Request, context: Context) {
  const profile = await verifyUser(context);
  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (contentLength > maxDocumentBytes + 64 * 1024) {
    return jsonResponse({ error: 'حجم الطلب يتجاوز الحد الأقصى البالغ ٥ ميغابايت.' }, 413);
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonResponse({ error: 'أرسل بيانات الطلب بصيغة النموذج المدعومة.' }, 400);
  }

  const licenseNumber = form.get('license_number');
  const licenseType = form.get('license_type');
  const file = form.get('document');
  if (
    typeof licenseNumber !== 'string' ||
    licenseNumber.trim().length < 2 ||
    licenseNumber.trim().length > 80 ||
    typeof licenseType !== 'string' ||
    licenseType.trim().length < 2 ||
    licenseType.trim().length > 100 ||
    !(file instanceof File) ||
    !validDocument(file)
  ) {
    return jsonResponse({ error: 'أدخل رقم الترخيص ونوعه وأرفق صورة أو PDF بحجم لا يتجاوز ٥ ميغابايت.' }, 400);
  }

  let radiologyDetails: Record<string, string | null> | null = null;
  if (profile.category === 'radiology') {
    const responsibleName = form.get('responsible_person_name');
    const contactPhone = form.get('contact_phone');
    const centerWilaya = form.get('center_wilaya');
    const commune = form.get('commune');
    const streetAddress = form.get('street_address');
    const equipmentSummary = form.get('equipment_summary');
    if (
      typeof responsibleName !== 'string' ||
      responsibleName.trim().length < 2 ||
      responsibleName.trim().length > 160 ||
      typeof contactPhone !== 'string' ||
      contactPhone.trim().length < 6 ||
      contactPhone.trim().length > 32 ||
      typeof centerWilaya !== 'string' ||
      centerWilaya.trim().length < 2 ||
      centerWilaya.trim().length > 80 ||
      typeof commune !== 'string' ||
      commune.trim().length < 2 ||
      commune.trim().length > 120 ||
      typeof streetAddress !== 'string' ||
      streetAddress.trim().length < 5 ||
      streetAddress.trim().length > 300 ||
      (typeof equipmentSummary !== 'string' && equipmentSummary !== null) ||
      (typeof equipmentSummary === 'string' && equipmentSummary.trim().length > 500)
    ) {
      return jsonResponse({ error: 'أدخل بيانات مركز الأشعة المطلوبة وبأطوال صالحة.' }, 400);
    }
    const { data: canonicalWilaya, error: wilayaError } = await context.supabase
      .from('algerian_wilayas')
      .select('name')
      .eq('name', centerWilaya.trim())
      .maybeSingle();
    if (wilayaError || !canonicalWilaya) {
      return jsonResponse({ error: 'اختر ولاية مركز الأشعة من القائمة المعتمدة.' }, 400);
    }
    radiologyDetails = {
      responsible_person_name: responsibleName.trim(),
      contact_phone: contactPhone.trim(),
      center_wilaya: centerWilaya.trim(),
      commune: commune.trim(),
      street_address: streetAddress.trim(),
      equipment_summary: typeof equipmentSummary === 'string' && equipmentSummary.trim()
        ? equipmentSummary.trim()
        : null,
    };
  }
  if (!await hasExpectedSignature(file)) {
    return jsonResponse({ error: 'صيغة المستند المرفق غير صالحة.' }, 400);
  }

  const { data: existing, error: existingError } = await context.supabase
    .from('verification_submissions')
    .select('id')
    .eq('user_id', context.decoded.uid)
    .eq('status', 'pending')
    .maybeSingle();
  if (existingError) return jsonResponse({ error: 'تعذر التحقق من الطلبات السابقة.' }, 500);
  if (existing) return jsonResponse({ error: 'لديك طلب تحقق قيد المراجعة بالفعل.' }, 409);

  const extension = file.type === 'application/pdf' ? 'pdf' : file.type === 'image/png' ? 'png' : 'jpg';
  const path = `${context.decoded.uid}/${crypto.randomUUID()}.${extension}`;
  const { error: uploadError } = await context.supabase.storage
    .from('verification-documents')
    .upload(path, file, { contentType: file.type, upsert: false });
  if (uploadError) return jsonResponse({ error: 'تعذر حفظ مستند التحقق بصورة آمنة.' }, 500);

  const { data, error } = await context.supabase
    .from('verification_submissions')
    .insert({
      user_id: context.decoded.uid,
      category: profile.category,
      license_number: licenseNumber.trim(),
      license_type: licenseType.trim(),
      document_path: path,
      ...(radiologyDetails ?? {}),
    })
    .select('id')
    .single();
  if (error) {
    await context.supabase.storage.from('verification-documents').remove([path]);
    return jsonResponse({ error: error.code === '23505' ? 'لديك طلب تحقق قيد المراجعة بالفعل.' : 'تعذر تسجيل طلب التحقق.' }, error.code === '23505' ? 409 : 500);
  }
  if (radiologyDetails) {
    const { error: profileUpdateError } = await context.supabase
      .from('profiles')
      .update({ wilaya: radiologyDetails.center_wilaya, updated_at: new Date().toISOString() })
      .eq('user_id', context.decoded.uid)
      .eq('category', 'radiology');
    if (profileUpdateError) {
      await context.supabase.storage.from('verification-documents').remove([path]);
      await context.supabase.from('verification_submissions').delete().eq('id', data.id);
      return jsonResponse({ error: 'تعذر حفظ ولاية مركز الأشعة بصورة آمنة.' }, 500);
    }
  }
  return jsonResponse({ ok: true, submission_id: data.id, status: 'pending' });
}

type TriageFlag = { severity: 'ok' | 'warn' | 'block'; reasons: string[] };

// Refreshes the review flags (best effort: a failure must never block the admin screens) and
// returns them keyed by request id. Flags only guide the reviewer; they never decide anything.
async function loadTriage(supabase: SupabaseClient, kind: 'verification' | 'manual_payment'): Promise<Map<string, TriageFlag>> {
  await supabase.rpc('run_review_triage');
  const { data } = await supabase.from('review_triage_flags').select('target_id, severity, reasons').eq('kind', kind);
  return new Map((data ?? []).map((row) => [row.target_id as string, { severity: row.severity, reasons: row.reasons ?? [] } as TriageFlag]));
}

function triageSummary(flags: Iterable<TriageFlag>) {
  const summary = { total: 0, ok: 0, warn: 0, block: 0 };
  for (const flag of flags) {
    summary.total += 1;
    summary[flag.severity] += 1;
  }
  return summary;
}

async function getDashboard(supabase: SupabaseClient) {
  const triage = await loadTriage(supabase, 'verification');
  const [
    profiles,
    pendingProfiles,
    blockedProfiles,
    pendingSubmissions,
    visibleResults,
    hiddenResults,
    declinedResults,
    queue,
    audit,
  ] = await Promise.all([
    supabase.from('profiles').select('user_id', { count: 'exact', head: true }),
    supabase.from('profiles').select('user_id', { count: 'exact', head: true }).eq('status', 'pending'),
    supabase.from('profiles').select('user_id', { count: 'exact', head: true }).eq('status', 'blocked'),
    supabase.from('verification_submissions').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    supabase.from('lab_results').select('id', { count: 'exact', head: true }).eq('visibility', 'visible'),
    supabase.from('lab_results').select('id', { count: 'exact', head: true }).eq('visibility', 'hidden'),
    supabase.from('lab_results').select('id', { count: 'exact', head: true }).eq('visibility', 'declined'),
    supabase.from('verification_submissions')
      .select('id, user_id, category, license_number, license_type, status, submitted_at, responsible_person_name, contact_phone, center_wilaya, commune, street_address, equipment_summary')
      .eq('status', 'pending')
      .order('submitted_at', { ascending: true })
      .limit(30),
    supabase.from('admin_audit_log')
      .select('id, actor_id, action, target_id, metadata, created_at')
      .order('created_at', { ascending: false })
      .limit(20),
  ]);
  const results = [profiles, pendingProfiles, blockedProfiles, pendingSubmissions, visibleResults, hiddenResults, declinedResults, queue, audit];
  if (results.some((result) => result.error)) {
    throw new Response('تعذر تحميل بيانات لوحة الإدارة.', { status: 500 });
  }

  const queued = queue.data ?? [];
  const userIds = [...new Set(queued.map((entry) => entry.user_id))];
  const { data: applicants, error: applicantsError } = userIds.length
    ? await supabase.from('profiles')
      .select('user_id, full_name, email, category')
      .in('user_id', userIds)
    : { data: [], error: null };
  if (applicantsError) throw new Response('تعذر تحميل بيانات طالبي التحقق.', { status: 500 });
  const applicantById = new Map((applicants ?? []).map((profile) => [profile.user_id, profile]));

  return {
    overview: {
      total_users: profiles.count ?? 0,
      pending_users: pendingProfiles.count ?? 0,
      blocked_users: blockedProfiles.count ?? 0,
      pending_verifications: pendingSubmissions.count ?? 0,
      result_status_counts: {
        visible: visibleResults.count ?? 0,
        hidden: hiddenResults.count ?? 0,
        declined: declinedResults.count ?? 0,
      },
    },
    triage_summary: triageSummary(triage.values()),
    verifications: queued.map((entry) => ({
      ...entry,
      applicant: applicantById.get(entry.user_id) ?? null,
      triage: triage.get(entry.id) ?? null,
    })),
    audit: audit.data ?? [],
  };
}

async function listUsers(body: Record<string, unknown>, supabase: SupabaseClient) {
  const query = typeof body.query === 'string' ? body.query.trim() : '';
  const role = typeof body.role === 'string' ? body.role : '';
  const status = typeof body.status === 'string' ? body.status : '';
  if (
    query.length > 100 ||
    !/^[\p{L}\p{N}\s@._+-]*$/u.test(query) ||
    (role && !profileRoles.has(role)) ||
    (status && !profileStatuses.has(status))
  ) {
    return jsonResponse({ error: 'مرشحات البحث غير صالحة.' }, 400);
  }

  let usersQuery = supabase
    .from('profiles')
    .select('user_id, full_name, email, category, status, created_at')
    .order('created_at', { ascending: false })
    .limit(50);
  if (role) usersQuery = usersQuery.eq('category', role);
  if (status) usersQuery = usersQuery.eq('status', status);
  if (query) {
    const escaped = query.replace(/[%_\\]/g, '\\$&');
    usersQuery = usersQuery.or(`full_name.ilike.%${escaped}%,email.ilike.%${escaped}%`);
  }
  const { data, error } = await usersQuery;
  if (error) return jsonResponse({ error: 'تعذر البحث في دليل المستخدمين.' }, 500);
  return jsonResponse({ users: data ?? [] });
}

async function changeUserStatus(body: Record<string, unknown>, context: Context) {
  if (typeof body.user_id !== 'string' || body.user_id.length < 4 || body.user_id.length > 128 || typeof body.blocked !== 'boolean') {
    return jsonResponse({ error: 'بيانات تغيير حالة المستخدم غير صالحة.' }, 400);
  }
  if (body.user_id === context.decoded.uid) {
    return jsonResponse({ error: 'لا يمكن تغيير حالة حساب الإدارة المستخدم حالياً.' }, 400);
  }
  const { data: target, error: targetError } = await context.supabase
    .from('profiles')
    .select('user_id, status')
    .eq('user_id', body.user_id)
    .maybeSingle();
  if (targetError) return jsonResponse({ error: 'تعذر التحقق من ملف المستخدم.' }, 500);
  if (!target) return jsonResponse({ error: 'لم يُعثر على ملف المستخدم.' }, 404);

  try {
    const user = await context.auth.getUser(body.user_id);
    if (user.user.customClaims?.admin === true) {
      return jsonResponse({ error: 'أزل صلاحية الإدارة أولاً قبل إيقاف الحساب.' }, 409);
    }
  } catch {
    return jsonResponse({ error: 'تعذر التحقق من هوية المستخدم.' }, 404);
  }

  const { error } = await context.supabase.rpc('admin_set_user_blocked', {
    p_actor_id: context.decoded.uid,
    p_target_id: body.user_id,
    p_blocked: body.blocked,
  });
  if (error) return jsonResponse({ error: error.message.includes('already') ? 'الحساب متوقف بالفعل أو حالته تغيرت.' : 'تعذر تغيير حالة المستخدم.' }, 409);
  return jsonResponse({ ok: true, blocked: body.blocked });
}

async function changeAdminRole(body: Record<string, unknown>, context: Context, grant: boolean) {
  const targetId = body.user_id;
  if (typeof targetId !== 'string' || !/^[A-Za-z0-9:_-]{4,128}$/.test(targetId)) {
    return jsonResponse({ error: 'أدخل معرّف حساب Firebase صالحاً.' }, 400);
  }
  if (targetId === context.decoded.uid) {
    return jsonResponse({ error: 'لا يمكن تغيير صلاحية حساب الإدارة المستخدم حالياً.' }, 400);
  }

  const { data: profile, error: profileError } = await context.supabase
    .from('profiles')
    .select('status')
    .eq('user_id', targetId)
    .maybeSingle();
  if (profileError) return jsonResponse({ error: 'تعذر التحقق من ملف الحساب.' }, 500);
  if (!profile || (grant && profile.status !== 'ready')) {
    return jsonResponse({ error: grant ? 'يمكن ترقية حساب جاهز فقط.' : 'لم يُعثر على ملف المستخدم.' }, 404);
  }

  let target;
  try {
    target = await context.auth.getUser(targetId);
  } catch {
    return jsonResponse({ error: 'تعذر التحقق من هوية المستخدم.' }, 404);
  }
  const previousClaims = target.customClaims ?? {};
  const wasAdmin = previousClaims.admin === true;
  if (wasAdmin === grant) return jsonResponse({ error: grant ? 'الحساب مخول للإدارة بالفعل.' : 'الحساب لا يملك صلاحية الإدارة.' }, 409);

  try {
    await context.auth.setCustomUserClaims(targetId, { ...previousClaims, admin: grant });
  } catch {
    return jsonResponse({ error: 'تعذر تحديث صلاحية Firebase.' }, 500);
  }
  const { error: auditError } = await context.supabase.from('admin_audit_log').insert({
    actor_id: context.decoded.uid,
    action: grant ? 'admin.role.granted' : 'admin.role.revoked',
    target_id: targetId,
    metadata: {},
  });
  if (auditError) {
    try {
      await context.auth.setCustomUserClaims(targetId, previousClaims);
    } catch {
      return jsonResponse({ error: 'تغيرت صلاحية Firebase لكن تعذر تسجيل التدقيق أو التراجع؛ أوقف العمليات وراجع سجل الخادم.' }, 500);
    }
    return jsonResponse({ error: 'تعذر تسجيل إجراء التدقيق؛ تم التراجع عن تغيير الصلاحية.' }, 500);
  }
  return jsonResponse({ ok: true, admin: grant });
}

// Tells the account owner about an admin decision. Generic wording only: the reason stays in the app.
async function notifyDecisionByEmail(supabase: SupabaseClient, userId: string | null, subject: string, message: string) {
  if (!userId) return;
  const { data } = await supabase.from('profiles').select('email').eq('user_id', userId).maybeSingle();
  await sendEmail(data?.email, subject, `${message}

${siteUrl}

Doctor DZ`);
}

async function reviewVerification(body: Record<string, unknown>, context: Context) {
  const submissionId = body.submission_id;
  const decision = body.decision;
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (
    typeof submissionId !== 'string' ||
    !/^[0-9a-f-]{36}$/i.test(submissionId) ||
    (decision !== 'approved' && decision !== 'rejected') ||
    reason.length > 500 ||
    (decision === 'rejected' && reason.length < 3)
  ) {
    return jsonResponse({ error: 'أدخل قراراً صالحاً وسبباً عربياً عند الرفض.' }, 400);
  }
  const { data: submissionOwner } = await context.supabase.from('verification_submissions').select('user_id').eq('id', submissionId).maybeSingle();
  const { error } = await context.supabase.rpc('admin_review_verification', {
    p_submission_id: submissionId,
    p_actor_id: context.decoded.uid,
    p_decision: decision,
    p_reason: reason || null,
  });
  if (error) return jsonResponse({ error: 'تعذر حفظ قرار المراجعة. قد يكون الطلب قد عولج مسبقاً.' }, 409);
  await notifyDecisionByEmail(
    context.supabase,
    submissionOwner?.user_id ?? null,
    decision === 'approved' ? 'تم اعتماد حسابك المهني' : 'نتيجة مراجعة حسابك المهني',
    decision === 'approved'
      ? 'تمت الموافقة على طلب التحقق من حسابك، ويمكنك الآن استعمال خدماتك المهنية على Doctor DZ.'
      : 'تمت مراجعة طلب التحقق من حسابك ولم يُعتمد. افتح التطبيق لمعرفة السبب وإعادة الإرسال.',
  );
  return jsonResponse({ ok: true, status: decision });
}

async function signedDocument(body: Record<string, unknown>, supabase: SupabaseClient) {
  const submissionId = body.submission_id;
  if (typeof submissionId !== 'string' || !/^[0-9a-f-]{36}$/i.test(submissionId)) {
    return jsonResponse({ error: 'معرّف طلب التحقق غير صالح.' }, 400);
  }
  const { data: submission, error } = await supabase
    .from('verification_submissions')
    .select('document_path')
    .eq('id', submissionId)
    .maybeSingle();
  if (error || !submission) return jsonResponse({ error: 'لم يُعثر على مستند التحقق.' }, 404);
  const { data, error: signingError } = await supabase.storage
    .from('verification-documents')
    .createSignedUrl(submission.document_path, 60);
  if (signingError || !data?.signedUrl) return jsonResponse({ error: 'تعذر إنشاء رابط آمن للمستند.' }, 500);
  return jsonResponse({ url: data.signedUrl, expires_in: 60 });
}

async function manualPaymentQueue(supabase: SupabaseClient) {
  const { data: submissions, error: submissionError } = await supabase
    .from('manual_payment_submissions')
    .select('id, user_id, payment_attempt_id, submitted_at')
    .eq('status', 'pending')
    .order('submitted_at', { ascending: true })
    .limit(50);
  if (submissionError) return jsonResponse({ error: 'تعذر تحميل طلبات التحويل قيد المراجعة.' }, 500);
  const queue = submissions ?? [];
  if (!queue.length) return jsonResponse({ requests: [] });
  const triage = await loadTriage(supabase, 'manual_payment');

  const attemptIds = queue.map((entry) => entry.payment_attempt_id);
  const userIds = [...new Set(queue.map((entry) => entry.user_id))];
  const [attemptsResult, profilesResult] = await Promise.all([
    supabase.from('payment_attempts')
      .select('id, user_id, plan_id, amount_dzd')
      .in('id', attemptIds),
    supabase.from('profiles')
      .select('user_id, full_name, email, category, wilaya')
      .in('user_id', userIds),
  ]);
  if (attemptsResult.error || profilesResult.error) {
    return jsonResponse({ error: 'تعذر تحميل بيانات طلبات التحويل.' }, 500);
  }
  const attempts = attemptsResult.data ?? [];
  const planIds = [...new Set(attempts.map((attempt) => attempt.plan_id))];
  const { data: plans, error: plansError } = planIds.length
    ? await supabase.from('subscription_plans').select('id, name').in('id', planIds)
    : { data: [], error: null };
  if (plansError) return jsonResponse({ error: 'تعذر تحميل أسماء الخطط.' }, 500);

  const attemptById = new Map(attempts.map((attempt) => [attempt.id, attempt]));
  const profileById = new Map((profilesResult.data ?? []).map((profile) => [profile.user_id, profile]));
  const planById = new Map((plans ?? []).map((plan) => [plan.id, plan]));
  return jsonResponse({
    requests: queue.map((submission) => {
      const attempt = attemptById.get(submission.payment_attempt_id);
      const profile = profileById.get(submission.user_id);
      return {
        id: submission.id,
        submitted_at: submission.submitted_at,
        user: profile ?? null,
        amount_dzd: attempt?.amount_dzd ?? null,
        plan: attempt ? planById.get(attempt.plan_id) ?? null : null,
        triage: triage.get(submission.id) ?? null,
      };
    }),
  });
}

async function manualPaymentProof(body: Record<string, unknown>, supabase: SupabaseClient) {
  if (typeof body.submission_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.submission_id)) {
    return jsonResponse({ error: 'معرّف طلب التحويل غير صالح.' }, 400);
  }
  const { data: submission, error } = await supabase
    .from('manual_payment_submissions')
    .select('proof_path')
    .eq('id', body.submission_id)
    .eq('status', 'pending')
    .maybeSingle();
  if (error || !submission) return jsonResponse({ error: 'لم يُعثر على إثبات تحويل قيد المراجعة.' }, 404);
  const { data, error: signingError } = await supabase.storage
    .from('manual-payment-proofs')
    .createSignedUrl(submission.proof_path, 60);
  if (signingError || !data?.signedUrl) return jsonResponse({ error: 'تعذر إنشاء رابط آمن لإثبات التحويل.' }, 500);
  return jsonResponse({ url: data.signedUrl, expires_in: 60 });
}

async function reviewManualPayment(body: Record<string, unknown>, context: Context) {
  if (typeof body.submission_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.submission_id) ||
      !['approved', 'rejected'].includes(String(body.decision)) ||
      (body.reason !== undefined && typeof body.reason !== 'string') ||
      (typeof body.reason === 'string' && body.reason.length > 500) ||
      (body.decision === 'rejected' && (typeof body.reason !== 'string' || body.reason.trim().length < 3))) {
    return jsonResponse({ error: 'قرار مراجعة إثبات التحويل أو سببه غير صالح.' }, 400);
  }
  const { data: paymentOwner } = await context.supabase.from('manual_payment_submissions').select('user_id').eq('id', body.submission_id).maybeSingle();
  const { error } = await context.supabase.rpc('review_manual_payment', {
    p_submission_id: body.submission_id,
    p_actor_id: context.decoded.uid,
    p_decision: body.decision,
    p_reason: typeof body.reason === 'string' ? body.reason.trim() || null : null,
  });
  if (error) {
    if (error.code === 'P0002') return jsonResponse({ error: 'طلب الدفع غير موجود أو تمت مراجعته مسبقاً.' }, 409);
    return jsonResponse({ error: 'تعذر حفظ قرار مراجعة إثبات التحويل.' }, 500);
  }
  await notifyDecisionByEmail(
    context.supabase,
    paymentOwner?.user_id ?? null,
    body.decision === 'approved' ? 'تم تفعيل اشتراكك' : 'نتيجة مراجعة إثبات الدفع',
    body.decision === 'approved'
      ? 'تمت الموافقة على إثبات الدفع وتفعيل اشتراكك على Doctor DZ.'
      : 'لم يُقبل إثبات الدفع المرسل. افتح التطبيق لمعرفة السبب وإرسال إثبات جديد.',
  );
  return jsonResponse({ ok: true, status: body.decision });
}

async function searchSubscriptionUsers(body: Record<string, unknown>, supabase: SupabaseClient) {
  const query = typeof body.query === 'string' ? body.query.trim() : '';
  if (query.length < 2 || query.length > 100 || !/^[\p{L}\p{N}\s@._:+-]+$/u.test(query)) {
    return jsonResponse({ error: 'أدخل اسم المستخدم أو بريده أو معرّفه (حرفان على الأقل).' }, 400);
  }
  const escaped = query.replace(/[%_\\]/g, '\\$&');
  const { data, error } = await supabase
    .from('profiles')
    .select('user_id, full_name, email, category')
    .in('category', [...professionalRoles])
    .eq('status', 'ready')
    .or(`full_name.ilike.%${escaped}%,email.ilike.%${escaped}%,user_id.eq.${escaped}`)
    .order('full_name', { ascending: true })
    .limit(20);
  if (error) return jsonResponse({ error: 'تعذر البحث عن الحسابات المهنية المؤهلة.' }, 500);
  return jsonResponse({ users: data ?? [] });
}

async function grantSubscription(body: Record<string, unknown>, context: Context) {
  if (typeof body.user_id !== 'string' || body.user_id.length < 4 || body.user_id.length > 128 ||
      typeof body.plan_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.plan_id) ||
      typeof body.reason !== 'string' || body.reason.trim().length < 3 || body.reason.length > 500) {
    return jsonResponse({ error: 'بيانات منح الاشتراك غير صالحة.' }, 400);
  }
  const { data, error } = await context.supabase.rpc('admin_grant_subscription', {
    p_user_id: body.user_id.trim(),
    p_plan_id: body.plan_id,
    p_actor_id: context.decoded.uid,
    p_reason: body.reason.trim(),
  });
  if (error) {
    if (error.code === 'P0002') return jsonResponse({ error: 'الحساب غير موجود أو غير مؤهل لمنح اشتراك.' }, 404);
    if (error.code === '22023') return jsonResponse({ error: 'الخطة غير متاحة لهذه الفئة أو بيانات المنح غير صالحة.' }, 400);
    return jsonResponse({ error: 'تعذر منح الاشتراك أو تمديده.' }, 500);
  }
  return jsonResponse({ ok: true, subscription: data });
}

async function financeData(body: Record<string, unknown>, supabase: SupabaseClient) {
  const query = typeof body.query === 'string' ? body.query.trim() : '';
  const status = typeof body.status === 'string' ? body.status : '';
  if (query.length > 100 || !/^[\p{L}\p{N}\s@._:+-]*$/u.test(query) ||
      (status && !['pending', 'processing', 'paid', 'failed', 'canceled', 'active', 'expired'].includes(status))) {
    return jsonResponse({ error: 'مرشحات البحث المالي غير صالحة.' }, 400);
  }

  let profileQuery = supabase.from('profiles').select('user_id, full_name, category, wilaya').limit(100);
  if (query) {
    const escaped = query.replace(/[%_\\]/g, '\\$&');
    profileQuery = profileQuery.or(`full_name.ilike.%${escaped}%,email.ilike.%${escaped}%,user_id.eq.${escaped}`);
  }
  const [plansResult, profilesResult, refundsResult] = await Promise.all([
    supabase.from('subscription_plans').select('id, plan_key, name, description, audience, duration_months, price_dzd, promo_price_dzd, enabled').order('created_at', { ascending: true }),
    profileQuery,
    supabase.from('refund_records').select('id, payment_attempt_id, external_status, reference, note, created_at').order('created_at', { ascending: false }).limit(100),
  ]);
  if (plansResult.error || profilesResult.error || refundsResult.error) return jsonResponse({ error: 'تعذر تحميل بيانات الاشتراكات والمدفوعات.' }, 500);

  const profiles = profilesResult.data ?? [];
  const ids = profiles.map((profile) => profile.user_id);
  const plans = plansResult.data ?? [];
  let attemptsQuery = supabase.from('payment_attempts')
    .select('id, user_id, plan_id, provider, status, amount_dzd, currency, provider_checkout_id, created_at, paid_at')
    .order('created_at', { ascending: false }).limit(100);
  let subscriptionsQuery = supabase.from('subscriptions')
    .select('id, user_id, plan_id, payment_attempt_id, status, starts_at, ends_at, canceled_at, expired_at, source, granted_by, grant_reason')
    .order('created_at', { ascending: false }).limit(100);
  if (query) {
    if (ids.length === 0) return jsonResponse({ plans, attempts: [], subscriptions: [], refunds: refundsResult.data ?? [] });
    attemptsQuery = attemptsQuery.in('user_id', ids);
    subscriptionsQuery = subscriptionsQuery.in('user_id', ids);
  }
  if (['pending', 'processing', 'paid', 'failed', 'canceled'].includes(status)) attemptsQuery = attemptsQuery.eq('status', status);
  if (['active', 'expired', 'canceled'].includes(status)) subscriptionsQuery = subscriptionsQuery.eq('status', status);
  const [attemptsResult, subscriptionsResult] = await Promise.all([attemptsQuery, subscriptionsQuery]);
  if (attemptsResult.error || subscriptionsResult.error) return jsonResponse({ error: 'تعذر تحميل سجلات الدفع والاشتراك.' }, 500);
  const profileById = new Map(profiles.map((profile) => [profile.user_id, profile]));
  const planById = new Map(plans.map((plan) => [plan.id, plan]));
  return jsonResponse({
    plans,
    attempts: (attemptsResult.data ?? []).map((attempt) => ({
      ...attempt,
      user: profileById.get(attempt.user_id) ?? null,
      plan: planById.get(attempt.plan_id) ?? null,
    })),
    subscriptions: (subscriptionsResult.data ?? []).map((subscription) => ({
      ...subscription,
      user: profileById.get(subscription.user_id) ?? null,
      plan: planById.get(subscription.plan_id) ?? null,
    })),
    refunds: refundsResult.data ?? [],
  });
}

async function savePlan(body: Record<string, unknown>, context: Context) {
  const isValidId = body.plan_id === null || body.plan_id === undefined ||
    (typeof body.plan_id === 'string' && /^[0-9a-f-]{36}$/i.test(body.plan_id));
  if (!isValidId || typeof body.plan_key !== 'string' || typeof body.name !== 'string' ||
      typeof body.description !== 'string' ||
      !['patient_advanced', 'professional_advertising', 'doctor', 'pharmacy', 'lab', 'radiology'].includes(String(body.audience)) ||
      ![1, 12].includes(Number(body.duration_months)) || !Number.isInteger(body.price_dzd) ||
      (body.promo_price_dzd !== null && body.promo_price_dzd !== undefined && !Number.isInteger(body.promo_price_dzd)) ||
      typeof body.enabled !== 'boolean') return jsonResponse({ error: 'بيانات الخطة غير صالحة.' }, 400);
  const { error } = await context.supabase.rpc('admin_upsert_plan', {
    p_actor_id: context.decoded.uid,
    p_plan_id: body.plan_id ?? null,
    p_plan_key: body.plan_key,
    p_name: body.name,
    p_description: body.description,
    p_audience: body.audience,
    p_duration_months: Number(body.duration_months),
    p_price_dzd: body.price_dzd,
    p_promo_price_dzd: body.promo_price_dzd ?? null,
    p_enabled: body.enabled,
  });
  if (error) return jsonResponse({ error: 'تعذر حفظ الخطة. تحقق من السعر والاسم والمعرّف الفريد.' }, 409);
  return jsonResponse({ ok: true });
}

async function cancelSubscription(body: Record<string, unknown>, context: Context) {
  if (typeof body.subscription_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.subscription_id)) {
    return jsonResponse({ error: 'معرّف الاشتراك غير صالح.' }, 400);
  }
  const { error } = await context.supabase.rpc('admin_cancel_subscription', {
    p_subscription_id: body.subscription_id,
    p_actor_id: context.decoded.uid,
  });
  if (error) return jsonResponse({ error: 'تعذر إلغاء الاشتراك؛ قد لا يكون نشطاً.' }, 409);
  return jsonResponse({ ok: true });
}

async function recordRefund(body: Record<string, unknown>, context: Context) {
  if (typeof body.payment_attempt_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.payment_attempt_id) ||
      typeof body.reference !== 'string' || typeof body.note !== 'string' ||
      !['recorded', 'pending', 'completed', 'failed'].includes(String(body.external_status))) {
    return jsonResponse({ error: 'بيانات سجل الاسترداد غير صالحة.' }, 400);
  }
  const { error } = await context.supabase.rpc('admin_record_refund', {
    p_payment_attempt_id: body.payment_attempt_id,
    p_actor_id: context.decoded.uid,
    p_external_status: body.external_status,
    p_reference: body.reference,
    p_note: body.note,
  });
  if (error) return jsonResponse({ error: 'تعذر تسجيل الإحالة اليدوية للاسترداد.' }, 409);
  return jsonResponse({ ok: true, automated: false });
}

async function contentData(supabase: SupabaseClient) {
  const [banners, professionals] = await Promise.all([
    supabase.from('public_banners').select('id, title, body, destination_url, active, starts_at, ends_at').order('created_at', { ascending: false }).limit(100),
    supabase.from('profiles').select('user_id, full_name, category, status, wilaya, specialty, directory_visible')
      .in('category', ['doctor', 'lab', 'pharmacy', 'radiology']).order('created_at', { ascending: false }).limit(100),
  ]);
  if (banners.error || professionals.error) return jsonResponse({ error: 'تعذر تحميل محتوى المنصة والدليل.' }, 500);
  return jsonResponse({ banners: banners.data ?? [], professionals: professionals.data ?? [] });
}

async function saveBanner(body: Record<string, unknown>, context: Context) {
  const validId = body.banner_id === null || body.banner_id === undefined ||
    (typeof body.banner_id === 'string' && /^[0-9a-f-]{36}$/i.test(body.banner_id));
  const startsAt = body.starts_at ? new Date(String(body.starts_at)) : null;
  const endsAt = body.ends_at ? new Date(String(body.ends_at)) : null;
  if (!validId || typeof body.title !== 'string' || typeof body.body !== 'string' ||
      typeof body.destination_url !== 'string' || typeof body.active !== 'boolean' ||
      (body.starts_at && Number.isNaN(startsAt?.getTime())) || (body.ends_at && Number.isNaN(endsAt?.getTime()))) {
    return jsonResponse({ error: 'بيانات المحتوى أو الوقت غير صالحة.' }, 400);
  }
  const { error } = await context.supabase.rpc('admin_save_banner', {
    p_actor_id: context.decoded.uid,
    p_banner_id: body.banner_id ?? null,
    p_title: body.title,
    p_body: body.body,
    p_destination_url: body.destination_url,
    p_active: body.active,
    p_starts_at: startsAt?.toISOString() ?? null,
    p_ends_at: endsAt?.toISOString() ?? null,
  });
  if (error) return jsonResponse({ error: 'تعذر حفظ المحتوى. تأكد من صحة النص ورابط HTTPS والفترة الزمنية.' }, 409);
  return jsonResponse({ ok: true });
}

async function deleteBanner(body: Record<string, unknown>, context: Context) {
  if (typeof body.banner_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.banner_id)) return jsonResponse({ error: 'معرّف المحتوى غير صالح.' }, 400);
  const { error } = await context.supabase.rpc('admin_delete_banner', { p_actor_id: context.decoded.uid, p_banner_id: body.banner_id });
  if (error) return jsonResponse({ error: 'تعذر حذف المحتوى.' }, 409);
  return jsonResponse({ ok: true });
}

async function setDirectoryProfile(body: Record<string, unknown>, context: Context) {
  if (typeof body.user_id !== 'string' || !/^[A-Za-z0-9:_-]{4,128}$/.test(body.user_id) ||
      typeof body.visible !== 'boolean' || typeof body.wilaya !== 'string' || typeof body.specialty !== 'string') {
    return jsonResponse({ error: 'بيانات الدليل المهني غير صالحة.' }, 400);
  }
  const { error } = await context.supabase.rpc('admin_set_directory_profile', {
    p_actor_id: context.decoded.uid,
    p_user_id: body.user_id,
    p_visible: body.visible,
    p_wilaya: body.wilaya || null,
    p_specialty: body.specialty || null,
  });
  if (error) return jsonResponse({ error: 'تعذر تحديث بيانات الدليل.' }, 409);
  return jsonResponse({ ok: true });
}

async function reports(body: Record<string, unknown>, supabase: SupabaseClient) {
  if (typeof body.start !== 'string' || typeof body.end !== 'string' ||
      Number.isNaN(Date.parse(body.start)) || Number.isNaN(Date.parse(body.end))) {
    return jsonResponse({ error: 'حدد بداية ونهاية صالحتين للفترة.' }, 400);
  }
  const { data, error } = await supabase.rpc('admin_get_reports', {
    p_start: new Date(body.start).toISOString(),
    p_end: new Date(body.end).toISOString(),
  });
  if (error || !data) return jsonResponse({ error: 'تعذر إعداد التقرير من قاعدة البيانات؛ لم تُعرض أرقام بديلة.' }, 500);
  return jsonResponse({ report: data });
}

async function deletionRequests(supabase: SupabaseClient) {
  const { data, error } = await supabase
    .from('account_deletion_requests')
    .select('user_id, reason, requested_at, profile:profiles(full_name, email, category)')
    .eq('status', 'pending')
    .order('requested_at', { ascending: true })
    .limit(100);
  if (error) return jsonResponse({ error: 'تعذر تحميل طلبات حذف الحسابات.' }, 500);
  return jsonResponse({ requests: data });
}

async function completeDeletion(body: Record<string, unknown>, context: Context) {
  const userId = body.user_id;
  if (typeof userId !== 'string' || userId.length < 4 || userId.length > 128) {
    return jsonResponse({ error: 'معرّف الحساب غير صالح.' }, 400);
  }
  if (userId === context.decoded.uid) return jsonResponse({ error: 'لا يمكن حذف حساب الإدارة المستخدم حالياً.' }, 400);

  const isMissingUser = (error: unknown) => (error as { code?: string })?.code === 'auth/user-not-found';
  let identityExists = true;
  try {
    const firebaseUser = await context.auth.getUser(userId);
    if (firebaseUser.customClaims?.admin === true) {
      return jsonResponse({ error: 'أزل صلاحية الإدارة أولاً قبل حذف الحساب.' }, 409);
    }
  } catch (error) {
    if (!isMissingUser(error)) return jsonResponse({ error: 'تعذر التحقق من هوية المستخدم.' }, 502);
    identityExists = false;
  }

  const { data: request, error: requestError } = await context.supabase
    .from('account_deletion_requests').select('user_id').eq('user_id', userId).eq('status', 'pending').maybeSingle();
  if (requestError) return jsonResponse({ error: 'تعذر التحقق من طلب الحذف.' }, 500);
  if (!request) return jsonResponse({ error: 'لا يوجد طلب حذف معلّق لهذا الحساب.' }, 404);

  // Sign-in is closed first; every later step can be repeated if one fails.
  if (identityExists) {
    await context.auth.updateUser(userId, { disabled: true });
    await context.auth.revokeRefreshTokens(userId);
  }
  const { data: media, error: eraseError } = await context.supabase.rpc('erase_account_personal_data', {
    p_user_id: userId,
    p_admin_id: context.decoded.uid,
  });
  if (eraseError) return jsonResponse({ error: 'أُوقف تسجيل الدخول لكن تعذر مسح البيانات. أعد المحاولة.' }, 500);
  if (Array.isArray(media) && media.length) {
    const { error: removeError } = await context.supabase.storage.from('professional-media').remove(media);
    if (removeError) console.error('account erasure could not remove public images', removeError);
  }
  if (identityExists) await context.auth.deleteUser(userId);
  const { error: completeError } = await context.supabase
    .from('account_deletion_requests')
    .update({ status: 'completed', completed_at: new Date().toISOString(), completed_by: context.decoded.uid, reason: '' })
    .eq('user_id', userId);
  if (completeError) return jsonResponse({ error: 'حُذف الحساب لكن تعذر إغلاق الطلب. أعد المحاولة.' }, 500);
  return jsonResponse({ ok: true });
}

const uuidPattern = /^[0-9a-f-]{36}$/i;

function facilityRpcFailure(error: { code?: string; message?: string }) {
  if (error.message?.startsWith('MISSING_APPROVED_DOCUMENTS:')) {
    const missing = error.message.slice('MISSING_APPROVED_DOCUMENTS:'.length).split('|');
    return jsonResponse({ error: `لا يمكن الاعتماد قبل قبول كل الوثائق الإلزامية. الناقص: ${missing.join('، ')}`, missing }, 409);
  }
  if (error.code === 'P0001') return jsonResponse({ error: 'حالة الملف الحالية لا تسمح بهذا الإجراء.' }, 409);
  if (error.code === 'P0002') return jsonResponse({ error: 'العنصر المطلوب غير موجود.' }, 404);
  if (error.code === '22023') return jsonResponse({ error: 'بيانات القرار غير صالحة. أدخل سببًا واضحًا عند الرفض أو الطلب أو الإيقاف.' }, 400);
  console.error('admin facility RPC failed', { code: error.code });
  return jsonResponse({ error: 'تعذر تنفيذ العملية على المؤسسة.' }, 500);
}

async function facilityOverview(supabase: SupabaseClient) {
  const { data, error } = await supabase.rpc('admin_facility_overview');
  if (error) return facilityRpcFailure(error);
  return jsonResponse({ overview: data });
}

async function facilityAlerts(supabase: SupabaseClient) {
  const { data, error } = await supabase.rpc('admin_facility_alerts');
  if (error) return facilityRpcFailure(error);
  return jsonResponse({ alerts: data });
}

async function facilityAlertsSeen(context: Context) {
  const { error } = await context.supabase.rpc('admin_mark_facility_alerts_seen', { p_actor_id: context.decoded.uid });
  if (error) return facilityRpcFailure(error);
  return jsonResponse({ ok: true });
}

async function facilityList(body: Record<string, unknown>, supabase: SupabaseClient) {
  const { data, error } = await supabase.rpc('admin_list_facilities', {
    p_group: typeof body.group === 'string' ? body.group : 'all',
    p_status: typeof body.status === 'string' ? body.status : 'all',
    p_search: typeof body.search === 'string' ? body.search.slice(0, 80) : null,
    p_limit: 50,
  });
  if (error) return facilityRpcFailure(error);
  return jsonResponse({ facilities: data });
}

async function facilityDetail(body: Record<string, unknown>, supabase: SupabaseClient) {
  if (typeof body.facility_id !== 'string' || !uuidPattern.test(body.facility_id)) {
    return jsonResponse({ error: 'معرّف المؤسسة غير صالح.' }, 400);
  }
  const { data, error } = await supabase.rpc('admin_get_facility', { p_facility_id: body.facility_id });
  if (error) return facilityRpcFailure(error);
  return jsonResponse({ detail: data });
}

async function facilityDocumentUrl(body: Record<string, unknown>, supabase: SupabaseClient) {
  if (typeof body.document_id !== 'string' || !uuidPattern.test(body.document_id)) {
    return jsonResponse({ error: 'معرّف الوثيقة غير صالح.' }, 400);
  }
  const { data: document, error } = await supabase
    .from('facility_documents').select('file_path').eq('id', body.document_id).maybeSingle();
  if (error || !document) return jsonResponse({ error: 'لم يُعثر على الوثيقة.' }, 404);
  const { data, error: signingError } = await supabase.storage.from('facility-documents').createSignedUrl(document.file_path, 60);
  if (signingError || !data?.signedUrl) return jsonResponse({ error: 'تعذر إنشاء رابط آمن للوثيقة.' }, 500);
  return jsonResponse({ url: data.signedUrl, expires_in: 60 });
}

const facilityDecisionEmails: Record<string, [string, string]> = {
  approve: ['تم اعتماد ملف مؤسستك', 'اعتمدت الإدارة ملف مؤسستك وفُعِّل حسابها على Doctor DZ.'],
  reject: ['لم يُعتمد ملف مؤسستك', 'تمت مراجعة ملف مؤسستك ولم يُعتمد. افتح التطبيق لمعرفة السبب.'],
  request_documents: ['مطلوب استكمال ملف مؤسستك', 'طلبت الإدارة وثائق إضافية أو تصحيحاً في ملف مؤسستك. افتح التطبيق لمعرفة التفاصيل.'],
  reopen: ['أُعيد فتح ملف مؤسستك', 'أُعيد فتح ملف مؤسستك ويمكنك تعديله وإعادة إرساله.'],
  suspend: ['تم إيقاف حساب مؤسستك مؤقتاً', 'أُوقف حساب مؤسستك مؤقتاً. افتح التطبيق لمعرفة السبب.'],
  reactivate: ['أُعيد تفعيل حساب مؤسستك', 'أُعيد تفعيل حساب مؤسستك على Doctor DZ.'],
};

async function facilityReview(body: Record<string, unknown>, context: Context) {
  if (typeof body.facility_id !== 'string' || !uuidPattern.test(body.facility_id)) {
    return jsonResponse({ error: 'معرّف المؤسسة غير صالح.' }, 400);
  }
  const { data: facilityOwner } = await context.supabase.from('healthcare_facilities').select('owner_id').eq('id', body.facility_id).maybeSingle();
  const { data, error } = await context.supabase.rpc('admin_review_facility', {
    p_facility_id: body.facility_id,
    p_actor_id: context.decoded.uid,
    p_action: body.decision,
    p_note: typeof body.note === 'string' ? body.note : null,
  });
  if (error) return facilityRpcFailure(error);
  const facilityEmail = facilityDecisionEmails[String(body.decision)];
  if (facilityEmail) await notifyDecisionByEmail(context.supabase, facilityOwner?.owner_id ?? null, facilityEmail[0], facilityEmail[1]);
  return jsonResponse({ ok: true, status: data });
}

async function facilityDocumentReview(body: Record<string, unknown>, context: Context) {
  if (typeof body.document_id !== 'string' || !uuidPattern.test(body.document_id)) {
    return jsonResponse({ error: 'معرّف الوثيقة غير صالح.' }, 400);
  }
  const expires = typeof body.expires_at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.expires_at) ? body.expires_at : null;
  const { error } = await context.supabase.rpc('admin_review_facility_document', {
    p_document_id: body.document_id,
    p_actor_id: context.decoded.uid,
    p_decision: body.decision,
    p_comment: typeof body.comment === 'string' ? body.comment : null,
    p_expires: expires,
  });
  if (error) return facilityRpcFailure(error);
  return jsonResponse({ ok: true });
}

async function facilityServiceReview(body: Record<string, unknown>, context: Context) {
  if (typeof body.facility_id !== 'string' || !uuidPattern.test(body.facility_id) || typeof body.service_code !== 'string') {
    return jsonResponse({ error: 'بيانات الخدمة غير صالحة.' }, 400);
  }
  const { error } = await context.supabase.rpc('admin_review_facility_service', {
    p_facility_id: body.facility_id,
    p_service_code: body.service_code,
    p_actor_id: context.decoded.uid,
    p_decision: body.decision,
  });
  if (error) return facilityRpcFailure(error);
  return jsonResponse({ ok: true });
}

async function facilityRequirements(supabase: SupabaseClient) {
  const { data, error } = await supabase.rpc('admin_list_facility_requirements');
  if (error) return facilityRpcFailure(error);
  return jsonResponse({ requirements: data });
}

async function saveFacilityRequirement(body: Record<string, unknown>, supabase: SupabaseClient) {
  const { error } = await supabase.rpc('admin_save_facility_requirement', {
    p_facility_type: body.facility_type,
    p_doc_type: body.doc_type,
    p_label: body.label,
    p_condition_note: typeof body.condition_note === 'string' ? body.condition_note : '',
    p_required: body.required === true,
    p_enabled: body.enabled !== false,
  });
  if (error) return facilityRpcFailure(error);
  return jsonResponse({ ok: true });
}

async function handler(request: Request) {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return jsonResponse({ error: 'استخدم طريقة POST لهذه العملية.' }, 405);

  let context: Context;
  try {
    context = await getContext(request);
  } catch (error) {
    if (error instanceof Response) return jsonResponse({ error: await error.text() }, error.status);
    return jsonResponse({ error: 'تعذر إعداد خدمة التحقق من الحساب.' }, 500);
  }

  const contentType = request.headers.get('content-type') ?? '';
  if (contentType.includes('multipart/form-data')) {
    try {
      return await submitVerification(request, context);
    } catch (error) {
      if (error instanceof Response) return jsonResponse({ error: await error.text() }, error.status);
      return jsonResponse({ error: 'تعذر إرسال طلب التحقق.' }, 500);
    }
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'يجب أن تكون بيانات الطلب بصيغة JSON صحيحة.' }, 400);
  }
  const action = body.action;
  if (action === 'verification-status') return await verificationStatus(context);
  try {
    await requireAdmin(context);
  } catch (error) {
    if (error instanceof Response) return jsonResponse({ error: await error.text() }, error.status);
    return jsonResponse({ error: 'تعذر التحقق من صلاحية الإدارة.' }, 500);
  }

  try {
    if (action === 'dashboard') return jsonResponse(await getDashboard(context.supabase));
    if (action === 'users') return await listUsers(body, context.supabase);
    if (action === 'review-verification') return await reviewVerification(body, context);
    if (action === 'verification-document') return await signedDocument(body, context.supabase);
    if (action === 'set-user-status') return await changeUserStatus(body, context);
    if (action === 'grant-admin') return await changeAdminRole(body, context, true);
    if (action === 'revoke-admin') return await changeAdminRole(body, context, false);
    if (action === 'finance-data') return await financeData(body, context.supabase);
    if (action === 'manual-payment-queue') return await manualPaymentQueue(context.supabase);
    if (action === 'manual-payment-proof') return await manualPaymentProof(body, context.supabase);
    if (action === 'review-manual-payment') return await reviewManualPayment(body, context);
    if (action === 'subscription-user-search') return await searchSubscriptionUsers(body, context.supabase);
    if (action === 'grant-subscription') return await grantSubscription(body, context);
    if (action === 'save-plan') return await savePlan(body, context);
    if (action === 'cancel-subscription') return await cancelSubscription(body, context);
    if (action === 'record-refund') return await recordRefund(body, context);
    if (action === 'content-data') return await contentData(context.supabase);
    if (action === 'save-banner') return await saveBanner(body, context);
    if (action === 'delete-banner') return await deleteBanner(body, context);
    if (action === 'set-directory-profile') return await setDirectoryProfile(body, context);
    if (action === 'reports') return await reports(body, context.supabase);
    if (action === 'facility-overview') return await facilityOverview(context.supabase);
    if (action === 'facility-alerts') return await facilityAlerts(context.supabase);
    if (action === 'facility-alerts-seen') return await facilityAlertsSeen(context);
    if (action === 'facility-list') return await facilityList(body, context.supabase);
    if (action === 'facility-detail') return await facilityDetail(body, context.supabase);
    if (action === 'facility-document-url') return await facilityDocumentUrl(body, context.supabase);
    if (action === 'facility-review') return await facilityReview(body, context);
    if (action === 'facility-document-review') return await facilityDocumentReview(body, context);
    if (action === 'facility-service-review') return await facilityServiceReview(body, context);
    if (action === 'facility-requirements') return await facilityRequirements(context.supabase);
    if (action === 'facility-save-requirement') return await saveFacilityRequirement(body, context.supabase);
    if (action === 'deletion-requests') return await deletionRequests(context.supabase);
    if (action === 'complete-deletion') return await completeDeletion(body, context);
    return jsonResponse({ error: 'العملية المطلوبة غير معروفة.' }, 400);
  } catch (error) {
    if (error instanceof Response) return jsonResponse({ error: await error.text() }, error.status);
    return jsonResponse({ error: 'تعذر إكمال عملية الإدارة.' }, 500);
  }
}

Deno.serve(handler);
