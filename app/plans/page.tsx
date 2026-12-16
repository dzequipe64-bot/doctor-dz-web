'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { invokeFirebaseFunction, requirePublicSupabaseClient } from '@/lib/supabase';
import { manualPaymentInstructions } from '@/lib/manual-payment';

type ProfessionalAudience = 'doctor' | 'pharmacy' | 'lab' | 'radiology' | 'clinic';
type Plan = {
  id: string;
  plan_key: string;
  name: string;
  description: string;
  audience: ProfessionalAudience;
  duration_months: 1 | 6 | 12;
  price_dzd: number;
  promo_price_dzd: number | null;
  currency: string;
};

type Submission = {
  id: string;
  status: 'pending' | 'approved' | 'rejected';
  plan_name: string;
  submitted_at: string;
  review_reason: string | null;
};
type ActiveSubscription = {
  active: boolean;
  subscription: { source: 'trial' | 'paid' | 'manual_grant'; ends_at: string; plan: { name: string; audience: string } } | null;
};

const categories: {
  audience: ProfessionalAudience;
  title: string;
  eyebrow: string;
  summary: string;
  benefits: string[];
  note: string;
  accent: string;
}[] = [
  {
    audience: 'doctor',
    title: 'الطبيب',
    eyebrow: 'رعاية متصلة بموافقة المريض',
    summary: 'مساهمة مهنية في استمرارية Doctor DZ للأطباء.',
    benefits: [
      'ظهور الملف المهني الموثق في الدليل العام خلال مدة الاشتراك.',
      'الاطلاع على النتائج الطبية التي يشاركها المريض مع الطبيب.',
      'إنشاء وصفة بعد التحقق من الصلاحية والتفويض المناسب.',
    ],
    note: 'تتطلب الوظائف المهنية توثيق الحساب، وتبقى مشاركة الملف الطبي خاضعة لموافقة المريض.',
    accent: 'border-sky-200 bg-sky-50/80',
  },
  {
    audience: 'pharmacy',
    title: 'الصيدلية',
    eyebrow: 'دليل دوائي للمرضى',
    summary: 'إتاحة البحث عن الأدوية المنشورة ومعلومات الصيدلية فقط.',
    benefits: [
      'عرض حتى 10 أصناف متاحة أثناء التجربة المجانية.',
      'عرض جميع الأصناف المنشورة خلال الاشتراك المدفوع.',
      'لا توجد طلبات أو حجوزات أو مدفوعات صيدلانية داخل الموقع.',
    ],
    note: 'تتولى الصيدلية والمريض تأكيد التوفر والتواصل مباشرةً خارج المنصة.',
    accent: 'border-emerald-200 bg-emerald-50/70',
  },
  {
    audience: 'lab',
    title: 'المخبر',
    eyebrow: 'نتائج موثقة ومشاركة آمنة',
    summary: 'مساهمة مهنية في استمرارية Doctor DZ للمخابر.',
    benefits: [
      'ظهور الملف المهني الموثق في الدليل العام خلال مدة الاشتراك.',
      'رفع نتائج التحاليل للمرضى المرتبطين بالمخبر.',
      'حفظ النتائج ومشاركتها وفق الأذونات التي يمنحها المريض.',
    ],
    note: 'تتطلب الوظائف المهنية توثيق الحساب، ولا تُرفع النتائج إلا ضمن ربط وموافقة المريض.',
    accent: 'border-indigo-200 bg-indigo-50/70',
  },
  {
    audience: 'radiology',
    title: 'مركز الأشعة',
    eyebrow: 'مسار موثق لطلبات الأشعة',
    summary: 'مساهمة مهنية في استمرارية Doctor DZ لمراكز الأشعة.',
    benefits: [
      'ظهور الملف المهني الموثق في الدليل العام خلال مدة الاشتراك.',
      'إدارة طلبات الأشعة المرسلة من الأطباء.',
      'تحديث المواعيد والتقارير النصية ضمن موافقة المريض.',
    ],
    note: 'لا يشمل الاشتراك رفع ملفات DICOM؛ لا تتغير الصلاحية الطبية بالتسديد.',
    accent: 'border-violet-200 bg-violet-50/70',
  },
  {
    audience: 'clinic',
    title: 'العيادة الخاصة',
    eyebrow: 'حساب مؤسسة صحية موثقة',
    summary: 'مساهمة مهنية في استمرارية Doctor DZ للعيادات الخاصة.',
    benefits: [
      'شهر تجريبي مجاني يبدأ بعد موافقة الإدارة على ملف العيادة.',
      'الاحتفاظ ببيانات العيادة ووثائقها عند انتهاء الاشتراك.',
      'الدفع عبر تحويل CCP بإثبات تراجعه الإدارة قبل التفعيل.',
    ],
    note: 'لا يُفعّل الاشتراك قبل موافقة الإدارة على إثبات الدفع، ولا تتغير الصلاحية الطبية بالتسديد.',
    accent: 'border-teal-200 bg-teal-50/70',
  },
];

