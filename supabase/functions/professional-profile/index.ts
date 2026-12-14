import { authorizeRequest, handleOptions, jsonResponse } from '../_shared/platform.ts';

declare const Deno: {
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const BUCKET = 'professional-media';
const MAX_BYTES = 2 * 1024 * 1024;
const professionalCategories = ['doctor', 'lab', 'pharmacy', 'radiology'];
const columns = { photo: 'photo_path', logo: 'logo_path' } as const;

function detectImage(bytes: Uint8Array) {
  const startsWith = (signature: number[], offset = 0) => signature.every((byte, index) => bytes[offset + index] === byte);
  if (startsWith([0xff, 0xd8, 0xff])) return { extension: 'jpg', contentType: 'image/jpeg' };
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { extension: 'png', contentType: 'image/png' };
  if (startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8)) return { extension: 'webp', contentType: 'image/webp' };
  return null;
}

Deno.serve(async (request: Request) => {
  const optionsResponse = await handleOptions(request);
  if (optionsResponse) return optionsResponse;

  try {
    const { decoded, supabase } = await authorizeRequest(request);
    const { data: account, error: accountError } = await supabase
      .from('profiles').select('category, status').eq('user_id', decoded.uid).maybeSingle();
    if (accountError) throw accountError;
    if (!account || account.status !== 'ready' || !professionalCategories.includes(account.category)) {
      return jsonResponse({ error: 'رفع الصور متاح للحسابات المهنية الموثّقة فقط.' }, 403);
    }

    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return jsonResponse({ error: 'بيانات الطلب غير صالحة.' }, 400);
    }
    const kind = form.get('kind');
    if (kind !== 'photo' && kind !== 'logo') return jsonResponse({ error: 'نوع الصورة غير معروف.' }, 400);
    const column = columns[kind];

    let path: string | null = null;
    if (form.get('action') !== 'remove') {
      const file = form.get('file');
      if (!(file instanceof File) || file.size === 0 || file.size > MAX_BYTES) {
        return jsonResponse({ error: 'اختر صورة لا يتجاوز حجمها 2 ميغابايت.' }, 400);
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const image = detectImage(bytes);
      if (!image) return jsonResponse({ error: 'الصيغ المقبولة: JPG أو PNG أو WebP.' }, 400);
      // A random name keeps the account identifier out of the public URL.
      path = `${crypto.randomUUID()}.${image.extension}`;
      const { error: uploadError } = await supabase.storage.from(BUCKET).upload(path, bytes, { contentType: image.contentType });
      if (uploadError) throw uploadError;
    }

    const { data: previous, error: previousError } = await supabase
      .from('professional_profiles').select('photo_path, logo_path').eq('user_id', decoded.uid).maybeSingle();
    const { error: saveError } = previousError
      ? { error: previousError }
      : await supabase.from('professional_profiles')
        .upsert({ user_id: decoded.uid, [column]: path, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
    if (saveError) {
      if (path) await supabase.storage.from(BUCKET).remove([path]);
      throw saveError;
    }

    const replaced = previous?.[column];
    if (replaced) {
      const { error: removeError } = await supabase.storage.from(BUCKET).remove([replaced]);
      if (removeError) console.error('professional-profile could not remove the replaced image', removeError);
    }
    return jsonResponse({ ok: true, path });
  } catch (error) {
    if (error instanceof Response) return jsonResponse({ error: await error.text() }, error.status);
    console.error('professional-profile failed', error);
    return jsonResponse({ error: 'تعذر حفظ الصورة.' }, 500);
  }
});
