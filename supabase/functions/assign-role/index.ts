import { cert, getApps, initializeApp } from 'npm:firebase-admin@14.5.0/app';
import { getAuth } from 'npm:firebase-admin@14.5.0/auth';
import { createClient } from 'npm:@supabase/supabase-js@2.58.0';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const allowedRoles = new Set(['patient', 'doctor', 'lab', 'pharmacy', 'radiology', 'clinic', 'hospital']);
const facilityRoleLabels: Record<string, string> = { radiology: 'مركز الأشعة', clinic: 'العيادة', hospital: 'المستشفى' };
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function requiredEnv(name: string) {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing ${name}. Configure it in the Supabase Edge Function secrets.`);
  return value;
}

function getFirebaseAuth() {
  const projectId = requiredEnv('FIREBASE_PROJECT_ID');
  const clientEmail = requiredEnv('FIREBASE_CLIENT_EMAIL');
  const privateKey = requiredEnv('FIREBASE_PRIVATE_KEY').replace(/\\n/g, '\n');
  const app = getApps().find((candidate) => candidate.name === 'doctor-dz-role-assignment') ??
    initializeApp(
      { credential: cert({ projectId, clientEmail, privateKey }), projectId },
      'doctor-dz-role-assignment',
    );
  return getAuth(app);
}

function getToken(request: Request) {
  const match = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i);
  return match?.[1] ?? '';
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Unexpected role provisioning error.';
}

async function handler(request: Request) {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'استخدم طريقة POST لإنشاء الحساب.' }, 405);
  }

  const token = getToken(request);
  if (!token) return jsonResponse({ error: 'يلزم إرسال رمز Firebase ID token في ترويسة Authorization.' }, 401);

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'يجب أن تكون بيانات الطلب بصيغة JSON صحيحة.' }, 400);
  }

  const appRole = body.app_role;
  if (typeof appRole !== 'string' || !allowedRoles.has(appRole)) {
    return jsonResponse({ error: 'اختر فئة عامة صالحة: مريض أو طبيب أو مختبر أو صيدلية أو مركز أشعة أو عيادة خاصة أو مستشفى.' }, 400);
  }
  if (body.consent !== true || typeof body.consent_version !== 'string' || !body.consent_version.trim()) {
    return jsonResponse({ error: 'الموافقة على الخصوصية مطلوبة قبل إنشاء الحساب.' }, 400);
  }

  const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : '';
  if (!fullName || fullName.length > 160) {
    return jsonResponse({ error: 'أدخل اسماً لا يتجاوز ١٦٠ حرفاً قبل إنشاء الحساب.' }, 400);
  }
  const wilaya = typeof body.wilaya === 'string' ? body.wilaya.trim() : '';
  if (wilaya.length > 80 || (wilaya.length > 0 && wilaya.length < 2)) {
    return jsonResponse({ error: 'اسم الولاية اختياري ويجب أن يتراوح بين حرفين و٨٠ حرفاً.' }, 400);
  }
  const commune = typeof body.commune === 'string' ? body.commune.trim() : '';
  if (commune && (!wilaya || commune.length < 2 || commune.length > 100)) {
    return jsonResponse({ error: 'اختر الولاية أولاً ثم بلدية من قائمتها.' }, 400);
  }
  const isFacilityRole = appRole in facilityRoleLabels;
  if (isFacilityRole && !wilaya) {
    return jsonResponse({ error: `ولاية ${facilityRoleLabels[appRole]} مطلوبة عند التسجيل.` }, 400);
  }

  let auth;
  let supabase;
  try {
    auth = getFirebaseAuth();
    supabase = createClient(requiredEnv('SUPABASE_URL'), requiredEnv('SUPABASE_SERVICE_ROLE_KEY'), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  } catch (error) {
    return jsonResponse({ error: getErrorMessage(error) }, 500);
  }

  let decoded;
  let firebaseUser;
  try {
    decoded = await auth.verifyIdToken(token, true);
    firebaseUser = await auth.getUser(decoded.uid);
  } catch {
    return jsonResponse({ error: 'تعذر التحقق من جلسة Firebase. سجّل الدخول مجدداً وحاول.' }, 401);
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!Number.isInteger(decoded.auth_time) || decoded.auth_time > nowSeconds + 30 || nowSeconds - decoded.auth_time > 300) {
    return jsonResponse({ error: 'لأمانك، سجّل الدخول مجدداً مباشرةً قبل إنشاء الحساب.' }, 401);
  }

  if (firebaseUser.disabled) {
    return jsonResponse({ error: 'حساب Firebase هذا معطّل. تواصل مع الدعم.' }, 403);
  }

  if (isFacilityRole) {
    const { data: canonicalWilaya, error: wilayaError } = await supabase
      .from('algerian_wilayas')
      .select('name')
      .eq('name', wilaya)
      .maybeSingle();
    if (wilayaError || !canonicalWilaya) {
      return jsonResponse({ error: 'اختر ولاية المؤسسة من القائمة المعتمدة.' }, 400);
    }
  }

  if (commune) {
    const { data: canonicalCommune, error: communeError } = await supabase
      .from('algerian_communes')
      .select('name')
      .eq('wilaya', wilaya)
      .eq('name', commune)
      .maybeSingle();
    if (communeError || !canonicalCommune) {
      return jsonResponse({ error: 'اختر بلدية تابعة للولاية المحددة من القائمة.' }, 400);
    }
  }

  const previousClaims = firebaseUser.customClaims ?? {};
  if ('app_role' in previousClaims || 'app_role' in decoded) {
    return jsonResponse({ error: 'تم تعيين فئة Doctor DZ لهذا الحساب مسبقاً. سجّل الدخول بدلاً من إنشاء حساب جديد.' }, 409);
  }

  const { error: provisionError } = await supabase.rpc('provision_profile', {
    p_user_id: decoded.uid,
    p_email: decoded.email ?? null,
    p_phone: decoded.phone_number ?? null,
    p_full_name: fullName,
    p_category: appRole,
    p_consent_version: body.consent_version.trim(),
    p_wilaya: wilaya || null,
  });

  if (provisionError) {
    if (provisionError.code === '23505') {
      return jsonResponse({ error: 'يوجد ملف Doctor DZ لهذا الحساب مسبقاً. سجّل الدخول للمتابعة.' }, 409);
    }
    const errorCode = typeof provisionError.code === 'string' && /^[A-Z0-9]{5,8}$/.test(provisionError.code)
      ? provisionError.code
      : 'UNKNOWN';
    console.error('Profile provisioning failed', { code: errorCode });
    return jsonResponse({
      error: `تعذر إنشاء ملف الحساب (رمز الخطأ ${errorCode}). تحقق من إعداد قاعدة البيانات وخدمة التسجيل.`,
    }, 500);
  }

  if (commune) {
    // The commune was validated above; if saving it still fails the account stays valid and the
    // user can set it later, so this must not abort the registration.
    const { error: saveCommuneError } = await supabase.from('profiles').update({ commune }).eq('user_id', decoded.uid);
    if (saveCommuneError) console.error('Saving commune failed', { code: saveCommuneError.code });
  }

  try {
    await auth.setCustomUserClaims(decoded.uid, {
      ...previousClaims,
      role: 'authenticated',
      app_role: appRole,
    });
  } catch {
    const { error: rollbackError } = await supabase.from('profiles').delete().eq('user_id', decoded.uid);
    return jsonResponse({
      error: rollbackError
        ? 'تعذر تعيين الصلاحية ولم يمكن التراجع عن إنشاء الملف. تواصل مع الدعم قبل إعادة المحاولة.'
        : 'تعذر تعيين صلاحية Firebase، ولم يُحتفظ بالملف. تحقق من إعداد الخدمة ثم حاول مجدداً.',
    }, 502);
  }

  return jsonResponse({
    ok: true,
    uid: decoded.uid,
    app_role: appRole,
    status: appRole === 'patient' ? 'ready' : 'pending',
  }, 200);
}

Deno.serve(handler);
