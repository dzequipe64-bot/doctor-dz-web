import {
  authorizeRequest,
  handleOptions,
  jsonResponse,
} from '../_shared/platform.ts';

declare const Deno: {
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const signedUrlLifetimeSeconds = 60;

async function hashShareCode(code: string) {
  const normalized = code.replace(/[\s-]/g, '').toUpperCase();
  if (!/^[A-F0-9]{32}$/.test(normalized)) {
    throw new Error('رمز المشاركة غير صالح.');
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function handler(request: Request) {
  const methodResponse = await handleOptions(request);
  if (methodResponse) return methodResponse;

  let decoded;
  let supabase;
  let userSupabase;
  try {
    ({ decoded, supabase, userSupabase } = await authorizeRequest(request));
  } catch (error) {
    if (error instanceof Response) return jsonResponse({ error: await error.text() }, error.status);
    return jsonResponse({ error: 'إعداد المصادقة في خدمة التنزيل غير مكتمل.' }, 500);
  }

  let body: { result_id?: unknown; share_code?: unknown; consent_id?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'يجب أن تكون بيانات الطلب بصيغة JSON صحيحة.' }, 400);
  }

  if (typeof body.result_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.result_id)) {
    return jsonResponse({ error: 'معرّف نتيجة صحيح مطلوب.' }, 400);
  }

  const { data: viewer, error: viewerError } = await supabase
    .from('profiles')
    .select('category, status')
    .eq('user_id', decoded.uid)
    .maybeSingle();
  if (viewerError) return jsonResponse({ error: 'تعذر التحقق من حالة الحساب.' }, 500);
  if (!viewer || viewer.category !== decoded.app_role || viewer.status !== 'ready') {
    return jsonResponse({ error: 'الحساب غير موثّق أو لا يملك صلاحية التنزيل.' }, 403);
  }

  const { data: result, error: resultError } = await supabase
    .from('lab_results')
    .select('id, patient_id, lab_id, file_path, file_sha256, visibility')
    .eq('id', body.result_id)
    .maybeSingle();
  if (resultError) return jsonResponse({ error: 'تعذر تحميل هذه النتيجة.' }, 500);
  if (!result || !result.file_path || !result.file_sha256) {
    return jsonResponse({ error: 'لا يوجد ملف PDF قابل للتنزيل لهذه النتيجة.' }, 404);
  }
  if (result.visibility !== 'visible' && decoded.app_role !== 'patient') {
    return jsonResponse({ error: 'هذه النتيجة غير متاحة للمشاركة.' }, 403);
  }

  let authorized = false;
  let logDossierAccess = false;
  if (decoded.app_role === 'patient') {
    authorized = decoded.uid === result.patient_id;
  } else if (decoded.app_role === 'lab') {
    if (decoded.uid === result.lab_id) {
      const { data: consent, error: consentError } = await supabase
        .from('patient_lab_links')
        .select('id')
        .eq('patient_id', result.patient_id)
        .eq('lab_id', result.lab_id)
        .eq('consent_status', 'active')
        .maybeSingle();
      if (consentError)       return jsonResponse({ error: 'تعذر التحقق من موافقة المريض.' }, 500);
      authorized = Boolean(consent);
    }
  } else if (decoded.app_role === 'doctor' && typeof body.consent_id === 'string'
    && /^[0-9a-f-]{36}$/i.test(body.consent_id)) {
    const { data: dossier, error: dossierError } = await userSupabase.rpc('get_doctor_patient_dossier', {
      p_consent_id: body.consent_id,
    });
    if (!dossierError && dossier && typeof dossier === 'object') {
      const payload = dossier as {
        patient?: { patient_id?: string };
        lab_results?: Array<{ id?: string }>;
      };
      authorized = payload.patient?.patient_id === result.patient_id
        && Array.isArray(payload.lab_results)
        && payload.lab_results.some((lab) => lab.id === result.id);
      logDossierAccess = authorized;
    }
  } else if (decoded.app_role === 'doctor' && typeof body.share_code === 'string') {
    const shareCode = body.share_code.trim();
    if (shareCode.length < 12 || shareCode.length > 48) {
      return jsonResponse({ error: 'رمز المشاركة غير صالح أو منتهي أو ملغى.' }, 403);
    }
    let codeHash: string;
    try {
      codeHash = await hashShareCode(shareCode);
    } catch {
      return jsonResponse({ error: 'رمز المشاركة غير صالح أو منتهي أو ملغى.' }, 403);
    }
    const { data: sharedResults, error: shareError } = await userSupabase.rpc('resolve_patient_share_code', {
      p_code_hash: codeHash,
    });
    if (shareError) {
      const status = shareError.code === '42900' ? 429 : 403;
      return jsonResponse({ error: 'رمز المشاركة غير صالح أو منتهي أو ملغى أو غير متاح.' }, status);
    }
    authorized = Array.isArray(sharedResults) &&
      sharedResults.some((shared: { result_id: string }) => shared.result_id === result.id);
  }

  if (!authorized) return jsonResponse({ error: 'لا تملك صلاحية الوصول إلى هذه النتيجة.' }, 403);

  const { data: storedFile, error: fileError } = await supabase.storage
    .from('medical-results')
    .download(result.file_path);
  if (fileError) return jsonResponse({ error: 'تعذر التحقق من ملف PDF المخزن.' }, 502);

  const digest = await crypto.subtle.digest('SHA-256', await storedFile.arrayBuffer());
  const actualHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  if (actualHash !== result.file_sha256) {
    return jsonResponse({ error: 'فشل التحقق من سلامة الملف المخزن. تواصل مع الدعم.' }, 502);
  }

  if (decoded.app_role !== 'doctor' || logDossierAccess) {
    const { error: logError } = await supabase.from('access_log').insert({
      result_id: result.id,
      patient_id: result.patient_id,
      viewer_id: decoded.uid,
      viewer_role: decoded.app_role,
    });
    if (logError) return jsonResponse({ error: 'تعذر تسجيل الوصول إلى هذه النتيجة.' }, 500);
  }

  const { data: signed, error: signedUrlError } = await supabase.storage
    .from('medical-results')
    .createSignedUrl(result.file_path, signedUrlLifetimeSeconds, { download: true });
  if (signedUrlError) return jsonResponse({ error: 'تعذر إنشاء رابط تنزيل مؤقت.' }, 502);

  return jsonResponse({
    signed_url: signed.signedUrl,
    expires_in: signedUrlLifetimeSeconds,
    sha256: result.file_sha256,
  });
}

Deno.serve(handler);