const termLabels: Record<Plan['duration_months'], string> = {
  1: 'شهر واحد',
  6: '6 أشهر',
  12: 'سنة واحدة',
};
const expectedPrices = { 1: 1500, 12: 12000 } as const;

function money(value: number) {
  return new Intl.NumberFormat('ar-DZ-u-nu-latn', { maximumFractionDigits: 0 }).format(value);
}

export default function PlansPage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [user, setUser] = useState<User | null>(null);
  const [selectedPlan, setSelectedPlan] = useState<Plan | null>(null);
  const [submission, setSubmission] = useState<Submission | null>(null);
  const [activeSubscription, setActiveSubscription] = useState<ActiveSubscription | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [statusError, setStatusError] = useState('');
  const [notice, setNotice] = useState('');
  const [accountRole, setAccountRole] = useState('');

  useEffect(() => {
    let active = true;
    const app = getFirebaseApp();
    const unsubscribe = app ? onAuthStateChanged(getAuth(app), (currentUser) => {
      setUser(currentUser);
      if (currentUser) {
        void currentUser.getIdTokenResult()
          .then((token) => { if (active) setAccountRole(String(token.claims.role ?? token.claims.app_role ?? '')); })
          .catch(() => undefined);
      }
      if (currentUser) void currentUser.getIdTokenResult().then((token) => { if (active) setAccountRole(String(token.claims.role ?? token.claims.app_role ?? '')); }).catch(() => undefined);
      if (!currentUser) {
        setSubmission(null);
        setActiveSubscription(null);
        return;
      }
      void invokeFirebaseFunction(currentUser, 'manual-transfer', { body: { action: 'status' } })
        .then(({ data, error: invokeError }) => {
          if (invokeError || data?.error) throw new Error(data?.error ?? invokeError?.message ?? 'تعذر تحميل حالة الطلب.');
          if (active) setSubmission(data?.submission as Submission | null);
        })
        .catch((caught) => {
          if (active) setStatusError(caught instanceof Error ? caught.message : 'تعذر تحميل حالة الطلب.');
        });
      void invokeFirebaseFunction(currentUser, 'subscription-status', { body: {} })
        .then(({ data, error: invokeError }) => {
          if (invokeError || data?.error) throw new Error(data?.error ?? invokeError?.message ?? 'تعذر تحميل حالة الاشتراك.');
          if (active) setActiveSubscription(data as ActiveSubscription);
        })
        .catch((caught) => {
          if (active) setStatusError(caught instanceof Error ? caught.message : 'تعذر تحميل حالة الاشتراك.');
        });
    }) : () => setUser(null);

    void (async () => {
      try {
        const { data, error: queryError } = await requirePublicSupabaseClient()
          .from('public_subscription_plans')
          .select('id, plan_key, name, description, audience, duration_months, price_dzd, promo_price_dzd, currency')
          .in('audience', ['doctor', 'pharmacy', 'lab', 'radiology', 'clinic'])
          .order('duration_months', { ascending: true });
        if (!active) return;
        if (queryError) {
          setError(`تعذر تحميل الخطط: ${queryError.message} تأكد من تطبيق ترحيل الخطط المهنية ونشرها.`);
        } else {
          const currentPlans = (data ?? []) as Plan[];
          const pricedPlans = currentPlans.filter((plan) =>
            (plan.duration_months === 1 || plan.duration_months === 12) &&
            (plan.audience === 'clinic' || plan.price_dzd === expectedPrices[plan.duration_months]) &&
            (plan.audience === 'clinic' || plan.promo_price_dzd === null));
          const catalogReady = categories.every(({ audience }) =>
            [1, 12].every((duration) => pricedPlans.some((plan) =>
              plan.audience === audience && plan.duration_months === duration)));
          setPlans(pricedPlans);
          if (!catalogReady) {
            setError('لم تُطبّق الأسعار الجديدة على قاعدة البيانات بعد؛ أوقفنا عرض الخطط القديمة وإرسال طلبات الدفع حتى يكتمل التحديث.');
          }
        }
      } catch (caught) {
        if (active) setError(caught instanceof Error ? caught.message : 'خدمة الخطط غير متاحة حالياً.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const submitTransfer = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user || !selectedPlan) {
      setError('سجّل الدخول بحساب مهني نشط قبل إرسال طلب الاشتراك.');
      return;
    }
    const form = event.currentTarget;
    const file = new FormData(form).get('proof');
    if (!(file instanceof File) || !file.size) {
      setError('أرفق صورة التحويل أو ملف PDF لإرسال الطلب.');
      return;
    }
    if (file.size > manualPaymentInstructions.maxFileBytes ||
        !(manualPaymentInstructions.acceptedTypes as readonly string[]).includes(file.type)) {
      setError('يُقبل إثبات PDF أو صورة JPG/PNG بحجم لا يتجاوز 5 ميغابايت.');
      return;
    }

    const body = new FormData();
    body.set('plan_id', selectedPlan.id);
    body.set('proof', file);
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { data, error: invokeError } = await invokeFirebaseFunction(user, 'manual-transfer', { body });
      if (invokeError || data?.error) throw new Error(data?.error ?? invokeError?.message ?? 'تعذر إرسال إثبات التحويل.');
      setNotice('تم استلام إثبات التحويل. سيبقى الاشتراك قيد المراجعة ولن يتفعّل إلا بعد موافقة الإدارة.');
      setSelectedPlan(null);
      form.reset();
      const { data: statusData, error: statusInvokeError } = await invokeFirebaseFunction(user, 'manual-transfer', { body: { action: 'status' } });
      if (statusInvokeError || statusData?.error) throw new Error(statusData?.error ?? statusInvokeError?.message ?? 'تعذر تحديث حالة الطلب.');
      setSubmission(statusData?.submission as Submission | null);
      setStatusError('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر إرسال إثبات التحويل.');
    } finally {
      setBusy(false);
    }
  };

  const startChargilyCheckout = async () => {
    if (!user || !selectedPlan) {
      setError('سجّل الدخول بحساب مهني نشط قبل بدء الدفع.');
      return;
    }

    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { data, error: invokeError } = await invokeFirebaseFunction(user, 'chargily-checkout', {
        body: { plan_id: selectedPlan.id },
      });
      if (invokeError || data?.error) {
        throw new Error(data?.error ?? invokeError?.message ?? 'تعذر بدء الدفع عبر Chargily.');
      }
      if (typeof data?.checkout_url !== 'string') {
        throw new Error('لم يُرجع الخادم رابط دفع صالحاً.');
      }
      const checkoutUrl = new URL(data.checkout_url);
      if (checkoutUrl.protocol !== 'https:' ||
        checkoutUrl.hostname !== 'pay.chargily.dz' ||
        !/^(\/test)?\/checkouts\/[A-Za-z0-9_-]{1,200}\/pay$/.test(checkoutUrl.pathname) ||
        checkoutUrl.search || checkoutUrl.hash || checkoutUrl.username || checkoutUrl.password) {
        throw new Error('رابط الدفع لا يطابق نطاق Chargily الآمن.');
      }
      window.location.assign(checkoutUrl.href);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر بدء الدفع عبر Chargily.');
    } finally {
      setBusy(false);
    }
  };

  const selectedPrice = selectedPlan ? selectedPlan.promo_price_dzd ?? selectedPlan.price_dzd : 0;

  if (accountRole === 'hospital') {
    return (
      <main dir="rtl" className="section-shell min-h-screen py-10 sm:py-16">
        <h1 className="text-3xl font-black text-brand-deep">حساب المستشفى بلا اشتراك</h1>
        <p className="mt-4 max-w-2xl leading-8 text-slate-700">
          حسابات المستشفيات لا تخضع لأي اشتراك أو تجربة مجانية أو دفع في Doctor DZ. لا يُطلب منك أي تحويل مالي.
        </p>
        <Link href="/hospital" className="focus-ring mt-6 inline-flex min-h-11 items-center rounded-full bg-brand-dark px-5 font-bold text-white">العودة إلى بوابة المستشفى</Link>
      </main>
    );
  }

  return (
    <main dir="rtl" className="section-shell min-h-screen py-10 sm:py-16">
      <header className="mb-9 flex flex-wrap items-end justify-between gap-5">
        <div className="max-w-3xl">
          <p className="kicker">خطط Doctor DZ المهنية</p>
          <h1 className="mt-4 text-3xl font-black text-brand-deep sm:text-4xl">شهر تجريبي، ثم اشتراك واضح</h1>
          <p className="mt-3 leading-8 text-slate-600">
            بعد توثيق الحساب المهني يبدأ شهر مجاني تلقائياً. بعده اختر 1500 دج شهرياً أو 12000 دج سنوياً.
          </p>
        </div>
        <Link href="/" className="focus-ring rounded-full border border-sky-200 bg-white px-5 py-2.5 text-sm font-bold text-brand-dark">الرئيسية</Link>
      </header>

      <section className="mb-7 grid gap-3 rounded-3xl border border-violet-100 bg-gradient-to-l from-violet-50 to-sky-50 p-5 sm:grid-cols-3 sm:p-6" aria-label="ملخص الاشتراك">
        <article><p className="text-xs font-bold text-slate-500">الشهر الأول</p><p className="mt-1 text-xl font-black text-brand-deep">مجاني تلقائياً</p><p className="mt-1 text-xs leading-5 text-slate-600">ظهور أساسي في الدليل بعد الاعتماد؛ وللصيدلية حتى 10 أدوية منشورة.</p></article>
        <article><p className="text-xs font-bold text-slate-500">اشتراك شهري</p><p className="mt-1 text-xl font-black text-brand-deep">1500 دج</p><p className="mt-1 text-xs leading-5 text-slate-600">شهر واحد بعد انتهاء التجربة.</p></article>
        <article><p className="text-xs font-bold text-slate-500">اشتراك سنوي</p><p className="mt-1 text-xl font-black text-brand-deep">12000 دج</p><p className="mt-1 text-xs leading-5 text-slate-600">سنة كاملة بعد انتهاء التجربة.</p></article>
      </section>

      {activeSubscription?.active && activeSubscription.subscription && (
        <p role="status" className={`mb-5 rounded-2xl p-4 text-sm leading-7 ${activeSubscription.subscription.source === 'trial' ? 'border border-violet-200 bg-violet-50 text-violet-950' : 'border border-emerald-200 bg-emerald-50 text-emerald-900'}`}>
          {activeSubscription.subscription.source === 'trial' ? 'تجربتك المجانية نشطة' : 'اشتراكك نشط'} · {activeSubscription.subscription.plan.name} · حتى {new Intl.DateTimeFormat('ar-DZ-u-nu-latn', { dateStyle: 'medium' }).format(new Date(activeSubscription.subscription.ends_at))}
        </p>
      )}

      <div className="mb-7 rounded-2xl border border-slate-200 bg-white/80 px-5 py-4 text-sm leading-7 text-slate-700">
        هذه الخطط مساهمة مهنية لاستمرارية المنصة وليست شراءً لصلاحية طبية؛ وظائف الطبيب والمخبر والصيدلية تعتمد على توثيق الحساب والأذونات ذات الصلة.
      </div>

      {error && !selectedPlan && <p role="alert" className="mb-5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm leading-7 text-rose-800">{error}</p>}
      {notice && <p role="status" className="mb-5 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm leading-7 text-emerald-900">{notice}</p>}
      {statusError && <p role="alert" className="mb-5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-7 text-amber-900">{statusError}</p>}
      {submission?.status === 'pending' && <p role="status" className="mb-5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-7 text-amber-950">
        لديك طلب {submission.plan_name} قيد مراجعة الإدارة منذ {new Intl.DateTimeFormat('ar-DZ-u-nu-latn', { dateStyle: 'medium' }).format(new Date(submission.submitted_at))}. لن يُفعّل الاشتراك قبل الموافقة.
        <Link href="/payment/result" className="ms-2 font-bold underline">متابعة الحالة</Link>
      </p>}
      {submission?.status === 'rejected' && <p role="alert" className="mb-5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm leading-7 text-rose-900">
        رُفض إثبات التحويل السابق{submission.review_reason ? `: ${submission.review_reason}` : '.'} يمكنك إرسال إثبات جديد بعد التأكد من بيانات التحويل.
      </p>}

      {loading ? <p role="status" className="py-12 text-center text-slate-500">جارٍ تحميل الخطط…</p> : error ? null : plans.length ? (
        <div className="space-y-6" aria-label="الخطط المتاحة">
          {categories.map((category, index) => {
            const categoryPlans = plans
              .filter((plan) => plan.audience === category.audience)
              .sort((left, right) => left.duration_months - right.duration_months);
            return (
              <section key={category.audience} className={`overflow-hidden rounded-[28px] border p-5 sm:p-7 ${category.accent}`} aria-labelledby={`plans-${category.audience}`}>
                <div className="grid gap-6 lg:grid-cols-[minmax(220px,0.78fr)_2fr]">
                  <header className="flex flex-col justify-center">
                    <p className="text-xs font-extrabold tracking-wide text-brand-dark/70">{category.eyebrow}</p>
                    <h2 id={`plans-${category.audience}`} className="mt-2 text-2xl font-black text-brand-deep sm:text-3xl">
                      {category.title}<span className="ms-2 text-base font-bold text-brand-dark">{index + 1}</span>
                    </h2>
                    <p className="mt-3 text-sm leading-7 text-slate-700">{category.summary}</p>
                    <ul className="mt-4 space-y-2 text-sm leading-6 text-slate-700">
                      {category.benefits.map((benefit) => <li key={benefit} className="flex gap-2"><span aria-hidden="true" className="font-black text-brand-dark">•</span><span>{benefit}</span></li>)}
                    </ul>
                    <p className="mt-3 border-t border-brand-dark/10 pt-3 text-xs leading-6 text-slate-600">{category.note}</p>
                  </header>

                  <div className="grid gap-3 md:grid-cols-2">
                    {categoryPlans.map((plan) => (
                      <article key={plan.id} className="flex flex-col rounded-2xl border border-white/80 bg-white p-5 shadow-sm">
                        <p className="text-xs font-extrabold text-slate-500">{termLabels[plan.duration_months]}</p>
                        <h3 className="mt-2 text-lg font-black text-brand-deep">{plan.name}</h3>
                        <p className="mt-2 text-xs leading-6 text-slate-600">{plan.description}</p>
                        <p className="mt-3 text-3xl font-black text-brand-dark">
                          {money(plan.promo_price_dzd ?? plan.price_dzd)} <span className="text-sm">دج</span>
                        </p>
                        <p className="mt-1 text-xs text-slate-500">السعر الإجمالي بالدينار الجزائري</p>
                        <button type="button" onClick={() => {
                          if (!user) {
                            setError('سجّل الدخول بحساب مهني نشط قبل بدء طلب الاشتراك.');
                            return;
                          }
                          if (submission?.status === 'pending') {
                            setError('لديك طلب دفع قيد المراجعة بالفعل. انتظر قرار الإدارة قبل إرسال طلب آخر.');
                            return;
                          }
                          setError('');
                          setSelectedPlan(plan);
                        }} disabled={submission?.status === 'pending'}
                          className="focus-ring mt-5 min-h-11 rounded-full bg-brand-dark px-4 text-sm font-extrabold text-white transition hover:bg-brand-deep disabled:cursor-not-allowed disabled:opacity-60">
                          الاشتراك الآن
                        </button>
                      </article>
                    ))}
                    {!categoryPlans.length && <p className="rounded-2xl border border-white/80 bg-white p-5 text-sm leading-7 text-slate-600 md:col-span-2">لا توجد خطط منشورة لهذه الفئة حالياً.</p>}
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      ) : <div className="rounded-3xl border border-sky-100 bg-white p-8 text-center text-slate-600">لا توجد خطط منشورة حالياً.</div>}

      {selectedPlan && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" role="presentation" onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) setSelectedPlan(null);
      }}>
        <section role="dialog" aria-modal="true" aria-labelledby="transfer-title" className="w-full max-w-xl rounded-3xl bg-white p-6 shadow-2xl sm:p-8">
          <h2 id="transfer-title" className="text-2xl font-black text-brand-deep">إكمال الاشتراك</h2>
          <p className="mt-3 leading-7 text-slate-600">{selectedPlan.name} · {money(selectedPrice)} دج</p>
          <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm">
            <p className="font-bold text-slate-600">الحساب الذي سيُربط بالاشتراك</p>
            <p dir="ltr" className="mt-1 text-left font-semibold text-brand-deep">{user?.email || user?.phoneNumber || 'حسابك الحالي'}</p>
          </div>
          {error && <p role="alert" className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 p-3 text-sm leading-6 text-rose-800">{error}</p>}
          <section className="mt-5 rounded-2xl border border-sky-200 bg-sky-50 p-4">
            <h3 className="font-extrabold text-brand-deep">الدفع عبر Chargily</h3>
            <p className="mt-1 text-xs leading-6 text-slate-600">CIB أو البطاقة الذهبية عبر صفحة Chargily. يُفعّل الاشتراك تلقائياً بعد تأكيد الدفع من Chargily.</p>
            <button type="button" onClick={() => void startChargilyCheckout()} disabled={busy}
              className="focus-ring mt-3 min-h-11 rounded-full bg-brand-dark px-5 font-bold text-white disabled:opacity-60">
              {busy ? 'جارٍ تجهيز صفحة الدفع…' : 'المتابعة إلى Chargily'}
            </button>
          </section>
          <details open className="mt-4 rounded-2xl border border-slate-200 p-4">
            <summary className="cursor-pointer font-bold text-slate-700">التحويل اليدوي عبر {manualPaymentInstructions.method}</summary>
            <p className="mt-3 text-xs leading-6 text-slate-600">حوّل المبلغ إلى هذا الحساب، ثم أرفق الإيصال لإرسال الطلب.</p>
            <p dir="ltr" className="mt-3 rounded-xl bg-sky-50 p-4 text-center font-mono text-lg font-bold text-brand-deep">{manualPaymentInstructions.accountNumber}</p>
            <form className="mt-4 space-y-4" onSubmit={(event) => void submitTransfer(event)}>
              <label className="block text-sm font-bold text-slate-700" htmlFor="transfer-proof">صورة الإيصال أو ملف PDF (حتى 5 ميغابايت)</label>
              <input id="transfer-proof" name="proof" type="file" accept="image/jpeg,image/png,application/pdf" required disabled={busy}
                className="focus-ring block min-h-12 w-full rounded-xl border border-slate-200 p-3 text-sm file:me-3 file:rounded-full file:border-0 file:bg-brand-light file:px-4 file:py-2 file:font-bold file:text-brand-dark" />
              <p className="text-xs leading-6 text-slate-500">سيبقى الإثبات خاصاً، ولا يراه إلا المسؤول المخوّل عبر رابط مؤقت. لا ترسل معلومات طبية في هذا الملف. رفعه لا يفعّل الاشتراك.</p>
              <div className="flex flex-wrap gap-3 pt-2">
                <button type="submit" disabled={busy} className="focus-ring min-h-11 rounded-full bg-brand-dark px-5 font-bold text-white disabled:opacity-60">{busy ? 'جارٍ إرسال الطلب…' : 'إرسال للمراجعة'}</button>
              </div>
            </form>
          </details>
          <button type="button" disabled={busy} onClick={() => setSelectedPlan(null)}
            className="focus-ring mt-4 min-h-11 rounded-full border border-slate-200 px-5 font-bold text-slate-700 disabled:opacity-60">إلغاء</button>
        </section>
      </div>}
    </main>
  );
}
