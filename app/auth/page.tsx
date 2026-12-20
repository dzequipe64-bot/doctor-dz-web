"use client";

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import {
  registerWithEmail,
  sendEmailVerificationLink,
  getFirebaseAuth,
  sendPasswordReset,
  sendPhoneVerification,
  signInWithEmailPassword,
  type User,
} from '@/lib/firebase';
import { requireSupabaseClient } from '@/lib/supabase';
import { syncProfileClaims } from '@/lib/sync-profile-claims';
import { algerianWilayas } from '@/lib/wilayas';
import { CommuneSelect } from '@/app/components/commune-select';
import { onAuthStateChanged } from 'firebase/auth';
import type { ConfirmationResult, RecaptchaVerifier } from 'firebase/auth';

const CONSENT_VERSION = 'phase-1-2026-10';
const categories = [
  { key: 'patient', label: 'مريض' },
  { key: 'doctor', label: 'طبيب' },
  { key: 'lab', label: 'مختبر' },
  { key: 'pharmacy', label: 'صيدلية' },
  { key: 'radiology', label: 'مركز أشعة' },
  { key: 'clinic', label: 'عيادة خاصة' },
  { key: 'hospital', label: 'مستشفى' },
] as const;
type AppRole = (typeof categories)[number]['key'];
const facilityNames: Partial<Record<AppRole, { name: string; wilaya: string; pickWilaya: string }>> = {
  radiology: { name: 'اسم مركز الأشعة', wilaya: 'ولاية مركز الأشعة', pickWilaya: 'اختر ولاية المركز' },
  clinic: { name: 'اسم العيادة', wilaya: 'ولاية العيادة', pickWilaya: 'اختر ولاية العيادة' },
  hospital: { name: 'اسم المستشفى', wilaya: 'ولاية المستشفى', pickWilaya: 'اختر ولاية المستشفى' },
};
type AuthMethod = 'email' | 'phone';
type AuthMode = 'register' | 'login';
type Feedback = { type: 'success' | 'error' | 'info'; text: string; action?: 'login' | 'retry-provisioning' };

class AccountProvisioningError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'AccountProvisioningError';
  }
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function accountDestination(category: AppRole, status: 'ready' | 'pending' | 'blocked') {
  if (status === 'blocked') return null;
  if (category === 'clinic') return '/clinic';
  if (category === 'hospital') return '/hospital';
  if (status === 'pending') return '/verification';
  if (category === 'patient') return '/medical-file';
  if (category === 'doctor') return '/doctor/share';
  if (category === 'lab') return '/lab';
  if (category === 'pharmacy') return '/pharmacy';
  if (category === 'radiology') return '/radiology';
  return '/verification';
}

function authenticationError(error: unknown, mode: AuthMode): Feedback {
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code)
    : '';
  if (mode === 'register' && code === 'auth/email-already-in-use') {
    return {
      type: 'error',
      text: 'هذا البريد الإلكتروني مسجّل مسبقاً. انتقل إلى تسجيل الدخول باستخدام هذا البريد.',
      action: 'login',
    };
  }

  const messages: Record<string, string> = {
    'auth/invalid-email': 'صيغة البريد الإلكتروني غير صحيحة.',
    'auth/weak-password': 'كلمة المرور ضعيفة. استخدم كلمة مرور أقوى.',
    'auth/invalid-credential': 'بيانات الدخول غير صحيحة. تحقق من البريد وكلمة المرور وحاول مجدداً.',
    'auth/user-disabled': 'هذا الحساب معطّل. تواصل مع الدعم.',
    'auth/too-many-requests': 'تكررت محاولات الدخول. انتظر قليلاً ثم حاول مجدداً.',
    'auth/network-request-failed': 'تعذر الاتصال بخدمة الدخول. تحقق من اتصال الإنترنت وحاول مجدداً.',
  };
  if (messages[code]) return { type: 'error', text: messages[code] };
  if (code.startsWith('auth/')) {
    return {
      type: 'error',
      text: mode === 'register' ? 'تعذر إنشاء الحساب. تحقق من البيانات وحاول مجدداً.' : 'تعذر تسجيل الدخول. تحقق من بياناتك وحاول مجدداً.',
    };
  }
  return {
    type: 'error',
    text: errorMessage(error, mode === 'register' ? 'تعذر إنشاء الحساب.' : 'تعذر تسجيل الدخول.'),
  };
}

