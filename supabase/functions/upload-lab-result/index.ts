import {
  authorizeRequest,
  handleOptions,
  jsonResponse,
} from '../_shared/platform.ts';

declare const Deno: {
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const maxFileSize = 15 * 1024 * 1024;
const maxRequestSize = maxFileSize + 128 * 1024;

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function parseValues(value: FormDataEntryValue | null) {
  if (value === null || value === '') return {};
  if (typeof value !== 'string' || value.length > 16_384) {
    throw new Error('Structured values are too large.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error('يجب أن تكون القيم المنظمة بصيغة JSON صحيحة.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Structured values must be a JSON object.');
  }

  const entries = Object.entries(parsed);
  if (entries.length > 40 || entries.some(([key, entry]) =>
    !/^[\p{L}\p{N}_-]{1,40}$/u.test(key) ||
    (typeof entry !== 'number' && typeof entry !== 'string') ||
    (typeof entry === 'number' && !Number.isFinite(entry)) ||
    (typeof entry === 'string' && entry.length > 80))) {
    throw new Error('Structured values contain an invalid field.');
  }
  return parsed;
}

async function handler(request: Request) {
  const methodResponse = await handleOptions(request);
  if (methodResponse) return methodResponse;

  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (contentLength > maxRequestSize) {
    return jsonResponse({ error: 'حجم الرفع يتجاوز الحد الأقصى البالغ ١٥ ميغابايت.' }, 413);
  }

  let decoded;
  let supabase;
  try {
    ({ decoded, supabase } = await authorizeRequest(request));
  } catch (error) {
    if (error instanceof Response) return jsonResponse({ error: await error.text() }, error.status);
    return jsonResponse({ error: 'إعداد المصادقة في خدمة الرفع غير مكتمل.' }, 500);
  }

  if (decoded.app_role !== 'lab') {
    return jsonResponse({ error: 'رفع النتائج متاح لحسابات المختبرات فقط.' }, 403);
  }

  const { data: withinUploadLimit, error: rateLimitError } = await supabase.rpc('claim_lab_upload_slot', {
    p_lab_id: decoded.uid,
  });
  if (rateLimitError) return jsonResponse({ error: 'تعذر تطبيق حد الرفع للمختبر.' }, 500);
  if (!withinUploadLimit) return jsonResponse({ error: 'تم بلوغ حد الرفع. حاول مجدداً بعد إعادة ضبط الحد كل ساعة.' }, 429);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonResponse({ error: 'أرسل بيانات الرفع بصيغة النموذج المدعومة.' }, 400);
  }

  const patientId = form.get('patient_id');
  const testType = form.get('test_type');
  const testedAt = form.get('tested_at');
  if (
    typeof patientId !== 'string' || patientId.length < 4 || patientId.length > 128 ||
    typeof testType !== 'string' || !testType.trim() || testType.trim().length > 120 ||
    typeof testedAt !== 'string' || !validDate(testedAt)
  ) {
    return jsonResponse({ error: 'معرّف المريض ونوع الفحص وتاريخه الصحيح مطلوبة.' }, 400);
  }

  let values: Record<string, unknown>;
  try {
    values = parseValues(form.get('values_json')) as Record<string, unknown>;
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : 'Invalid structured values.' }, 400);
  }

  const fileEntry = form.get('file');
  const file = fileEntry instanceof File && fileEntry.size > 0 ? fileEntry : null;
  if (!file && Object.keys(values).length === 0) {
    return jsonResponse({ error: 'أرفق ملف PDF أو أدخل قيمة منظمة واحدة على الأقل.' }, 400);
  }
  if (file && (file.size > maxFileSize || file.type !== 'application/pdf')) {
    return jsonResponse({ error: 'يُقبل ملف PDF فقط وبحجم لا يتجاوز ١٥ ميغابايت.' }, 400);
  }

  const { data: lab, error: labError } = await supabase
    .from('profiles')
    .select('user_id')
    .eq('user_id', decoded.uid)
    .eq('category', 'lab')
    .eq('status', 'ready')
    .maybeSingle();
  if (labError) return jsonResponse({ error: 'تعذر التحقق من حساب المختبر.' }, 500);
  if (!lab) return jsonResponse({ error: 'حساب المختبر لم يُعتمد بعد.' }, 403);

  const { data: consent, error: consentError } = await supabase
    .from('patient_lab_links')
    .select('id')
    .eq('patient_id', patientId)
    .eq('lab_id', decoded.uid)
    .eq('consent_status', 'active')
    .maybeSingle();
  if (consentError) return jsonResponse({ error: 'تعذر التحقق من موافقة المريض.' }, 500);
  if (!consent) return jsonResponse({ error: 'لم يمنح المريض هذا المختبر إذناً للوصول.' }, 403);

  let filePath: string | null = null;
  let fileSha256: string | null = null;
  if (file) {
    let fileBuffer: ArrayBuffer;
    let bytes: Uint8Array;
    try {
      fileBuffer = await file.arrayBuffer();
      bytes = new Uint8Array(fileBuffer);
    } catch {
      return jsonResponse({ error: 'تعذر قراءة ملف PDF المرفق.' }, 400);
    }
    if (bytes.byteLength > maxFileSize || new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') {
      return jsonResponse({ error: 'الملف المرفق ليس PDF صالحاً أو يتجاوز ١٥ ميغابايت.' }, 400);
    }

    const digest = await crypto.subtle.digest('SHA-256', fileBuffer);
    fileSha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    filePath = `${crypto.randomUUID()}.pdf`;
    const { error: uploadError } = await supabase.storage
      .from('medical-results')
      .upload(filePath, bytes, { contentType: 'application/pdf', upsert: false });
    if (uploadError) return jsonResponse({ error: 'تعذر رفع ملف PDF الخاص. حاول مجدداً.' }, 502);
  }

  const { data: resultId, error: insertError } = await supabase.rpc('create_lab_result_if_consented', {
    p_patient_id: patientId,
    p_lab_id: decoded.uid,
    p_test_type: testType.trim(),
    p_tested_at: testedAt,
    p_structured_values: values,
    p_file_path: filePath,
    p_file_sha256: fileSha256,
  });

  if (insertError) {
    if (filePath) {
      const { error: cleanupError } = await supabase.storage.from('medical-results').remove([filePath]);
      if (cleanupError) {
        return jsonResponse({ error: 'تعذر حفظ النتيجة ولم يمكن حذف الملف المرفوع. تواصل مع الدعم.' }, 502);
      }
    }
    return jsonResponse({ error: 'تعذر حفظ نتيجة المختبر. تحقق من تطبيق ترحيل قاعدة البيانات ثم حاول مجدداً.' }, 500);
  }

  return jsonResponse({ ok: true, result_id: resultId });
}

Deno.serve(handler);
