import type { User } from 'firebase/auth';
import { requireSupabaseClient } from '@/lib/supabase';

export async function downloadLabResult(user: User, resultId: string, shareCode?: string, consentId?: string) {
  const token = await user.getIdToken();
  const body: { result_id: string; share_code?: string; consent_id?: string } = { result_id: resultId };
  if (shareCode) body.share_code = shareCode;
  if (consentId) body.consent_id = consentId;

  const { data, error } = await requireSupabaseClient().functions.invoke('download-lab-result', {
    body,
    headers: { Authorization: `Bearer ${token}` },
  });
  if (error) {
    let detail = error.message;
    if (error.context instanceof Response) {
      try {
        const payload = await error.context.json() as { error?: string; message?: string };
        detail = payload.error ?? payload.message ?? detail;
      } catch {
        // Keep the original Functions error when the response is not JSON.
      }
    }
    throw new Error(`تعذر تنزيل التقرير من خدمة التنزيل الآمنة: ${detail}`);
  }
  if (!data || typeof data !== 'object' || !('signed_url' in data) || !('sha256' in data)) {
    const detail = data && typeof data === 'object' && 'error' in data
      ? String(data.error)
      : 'لم تُرجع الخدمة رابط تنزيل مؤقتاً صالحاً.';
    throw new Error(detail);
  }

  const signedUrl = data.signed_url;
  const expectedHash = data.sha256;
  if (typeof signedUrl !== 'string' || typeof expectedHash !== 'string' || !/^[a-f0-9]{64}$/.test(expectedHash)) {
    throw new Error('أعادت خدمة التنزيل بيانات غير صالحة.');
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(signedUrl);
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (!supabaseUrl || parsedUrl.origin !== new URL(supabaseUrl).origin) {
      throw new Error('رابط تنزيل خارج نطاق خدمة الملفات الآمنة.');
    }
  } catch {
    throw new Error('أعادت خدمة التنزيل رابطاً غير صالح.');
  }

  const response = await fetch(parsedUrl);
  if (!response.ok) throw new Error('انتهت صلاحية رابط التنزيل أو تعذر جلب التقرير. أعد المحاولة.');
  if (!response.headers.get('content-type')?.toLowerCase().includes('application/pdf')) {
    throw new Error('الملف المستلم ليس تقرير PDF صالحاً.');
  }

  const bytes = await response.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const actualHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  if (actualHash !== expectedHash) throw new Error('فشل التحقق من سلامة التقرير بعد تنزيله.');

  const objectUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = `نتيجة-${resultId.slice(0, 8)}.pdf`;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
