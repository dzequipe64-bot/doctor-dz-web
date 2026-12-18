import type { User } from 'firebase/auth';

export type VerifiedAppRole = 'patient' | 'doctor' | 'lab' | 'pharmacy' | 'doctor_staff' | 'radiology' | 'radiology_staff' | 'clinic' | 'hospital' | 'facility_staff';

const appRoles = new Set<VerifiedAppRole>(['patient', 'doctor', 'lab', 'pharmacy', 'doctor_staff', 'radiology', 'radiology_staff', 'clinic', 'hospital', 'facility_staff']);

export class MissingProfileError extends Error {
  constructor() {
    super('لا يوجد ملف Doctor DZ مرتبط بهوية الدخول الحالية. سجّل الخروج ثم ادخل بالحساب المرتبط بملفك؛ إنشاء حساب جديد لن يصلح هذا الربط.');
    this.name = 'MissingProfileError';
  }
}

export async function syncProfileClaims(user: User, expectedRole?: VerifiedAppRole) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error('إعداد خدمة الملف الطبي غير مكتمل. تحقق من إعدادات الاتصال ثم حاول مجدداً.');
  }

  let response: Response;
  try {
    response = await fetch(`${supabaseUrl.replace(/\/+$/, '')}/functions/v1/sync-profile-claims`, {
      method: 'POST',
      headers: {
        apikey: supabaseAnonKey,
        'x-firebase-token': await user.getIdToken(true),
        'Content-Type': 'application/json',
      },
      body: '{}',
      cache: 'no-store',
    });
  } catch {
    throw new Error('تعذر الاتصال بخدمة التحقق من الحساب. تحقق من اتصال الإنترنت ثم أعد المحاولة.');
  }

  if (!response.ok) {
    const messages: Record<number, string> = {
      401: 'انتهت صلاحية جلسة الدخول. سجّل الدخول مجدداً ثم حاول فتح ملفك.',
      403: 'تعذر تأكيد صلاحية هذا الحساب. تحقق من فئة الحساب ثم أعد تسجيل الدخول.',
    };
    if (response.status === 404) throw new MissingProfileError();
    throw new Error(messages[response.status] ?? 'تعذر تحديث صلاحيات الجلسة الآن. أعد المحاولة بعد قليل.');
  }

  const result = await response.json().catch(() => null) as {
    ok?: boolean;
    uid?: string;
    app_role?: string;
  } | null;
  if (result?.ok !== true || result.uid !== user.uid || !appRoles.has(result.app_role as VerifiedAppRole)) {
    throw new Error('تعذر تأكيد صلاحيات هذا الحساب. سجّل الدخول مجدداً ثم حاول مرة أخرى.');
  }
  if (expectedRole && result.app_role !== expectedRole) {
    throw new Error('هذه الصفحة مخصصة لفئة حساب أخرى. استخدم الحساب المناسب أو ارجع إلى الصفحة الرئيسية.');
  }

  let refreshedToken;
  try {
    refreshedToken = await user.getIdTokenResult(true);
  } catch {
    throw new Error('تعذر تحديث جلسة الدخول. سجّل الدخول مجدداً ثم حاول فتح ملفك.');
  }
  if (
    refreshedToken.claims.role !== 'authenticated' ||
    refreshedToken.claims.app_role !== result.app_role ||
    (expectedRole && refreshedToken.claims.app_role !== expectedRole)
  ) {
    throw new Error('لم تُحدّث صلاحيات الجلسة بعد. أعد تسجيل الدخول ثم حاول مجدداً.');
  }

  return result.app_role as VerifiedAppRole;
}