async function provisionAccount(user: User, category: AppRole, fullName: string, wilaya: string, commune: string) {
  const token = await user.getIdToken(true);
  const supabase = requireSupabaseClient();
  const { data, error } = await supabase.functions.invoke('assign-role', {
    body: {
      app_role: category,
      full_name: fullName,
      wilaya: wilaya || null,
      commune: wilaya && commune ? commune : null,
      consent: true,
      consent_version: CONSENT_VERSION,
    },
    headers: { Authorization: `Bearer ${token}` },
  });

  if (error) {
    const context = error.context;
    if (context instanceof Response) {
      let detail = error.message;
      try {
        const payload = await context.json() as { error?: string };
        detail = payload.error || detail;
      } catch {
        // Ignore malformed error payloads and fall back to the base message.
      }
      throw new AccountProvisioningError(
        `${detail} تأكد من نشر Edge Function assign-role وإعداد أسرار Firebase وSupabase.`,
        context.status,
      );
    }
    throw new AccountProvisioningError(
      `${error.message}. تأكد من نشر Edge Function assign-role وإعداد أسرار Firebase وSupabase.`,
    );
  }
  if (data?.error) throw new Error(data.error);
  return data as { status: 'ready' | 'pending' };
}

async function verifyExistingProfile(user: User, category: AppRole) {
  await syncProfileClaims(user);
  const supabase = requireSupabaseClient();
  const { data, error } = await supabase
    .from('profiles')
    .select('app_role, status')
    .eq('user_id', user.uid)
    .maybeSingle();

  if (error) {
    throw new Error('تعذر التحقق من ملف الحساب الآن. أعد المحاولة بعد قليل، وإن استمرت المشكلة فتواصل مع الدعم.');
  }
  if (!data) {
    throw new Error('لم يُعثر على حساب Doctor DZ لهذا البريد أو الهاتف. اختر «إنشاء حساب» للتسجيل أول مرة.');
  }
  if (data.app_role !== category) {
    const registered = categories.find((item) => item.key === data.app_role)?.label ?? data.app_role;
    throw new Error(`هذا الحساب مسجّل بصفة «${registered}». اختر الفئة الصحيحة أو استخدم وسيلة الدخول المرتبطة بالحساب.`);
  }
  return data.status as 'ready' | 'pending' | 'blocked';
}

