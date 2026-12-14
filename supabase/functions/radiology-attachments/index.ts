import { authorizeRequest, handleOptions, jsonResponse } from '../_shared/platform.ts';

declare const Deno: {
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const BUCKET = 'radiology-attachments';
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_FILES_PER_ORDER = 10;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Session = Awaited<ReturnType<typeof authorizeRequest>>;

function detectFile(bytes: Uint8Array) {
  const startsWith = (signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
  if (startsWith([0x25, 0x50, 0x44, 0x46, 0x2d])) return { extension: 'pdf', contentType: 'application/pdf' };
  if (startsWith([0xff, 0xd8, 0xff])) return { extension: 'jpg', contentType: 'image/jpeg' };
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { extension: 'png', contentType: 'image/png' };
  return null;
}

// Only the assigned center may change files, while consent is active and before the doctor's review.
async function canCenterEdit({ decoded, supabase }: Session, orderId: string) {
  if (decoded.app_role !== 'radiology') return false;
  const { data: center, error: centerError } = await supabase
    .from('profiles').select('category, status').eq('user_id', decoded.uid).maybeSingle();
  if (centerError) throw centerError;
  if (center?.category !== 'radiology' || center.status !== 'ready') return false;
  const { data: order, error: orderError } = await supabase
    .from('doctor_radiology_orders').select('consent_id')
    .eq('id', orderId).eq('center_id', decoded.uid).in('status', ['in_progress', 'completed']).maybeSingle();
  if (orderError) throw orderError;
  if (!order) return false;
  const { data: consent, error: consentError } = await supabase
    .from('doctor_patient_consents').select('id')
    .eq('id', order.consent_id).is('revoked_at', null).gt('expires_at', new Date().toISOString()).maybeSingle();
  if (consentError) throw consentError;
  return Boolean(consent);
}

async function upload(session: Session, form: FormData) {
  const orderId = form.get('order_id');
  const file = form.get('file');
  if (typeof orderId !== 'string' || !uuidPattern.test(orderId)) return jsonResponse({ error: 'طلب الأشعة غير صالح.' }, 400);
  if (!(file instanceof File) || file.size === 0 || file.size > MAX_BYTES) {
    return jsonResponse({ error: 'اختر ملفاً لا يتجاوز 10 ميغابايت.' }, 400);
  }
  if (!await canCenterEdit(session, orderId)) {
    return jsonResponse({ error: 'لا يمكن إرفاق ملف بهذا الطلب. يجب أن يكون قيد الإنجاز أو مكتملاً وإذن المريض فعالاً.' }, 403);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const detected = detectFile(bytes);
  if (!detected) return jsonResponse({ error: 'الصيغ المقبولة: PDF أو JPG أو PNG.' }, 400);

  const { supabase } = session;
  const { count, error: countError } = await supabase
    .from('radiology_order_attachments').select('id', { count: 'exact', head: true }).eq('order_id', orderId);
  if (countError) throw countError;
  if ((count ?? 0) >= MAX_FILES_PER_ORDER) return jsonResponse({ error: 'الحد الأقصى 10 ملفات لكل طلب.' }, 409);

  const path = `${orderId}/${crypto.randomUUID()}.${detected.extension}`;
  const { error: uploadError } = await supabase.storage.from(BUCKET).upload(path, bytes, { contentType: detected.contentType });
  if (uploadError) throw uploadError;
  const { error: insertError } = await supabase.from('radiology_order_attachments').insert({
    order_id: orderId,
    file_path: path,
    file_name: file.name.slice(-160) || `file.${detected.extension}`,
    content_type: detected.contentType,
    size_bytes: bytes.byteLength,
  });
  if (insertError) {
    await supabase.storage.from(BUCKET).remove([path]);
    throw insertError;
  }
  return jsonResponse({ ok: true });
}

async function downloadOrRemove(session: Session, action: unknown, id: unknown) {
  if (typeof id !== 'string' || !uuidPattern.test(id)) return jsonResponse({ error: 'معرّف الملف غير صالح.' }, 400);
  const { decoded, supabase, userSupabase } = session;
  const { data: attachment, error } = await supabase
    .from('radiology_order_attachments').select('id, order_id, file_path, file_name').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!attachment) return jsonResponse({ error: 'الملف غير موجود.' }, 404);

  if (action === 'remove') {
    if (!await canCenterEdit(session, attachment.order_id)) return jsonResponse({ error: 'لا يمكن حذف هذا الملف.' }, 403);
    const { error: deleteError } = await supabase.from('radiology_order_attachments').delete().eq('id', id);
    if (deleteError) throw deleteError;
    const { error: removeError } = await supabase.storage.from(BUCKET).remove([attachment.file_path]);
    if (removeError) console.error('radiology-attachments could not remove the stored file', removeError);
    return jsonResponse({ ok: true });
  }

  // The same database rule that lists the files decides who may open them.
  const { data: visible, error: visibleError } = await userSupabase.rpc('get_radiology_order_attachments');
  if (visibleError || !Array.isArray(visible) || !visible.some((item: { id: string }) => item.id === id)) {
    return jsonResponse({ error: 'لا تملك صلاحية الوصول إلى هذا الملف.' }, 403);
  }
  const { error: logError } = await supabase.from('radiology_attachment_views').insert({ attachment_id: id, viewer_id: decoded.uid });
  if (logError) throw logError;
  const { data: signed, error: signError } = await supabase.storage
    .from(BUCKET).createSignedUrl(attachment.file_path, 60, { download: attachment.file_name });
  if (signError) throw signError;
  return jsonResponse({ signed_url: signed.signedUrl });
}

Deno.serve(async (request: Request) => {
  const optionsResponse = await handleOptions(request);
  if (optionsResponse) return optionsResponse;

  try {
    const session = await authorizeRequest(request);
    if (request.headers.get('content-type')?.startsWith('multipart/form-data')) {
      return await upload(session, await request.formData());
    }
    let body: { action?: unknown; attachment_id?: unknown };
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: 'بيانات الطلب غير صالحة.' }, 400);
    }
    if (body.action !== 'download' && body.action !== 'remove') return jsonResponse({ error: 'إجراء غير معروف.' }, 400);
    return await downloadOrRemove(session, body.action, body.attachment_id);
  } catch (error) {
    if (error instanceof Response) return jsonResponse({ error: await error.text() }, error.status);
    console.error('radiology-attachments failed', error);
    return jsonResponse({ error: 'تعذر تنفيذ العملية على الملف.' }, 500);
  }
});
