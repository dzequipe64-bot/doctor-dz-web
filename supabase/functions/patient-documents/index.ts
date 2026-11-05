import { authorizeRequest, handleOptions, jsonResponse } from '../_shared/platform.ts';

declare const Deno: {
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const maxFileSize = 8 * 1024 * 1024;
const allowedTypes = new Set(['application/pdf', 'image/jpeg', 'image/png']);

async function fileDigest(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function safeFileName(name: string) {
  return Array.from(name.normalize('NFC'), (character) => {
    const code = character.charCodeAt(0);
    return character === '\\' || character === '/' || code < 32 || code === 127 ? '_' : character;
  }).join('').trim().slice(0, 180) || 'document';
}

function validFileBytes(type: string, bytes: Uint8Array) {
  if (type === 'application/pdf') return new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-';
  if (type === 'image/png') return bytes.slice(0, 8).join(',') === '137,80,78,71,13,10,26,10';
  return type === 'image/jpeg' && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
}

async function handler(request: Request) {
  const methodResponse = await handleOptions(request);
  if (methodResponse) return methodResponse;
  let decoded;
  let supabase;
  try {
    ({ decoded, supabase } = await authorizeRequest(request));
  } catch (error) {
    if (error instanceof Response) return jsonResponse({ error: await error.text() }, error.status);
    return jsonResponse({ error: 'تعذر التحقق من الحساب.' }, 500);
  }
  if (decoded.app_role !== 'patient') return jsonResponse({ error: 'المستندات متاحة للمريض فقط.' }, 403);
  const { data: patient, error: profileError } = await supabase.from('profiles')
    .select('user_id').eq('user_id', decoded.uid).eq('category', 'patient').eq('status', 'ready').maybeSingle();
  if (profileError || !patient) return jsonResponse({ error: 'حساب المريض غير نشط.' }, 403);

  if (request.headers.get('content-type')?.includes('multipart/form-data')) {
    const contentLength = Number(request.headers.get('content-length') ?? 0);
    if (contentLength > maxFileSize + 64 * 1024) return jsonResponse({ error: 'الملف يتجاوز 8 ميغابايت.' }, 413);
    let form: FormData;
    try { form = await request.formData(); }
    catch { return jsonResponse({ error: 'صيغة الملف غير صالحة.' }, 400); }
    const file = form.get('file');
    if (!(file instanceof File) || file.size < 1 || file.size > maxFileSize || !allowedTypes.has(file.type)) {
      return jsonResponse({ error: 'يُقبل PDF أو PNG أو JPEG حتى 8 ميغابايت.' }, 400);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!validFileBytes(file.type, bytes)) return jsonResponse({ error: 'محتوى الملف لا يطابق نوعه المعلن.' }, 400);

    const filePath = `${decoded.uid}/${crypto.randomUUID()}`;
    const { error: uploadError } = await supabase.storage.from('patient-documents').upload(filePath, bytes, {
      contentType: file.type,
      upsert: false,
    });
    if (uploadError) return jsonResponse({ error: 'تعذر رفع الملف الخاص.' }, 502);
    const { data: document, error: insertError } = await supabase.from('patient_medical_documents')
      .insert({
        patient_id: decoded.uid,
        storage_path: filePath,
        file_name: safeFileName(file.name),
        content_type: file.type,
        byte_size: file.size,
        sha256: await fileDigest(bytes),
      })
      .select('id')
      .single();
    if (insertError) {
      await supabase.storage.from('patient-documents').remove([filePath]);
      return jsonResponse({ error: 'تعذر تسجيل الملف في الفهرس الخاص.' }, 500);
    }
    return jsonResponse({ ok: true, id: document.id });
  }

  let body: Record<string, unknown>;
  try {
    const text = await request.text();
    if (text.length > 4096) return jsonResponse({ error: 'الطلب أكبر من المسموح.' }, 413);
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'بيانات المستند غير صالحة.' }, 400);
  }
  if (typeof body.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.id)) {
    return jsonResponse({ error: 'معرّف المستند غير صالح.' }, 400);
  }
  const { data: document, error: documentError } = await supabase.from('patient_medical_documents')
    .select('id, storage_path').eq('id', body.id).eq('patient_id', decoded.uid).maybeSingle();
  if (documentError || !document) return jsonResponse({ error: 'لم يُعثر على مستند خاص بهذا الحساب.' }, 404);

  if (body.action === 'download') {
    const { data, error } = await supabase.storage.from('patient-documents').createSignedUrl(document.storage_path, 60);
    if (error || !data?.signedUrl) return jsonResponse({ error: 'تعذر إنشاء رابط تنزيل قصير الصلاحية.' }, 502);
    return jsonResponse({ ok: true, signed_url: data.signedUrl });
  }
  if (body.action === 'delete') {
    const { error: storageError } = await supabase.storage.from('patient-documents').remove([document.storage_path]);
    if (storageError) return jsonResponse({ error: 'تعذر حذف الملف من التخزين.' }, 502);
    const { error: deleteError } = await supabase.from('patient_medical_documents')
      .delete().eq('id', document.id).eq('patient_id', decoded.uid);
    if (deleteError) return jsonResponse({ error: 'حُذف الملف لكن تعذر تحديث فهرسه.' }, 500);
    return jsonResponse({ ok: true });
  }
  return jsonResponse({ error: 'العملية المطلوبة غير معروفة.' }, 400);
}

Deno.serve(handler);