export default function AuthPage() {
  const router = useRouter();
  const [category, setCategory] = useState<AppRole>('patient');
  const facility = facilityNames[category];
  const [method, setMethod] = useState<AuthMethod>('email');
  const [mode, setMode] = useState<AuthMode>('register');
  const [consent, setConsent] = useState(false);
  const [fullName, setFullName] = useState('');
  const [wilaya, setWilaya] = useState('');
  const [commune, setCommune] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirmation, setPasswordConfirmation] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [otp, setOtp] = useState('');
  const [confirmationResult, setConfirmationResult] = useState<ConfirmationResult | null>(null);
  const [message, setMessage] = useState<Feedback | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [recoveryUser, setRecoveryUser] = useState<User | null>(null);
  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);
  const selectedCategory = categories.find((item) => item.key === category) ?? categories[0];

  useEffect(() => {
    const requestedMode = new URLSearchParams(window.location.search).get('mode');
    if (requestedMode === 'login' || requestedMode === 'register') setMode(requestedMode);
  }, []);

  useEffect(() => {
    const auth = getFirebaseAuth();
    if (!auth) return;
    return onAuthStateChanged(auth, (user) => {
      if (!user) {
        setRecoveryUser(null);
        return;
      }
      void user.getIdTokenResult(true)
        .then((token) => setRecoveryUser(token.claims.app_role ? null : user))
        .catch((error: unknown) => {
          setMessage({ type: 'error', text: errorMessage(error, 'تعذر التحقق من جلسة التسجيل الحالية.') });
        });
    });
  }, []);

  const finishRegistration = async (user: User) => {
    let profile: { status: 'ready' | 'pending' };
    try {
      profile = await provisionAccount(user, category, fullName.trim(), wilaya.trim(), commune.trim());
    } catch (error) {
      const needsLogin = error instanceof AccountProvisioningError && [401, 403, 409].includes(error.status ?? 0);
      setMessage({
        type: 'error',
        text: `تم إنشاء هوية Firebase لكن لم يكتمل ملف Doctor DZ: ${errorMessage(error, 'تعذر إنشاء الملف.')}. ${needsLogin ? 'سجّل الدخول أو تواصل مع الدعم.' : 'احتفظ بجلسة التسجيل واضغط «إعادة محاولة إكمال الحساب» بعد إصلاح إعداد الخدمة.'}`,
        action: needsLogin ? 'login' : 'retry-provisioning',
      });
      return;
    }

    try {
      const refreshedToken = await user.getIdTokenResult(true);
      if (refreshedToken.claims.role !== 'authenticated' || refreshedToken.claims.app_role !== category) {
        throw new Error('تعذر تحديث صلاحيات الحساب بعد التسجيل. سجّل الدخول مجدداً قبل المتابعة.');
      }
    } catch (error) {
      setMessage({ type: 'error', text: errorMessage(error, 'تعذر تحديث صلاحيات الحساب بعد التسجيل. سجّل الدخول مجدداً قبل المتابعة.'), action: 'login' });
      return;
    }

    setMessage({
      type: 'success',
      text: profile.status === 'ready'
        ? 'تم إنشاء حساب المريض وتفعيله بنجاح.'
        : 'تم إنشاء الحساب بنجاح. سيبقى قيد المراجعة قبل تفعيل الخدمات المهنية.',
    });
    const destination = accountDestination(category, profile.status);
    if (destination) router.replace(destination);
  };

  const finishAuthentication = async (user: User) => {
    if (mode === 'register') {
      await finishRegistration(user);
      return;
    }

    const status = await verifyExistingProfile(user, category);
    setMessage({
      type: 'success',
      text: status === 'pending'
        ? 'تم تسجيل الدخول. حسابك المهني ما زال قيد المراجعة.'
        : status === 'blocked'
          ? 'تم التحقق من الحساب، لكن الوصول متوقف حالياً. تواصل مع الدعم.'
          : 'تم تسجيل الدخول إلى حسابك بنجاح.',
    });
    const destination = accountDestination(category, status);
    if (destination) router.replace(destination);
  };

  const handleEmailSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setMessage(null);
    if (!consent) {
      setMessage({ type: 'error', text: 'يجب الاطلاع على سياسة الخصوصية والموافقة عليها قبل المتابعة.' });
      return;
    }
    if (mode === 'register' && !fullName.trim()) {
      setMessage({ type: 'error', text: facility ? `أدخل ${facility.name} لإنشاء الحساب.` : 'أدخل الاسم الكامل لإنشاء الحساب.' });
      return;
    }
    if (mode === 'register' && facility && !wilaya.trim()) {
      setMessage({ type: 'error', text: `اختر ${facility?.wilaya} قبل إنشاء الحساب.` });
      return;
    }
    if (mode === 'register' && password !== passwordConfirmation) {
      setMessage({ type: 'error', text: 'كلمتا المرور غير متطابقتين. أعد كتابة التأكيد.' });
      return;
    }

    setIsSubmitting(true);
    try {
      const user = mode === 'register'
        ? await registerWithEmail(email.trim(), password)
        : await signInWithEmailPassword(email.trim(), password);
      // Verification link: sent without blocking sign-in. A failed send never aborts the registration.
      if (mode === 'register') await sendEmailVerificationLink(user).catch(() => undefined);
      await finishAuthentication(user);
    } catch (error) {
      setMessage(authenticationError(error, mode));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePasswordReset = async () => {
    const normalizedEmail = email.trim();
    if (!normalizedEmail) {
      setMessage({ type: 'error', text: 'أدخل بريدك الإلكتروني أولاً لإرسال رابط إعادة تعيين كلمة المرور.' });
      return;
    }

    setIsSubmitting(true);
    setMessage(null);
    try {
      await sendPasswordReset(normalizedEmail);
      setMessage({
        type: 'info',
        text: 'إذا كان هذا البريد مسجلاً، فستصلك رسالة تحتوي على رابط آمن لإعادة تعيين كلمة المرور.',
      });
    } catch (error) {
      setMessage(authenticationError(error, 'login'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const retryRegistration = async () => {
    const user = recoveryUser ?? getFirebaseAuth()?.currentUser;
    if (!user) {
      setMessage({ type: 'error', text: 'انتهت جلسة التسجيل. سجّل الدخول أو تواصل مع الدعم.' });
      return;
    }
    if (!consent) {
      setMessage({ type: 'error', text: 'يجب الاطلاع على سياسة الخصوصية والموافقة عليها قبل إكمال الحساب.' });
      return;
    }
    if (!fullName.trim()) {
      setMessage({ type: 'error', text: facility ? `أدخل ${facility.name} لإكمال ملف الحساب.` : 'أدخل الاسم الكامل لإكمال ملف الحساب.' });
      return;
    }
    if (facility && !wilaya.trim()) {
      setMessage({ type: 'error', text: `اختر ${facility?.wilaya} لإكمال ملف الحساب.` });
      return;
    }
    setIsSubmitting(true);
    try {
      await finishRegistration(user);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePhoneCodeSend = async () => {
    setMessage(null);
    if (!consent) {
      setMessage({ type: 'error', text: 'يجب الاطلاع على سياسة الخصوصية والموافقة عليها قبل المتابعة.' });
      return;
    }
    if (mode === 'register' && !fullName.trim()) {
      setMessage({ type: 'error', text: facility ? `أدخل ${facility.name} لإنشاء الحساب.` : 'أدخل الاسم الكامل لإنشاء الحساب.' });
      return;
    }
    if (mode === 'register' && facility && !wilaya.trim()) {
      setMessage({ type: 'error', text: `اختر ${facility?.wilaya} قبل إنشاء الحساب.` });
      return;
    }
    const auth = getFirebaseAuth();
    if (!auth) {
      setMessage({ type: 'error', text: 'إعداد Firebase غير مكتمل. أضف مفاتيح Firebase العامة إلى .env.local ثم أعد تشغيل التطبيق.' });
      return;
    }

    setIsSubmitting(true);
    try {
      recaptchaRef.current?.clear();
      const { RecaptchaVerifier } = await import('firebase/auth');
      recaptchaRef.current = new RecaptchaVerifier(auth, 'phone-recaptcha', { size: 'invisible' });
      const result = await sendPhoneVerification(phoneNumber.trim(), recaptchaRef.current);
      setConfirmationResult(result);
      setMessage({ type: 'info', text: 'أُرسل رمز التحقق. أدخله لإكمال تسجيل الدخول أو إنشاء الحساب.' });
    } catch (error) {
      setMessage({ type: 'error', text: errorMessage(error, 'تعذر إرسال رمز الهاتف. تحقق من الرقم وإعداد reCAPTCHA.') });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePhoneConfirm = async () => {
    if (!confirmationResult) {
      setMessage({ type: 'error', text: 'أرسل رمز التحقق أولاً.' });
      return;
    }
    if (!consent) {
      setMessage({ type: 'error', text: 'يجب الاطلاع على سياسة الخصوصية والموافقة عليها قبل المتابعة.' });
      return;
    }

    setIsSubmitting(true);
    setMessage(null);
    try {
      const credential = await confirmationResult.confirm(otp.trim());
      await finishAuthentication(credential.user);
    } catch (error) {
      setMessage({
        type: 'error',
        text: errorMessage(error, 'تعذر تأكيد الرمز. في وضع الدخول يجب أن يكون للهاتف حساب Doctor DZ مسجل مسبقاً.'),
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const changeMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setPasswordConfirmation('');
    setMessage(null);
    setConfirmationResult(null);
    setOtp('');
    recaptchaRef.current?.clear();
    recaptchaRef.current = null;
  };

  return (
    <main className="section-shell flex min-h-screen items-center justify-center py-8 sm:py-12">
      <div className="grid w-full max-w-5xl overflow-hidden rounded-[30px] border border-sky-100 bg-white/90 shadow-soft md:grid-cols-[0.82fr_1.18fr]">
        <aside className="relative hidden bg-gradient-to-br from-brand-dark via-[#0e5486] to-brand-sky p-8 text-white md:flex md:flex-col md:justify-between">
          <div className="flex items-center gap-3">
            <div className="dz-logo-mark h-14 w-14 rounded-2xl"><img src="/logo-mark.png" alt="" /></div>
            <div>
              <p className="text-xl font-black">Doctor DZ</p>
              <p className="text-xs text-sky-50/80">منصة الرعاية الرقمية</p>
            </div>
          </div>
          <div className="space-y-4">
            <p className="text-sm font-bold tracking-[0.12em] text-sky-100">حساب صحي موثوق</p>
            <h1 className="text-4xl font-black leading-tight">ابدأ من هوية صحيحة.</h1>
            <p className="max-w-sm text-base leading-8 text-sky-50/90">
              إنشاء الحساب وتسجيل الدخول مساران منفصلان، مع تحقق آمن وموافقة واضحة على الخصوصية.
            </p>
          </div>
          <div className="rounded-[22px] border border-white/15 bg-white/5 p-4 text-sm leading-7 text-sky-50/90">
            <strong className="text-white">الفئة المختارة:</strong> {selectedCategory.label}
          </div>
        </aside>

        <section className="p-5 sm:p-8 md:p-10" aria-labelledby="auth-heading">
          <div className="mb-6 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-bold text-brand-sky">المرحلة 1</p>
              <h2 id="auth-heading" className="mt-1 text-2xl font-black text-brand-deep sm:text-3xl">
                {mode === 'register' ? 'إنشاء حساب جديد' : 'تسجيل الدخول'}
              </h2>
            </div>
            <Link href="/" className="focus-ring inline-flex items-center rounded-full border border-sky-200 bg-white px-4 py-2 text-sm font-bold text-brand-dark transition hover:bg-sky-50">
              الرئيسية
            </Link>
          </div>

          <div className="mb-5 grid grid-cols-2 rounded-[16px] border border-slate-200 bg-slate-50 p-1" role="tablist" aria-label="نوع العملية">
            {(['register', 'login'] as AuthMode[]).map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={mode === item}
                onClick={() => changeMode(item)}
                className={`focus-ring rounded-[12px] px-3 py-2.5 text-sm font-bold transition ${
                  mode === item ? 'bg-white text-brand-deep shadow-sm' : 'text-slate-500 hover:text-brand-dark'
                }`}
              >
                {item === 'register' ? 'إنشاء حساب' : 'تسجيل الدخول'}
              </button>
            ))}
          </div>

          <div className="mb-5 space-y-3">
            <p className="text-sm font-bold text-slate-600">اختر الفئة</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {categories.map((item) => {
                const active = item.key === category;
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setCategory(item.key)}
                    className={`focus-ring rounded-[16px] border px-3 py-4 text-center font-extrabold transition ${
                      active ? 'border-brand-sky bg-brand-light text-brand-deep shadow-sm' : 'border-slate-200 bg-white text-slate-700 hover:border-sky-200 hover:bg-sky-50'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mb-5">
            <p className="mb-2 text-sm font-bold text-slate-600">طريقة {mode === 'register' ? 'التسجيل' : 'الدخول'}</p>
            <div className="flex rounded-[16px] border border-slate-200 bg-slate-50 p-1">
              {(['email', 'phone'] as AuthMethod[]).map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-pressed={method === item}
                  onClick={() => {
                    setMethod(item);
                    setConfirmationResult(null);
                    setMessage(null);
                    recaptchaRef.current?.clear();
                    recaptchaRef.current = null;
                  }}
                  className={`focus-ring flex-1 rounded-[12px] px-4 py-2.5 text-sm font-bold transition ${
                    method === item ? 'bg-white text-brand-deep shadow-sm' : 'text-slate-500 hover:text-brand-dark'
                  }`}
                >
                  {item === 'email' ? 'البريد الإلكتروني' : 'رقم الهاتف'}
                </button>
              ))}
            </div>
          </div>

          {method === 'email' ? (
            <form onSubmit={handleEmailSubmit} className="space-y-4">
              {mode === 'register' && (
                <label className="block">
                  <span className="mb-2 block text-sm font-bold text-slate-600">{facility ? facility.name : 'الاسم الكامل'}</span>
                  <input
                    value={fullName}
                    onChange={(event) => setFullName(event.target.value)}
                    autoComplete="name"
                    className="focus-ring w-full rounded-[15px] border border-slate-200 bg-white px-4 py-3 text-slate-800 placeholder:text-slate-400"
                    type="text"
                    maxLength={160}
                    required
                  />
                </label>
              )}
              {mode === 'register' && (
                <>
                <label className="block">
                  <span className="mb-2 block text-sm font-bold text-slate-600">{facility ? facility.wilaya : 'الولاية (اختياري للتقارير والدليل)'}</span>
                  <select value={wilaya} onChange={(event) => { setWilaya(event.target.value); setCommune(''); }} autoComplete="address-level1" required={Boolean(facility)} className="focus-ring w-full rounded-[15px] border border-slate-200 bg-white px-4 py-3 text-slate-800">
                    <option value="">{facility ? facility.pickWilaya : 'اختر الولاية أو اتركها فارغة'}</option>
                    {algerianWilayas.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                </label>
                <CommuneSelect wilaya={wilaya} value={commune} onChange={setCommune} />
                </>
              )}
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-600">البريد الإلكتروني</span>
                <input value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" className="focus-ring w-full rounded-[15px] border border-slate-200 bg-white px-4 py-3 text-slate-800 placeholder:text-slate-400" type="email" placeholder="name@example.com" required />
              </label>
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-600">كلمة المرور</span>
                <input value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={mode === 'register' ? 'new-password' : 'current-password'} className="focus-ring w-full rounded-[15px] border border-slate-200 bg-white px-4 py-3 text-slate-800 placeholder:text-slate-400" type="password" required minLength={6} />
              </label>
              {mode === 'register' && (
                <label className="block">
                  <span className="mb-2 block text-sm font-bold text-slate-600">تأكيد كلمة المرور</span>
                  <input value={passwordConfirmation} onChange={(event) => setPasswordConfirmation(event.target.value)} autoComplete="new-password" aria-invalid={passwordConfirmation !== '' && passwordConfirmation !== password} className="focus-ring w-full rounded-[15px] border border-slate-200 bg-white px-4 py-3 text-slate-800" type="password" required minLength={6} />
                  {passwordConfirmation !== '' && passwordConfirmation !== password && (
                    <span className="mt-1 block text-xs font-bold text-red-700">كلمتا المرور غير متطابقتين.</span>
                  )}
                </label>
              )}
              <ConsentControl checked={consent} onChange={setConsent} />
              {message && <FeedbackBox message={message} onAction={() => message.action === 'retry-provisioning' ? void retryRegistration() : changeMode('login')} disabled={isSubmitting} />}
              <button disabled={isSubmitting} type="submit" className="focus-ring w-full rounded-full bg-brand-dark px-6 py-3.5 text-base font-black text-white transition hover:-translate-y-0.5 hover:bg-brand-deep disabled:cursor-not-allowed disabled:opacity-70">
                {isSubmitting ? 'جارٍ المعالجة…' : mode === 'register' ? `إنشاء حساب ${selectedCategory.label}` : 'تسجيل الدخول'}
              </button>
              {mode === 'login' && (
                <button
                  type="button"
                  onClick={handlePasswordReset}
                  disabled={isSubmitting}
                  className="focus-ring w-full rounded-full px-4 py-2 text-sm font-bold text-brand-deep underline-offset-4 hover:underline disabled:cursor-not-allowed disabled:opacity-70"
                >
                  نسيت كلمة المرور؟ أرسل رابط إعادة التعيين
                </button>
              )}
            </form>
          ) : (
            <div className="space-y-4">
              {mode === 'register' && (
                <label className="block">
                  <span className="mb-2 block text-sm font-bold text-slate-600">{facility ? facility.name : 'الاسم الكامل'}</span>
                  <input value={fullName} onChange={(event) => setFullName(event.target.value)} autoComplete="name" className="focus-ring w-full rounded-[15px] border border-slate-200 bg-white px-4 py-3 text-slate-800" type="text" maxLength={160} required />
                </label>
              )}
              {mode === 'register' && (
                <>
                <label className="block">
                  <span className="mb-2 block text-sm font-bold text-slate-600">{facility ? facility.wilaya : 'الولاية (اختياري للتقارير والدليل)'}</span>
                  <select value={wilaya} onChange={(event) => { setWilaya(event.target.value); setCommune(''); }} autoComplete="address-level1" required={Boolean(facility)} className="focus-ring w-full rounded-[15px] border border-slate-200 bg-white px-4 py-3 text-slate-800">
                    <option value="">{facility ? facility.pickWilaya : 'اختر الولاية أو اتركها فارغة'}</option>
                    {algerianWilayas.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                </label>
                <CommuneSelect wilaya={wilaya} value={commune} onChange={setCommune} />
                </>
              )}
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-600">رقم الهاتف</span>
                <input value={phoneNumber} onChange={(event) => setPhoneNumber(event.target.value)} autoComplete="tel" className="focus-ring w-full rounded-[15px] border border-slate-200 bg-white px-4 py-3 text-left text-slate-800 placeholder:text-slate-400" type="tel" inputMode="tel" placeholder="+213 5xx xx xx xx" required />
              </label>
              <ConsentControl checked={consent} onChange={setConsent} />
              <button type="button" onClick={handlePhoneCodeSend} disabled={isSubmitting || !phoneNumber.trim()} className="focus-ring w-full rounded-full bg-brand-dark px-6 py-3.5 text-base font-black text-white transition hover:-translate-y-0.5 hover:bg-brand-deep disabled:cursor-not-allowed disabled:opacity-70">
                {isSubmitting ? 'جارٍ الإرسال…' : 'إرسال رمز التحقق'}
              </button>
              <div id="phone-recaptcha" />
              {confirmationResult && (
                <>
                  <label className="block">
                    <span className="mb-2 block text-sm font-bold text-slate-600">رمز التحقق</span>
                    <input value={otp} onChange={(event) => setOtp(event.target.value)} autoComplete="one-time-code" inputMode="numeric" className="focus-ring w-full rounded-[15px] border border-slate-200 bg-white px-4 py-3 text-left tracking-[0.3em] text-slate-800 placeholder:text-slate-400" type="text" placeholder="000000" required />
                  </label>
                  <button type="button" onClick={handlePhoneConfirm} disabled={isSubmitting || !otp.trim()} className="focus-ring w-full rounded-full bg-brand-sky px-6 py-3.5 text-base font-black text-brand-deep transition hover:bg-[#7ad6ff] disabled:cursor-not-allowed disabled:opacity-70">
                    {isSubmitting ? 'جارٍ التحقق…' : mode === 'register' ? 'تأكيد الرمز وإنشاء الحساب' : 'تأكيد الرمز وتسجيل الدخول'}
                  </button>
                </>
              )}
              {message && <FeedbackBox message={message} onAction={() => message.action === 'retry-provisioning' ? void retryRegistration() : changeMode('login')} disabled={isSubmitting} />}
              {category !== 'patient' && (
                <Link href="/verification" className="focus-ring block rounded-[14px] border border-sky-100 bg-sky-50 px-4 py-3 text-center text-sm font-bold text-brand-dark transition hover:bg-sky-100">
                  إرسال أو متابعة مستند التحقق المهني
                </Link>
              )}
            </div>
          )}
          {recoveryUser && mode === 'register' && message?.action !== 'retry-provisioning' && (
            <div className="mt-4 rounded-[15px] border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900" role="status">
              <p>توجد جلسة تسجيل محفوظة دون ملف Doctor DZ. اختر الفئة وأدخل الاسم الكامل ووافق على سياسة الخصوصية، ثم أكمل الحساب دون إنشاء هوية جديدة.</p>
              <button
                type="button"
                onClick={() => void retryRegistration()}
                disabled={isSubmitting}
                className="focus-ring mt-2 font-extrabold underline underline-offset-4 disabled:opacity-60"
              >
                {isSubmitting ? 'جارٍ إكمال الحساب…' : 'استكمال إنشاء ملف الحساب'}
              </button>
            </div>
          )}
          <p className="mt-5 text-center text-xs leading-6 text-slate-500">
            بمتابعة التسجيل، ستُحفظ موافقتك على النسخة الحالية من سياسة الخصوصية.
            {' '}<Link href="/privacy" className="font-bold text-brand-dark underline">اقرأ السياسة</Link>
          </p>
        </section>
      </div>
    </main>
  );
}

function ConsentControl({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="flex items-start gap-3 rounded-[15px] border border-slate-200 bg-slate-50 px-3 py-3 text-sm leading-6 text-slate-600">
      <input checked={checked} onChange={(event) => onChange(event.target.checked)} type="checkbox" className="mt-1 h-4 w-4 rounded border-slate-400 text-brand-sky focus:ring-brand-sky" />
      <span>أوافق على <Link href="/privacy" className="font-bold text-brand-dark underline">سياسة الخصوصية</Link> وأفهم كيفية استخدام بيانات الحساب.</span>
    </label>
  );
}

function FeedbackBox({ message, onAction, disabled = false }: { message: Feedback; onAction: () => void; disabled?: boolean }) {
  const color = message.type === 'success'
    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
    : message.type === 'error'
      ? 'border-red-200 bg-red-50 text-red-800'
      : 'border-sky-200 bg-sky-50 text-sky-800';
  return (
    <div role={message.type === 'error' ? 'alert' : 'status'} aria-live="polite" className={`rounded-[15px] border px-4 py-3 text-sm font-medium leading-6 ${color}`}>
      <p>{message.text}</p>
      {message.action === 'login' && (
        <button type="button" onClick={onAction} className="focus-ring mt-2 font-extrabold underline underline-offset-4">
          الانتقال إلى تسجيل الدخول
        </button>
      )}
      {message.action === 'retry-provisioning' && (
        <button type="button" onClick={onAction} disabled={disabled} className="focus-ring mt-2 font-extrabold underline underline-offset-4 disabled:opacity-60">
          إعادة محاولة إكمال الحساب
        </button>
      )}
    </div>
  );
}
