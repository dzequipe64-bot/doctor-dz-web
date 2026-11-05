'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { invokeFirebaseFunction, requirePublicSupabaseClient } from '@/lib/supabase';
import { manualPaymentInstructions } from '@/lib/manual-payment';

type ProfessionalAudience = 'doctor' | 'pharmacy' | 'lab';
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
      'الاطلاع على النتائج الطبية التي يشاركها المريض مع الطبيب.',
      'إنشاء وصفة بعد التحقق من الصلاحية والتفويض المناسب.',
    ],
    note: 'تتطلب الوظائف المهنية توثيق الحساب، وتبقى مشاركة الملف الطبي خاضعة لموافقة المريض.',
    accent: 'border-sky-200 bg-sky-50/80',
  },
  {
    audience: 'pharmacy',
    title: 'الصيدلية',
    eyebrow: 'إدارة مخزون وطلبات الصيدلية',
    summary: 'مساهمة مهنية في استمرارية Doctor DZ للصيدليات.',
    benefits: [
      'إدارة الأصناف والأسعار والكميات المنشورة للمرضى.',
      'متابعة طلبات المرضى وتحديث حالتها ومخزونها.',
    ],
    note: 'تتطلب الوظائف المهنية توثيق الحساب؛ وتؤكد الصيدلية التوفر والمتطلبات النظامية قبل التسليم.',
    accent: 'border-emerald-200 bg-emerald-50/70',
  },
  {
    audience: 'lab',
    title: 'المخبر',
    eyebrow: 'نتائج موثقة ومشاركة آمنة',
    summary: 'مساهمة مهنية في استمرارية Doctor DZ للمخابر.',
    benefits: [
      'رفع نتائج التحاليل للمرضى المرتبطين بالمخبر.',
      'حفظ النتائج ومشاركتها وفق الأذونات التي يمنحها المريض.',
    ],
    note: 'تتطلب الوظائف المهنية توثيق الحساب، ولا تُرفع النتائج إلا ضمن ربط وموافقة المريض.',
    accent: 'border-indigo-200 bg-indigo-50/70',
  },
];

const termLabels: Record<Plan['duration_months'], string> = {
  1: 'شهر واحد',
  6: '٦ أشهر',
  12: 'سنة واحدة',
};

function money(value: number) {
  return new Intl.NumberFormat('ar-DZ', { maximumFractionDigits: 0 }).format(value);
}

export default function PlansPage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [user, setUser] = useState<User | null>(null);
  const [selectedPlan, setSelectedPlan] = useState<Plan | null>(null);
  const [submission, setSubmission] = useState<Submission | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [statusError, setStatusError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    const app = getFirebaseApp();
    const unsubscribe = app ? onAuthStateChanged(getAuth(app), (currentUser) => {
      setUser(currentUser);
      if (!currentUser) {
        setSubmission(null);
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
    }) : () => setUser(null);

    void (async () => {
      try {
        const { data, error: queryError } = await requirePublicSupabaseClient()
          .from('public_subscription_plans')
          .select('id, plan_key, name, description, audience, duration_months, price_dzd, promo_price_dzd, currency')
          .in('audience', ['doctor', 'pharmacy', 'lab'])
          .order('duration_months', { ascending: true });
        if (!active) return;
        if (queryError) {
          setError(`تعذر تحميل الخطط: ${queryError.message} تأكد من تطبيق ترحيل الخطط المهنية ونشرها.`);
        } else {
          setPlans((data ?? []) as Plan[]);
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
      setError('يُقبل إثبات PDF أو صورة JPG/PNG بحجم لا يتجاوز ٥ ميغابايت.');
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

  const selectedPrice = selectedPlan ? selectedPlan.promo_price_dzd ?? selectedPlan.price_dzd : 0;

  return (
    <main dir="rtl" className="section-shell min-h-screen py-10 sm:py-16">
      <header className="mb-9 flex flex-wrap items-end justify-between gap-5">
        <div className="max-w-3xl">
          <p className="kicker">خطط Doctor DZ المهنية</p>
          <h1 className="mt-4 text-3xl font-black text-brand-deep sm:text-4xl">اشتراك واضح، ومراجعة يدوية</h1>
          <p className="mt-3 leading-8 text-slate-600">
            اختر الخطة المخصصة لفئتك المهنية. حوّل المبلغ عبر CCP أو بريدي موب ثم أرسل الإثبات؛
            رفع الملف لا يفعّل الاشتراك، وتبقى الموافقة للإدارة.
          </p>
        </div>
        <Link href="/" className="focus-ring rounded-full border border-sky-200 bg-white px-5 py-2.5 text-sm font-bold text-brand-dark">الرئيسية</Link>
      </header>

      <section className="mb-9 grid gap-4 rounded-3xl border border-sky-100 bg-sky-50 p-5 sm:grid-cols-[1fr_auto] sm:items-center sm:p-7" aria-label="تعليمات التحويل">
        <div>
          <p className="text-sm font-extrabold text-brand-dark">{manualPaymentInstructions.method}</p>
          <p className="mt-2 max-w-3xl text-sm leading-7 text-slate-700">
            حوّل قيمة الخطة المحددة إلى حساب CCP التالي، ثم أرفق صورة الإيصال أو ملف PDF.
            معلومات التحويل للعرض فقط؛ موافقة الإدارة بعد المراجعة هي التي تفعّل الاشتراك.
          </p>
        </div>
        <p dir="ltr" className="rounded-2xl border border-sky-200 bg-white px-5 py-4 text-center font-mono text-lg font-black tracking-wider text-brand-deep sm:text-xl">{manualPaymentInstructions.accountNumber}</p>
      </section>

      <div className="mb-7 rounded-2xl border border-slate-200 bg-white/80 px-5 py-4 text-sm leading-7 text-slate-700">
        هذه الخطط مساهمة مهنية لاستمرارية المنصة وليست شراءً لصلاحية طبية؛ وظائف الطبيب والمخبر والصيدلية تعتمد على توثيق الحساب والأذونات ذات الصلة.
      </div>

      {error && <p role="alert" className="mb-5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm leading-7 text-rose-800">{error}</p>}
      {notice && <p role="status" className="mb-5 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm leading-7 text-emerald-900">{notice}</p>}
      {statusError && <p role="alert" className="mb-5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-7 text-amber-900">{statusError}</p>}
      {submission?.status === 'pending' && <p role="status" className="mb-5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-7 text-amber-950">
        لديك طلب {submission.plan_name} قيد مراجعة الإدارة منذ {new Intl.DateTimeFormat('ar-DZ', { dateStyle: 'medium' }).format(new Date(submission.submitted_at))}. لن يُفعّل الاشتراك قبل الموافقة.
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
                      {category.title}<span className="ms-2 text-base font-bold text-brand-dark">٠{index + 1}</span>
                    </h2>
                    <p className="mt-3 text-sm leading-7 text-slate-700">{category.summary}</p>
                    <ul className="mt-4 space-y-2 text-sm leading-6 text-slate-700">
                      {category.benefits.map((benefit) => <li key={benefit} className="flex gap-2"><span aria-hidden="true" className="font-black text-brand-dark">•</span><span>{benefit}</span></li>)}
                    </ul>
                    <p className="mt-3 border-t border-brand-dark/10 pt-3 text-xs leading-6 text-slate-600">{category.note}</p>
                  </header>

                  <div className="grid gap-3 md:grid-cols-3">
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
                          اختيار وإرسال الإثبات
                        </button>
                      </article>
                    ))}
                    {!categoryPlans.length && <p className="rounded-2xl border border-white/80 bg-white p-5 text-sm leading-7 text-slate-600 md:col-span-3">لا توجد خطط منشورة لهذه الفئة حالياً.</p>}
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
          <h2 id="transfer-title" className="text-2xl font-black text-brand-deep">إرفاق إثبات التحويل</h2>
          <p className="mt-3 leading-7 text-slate-600">{selectedPlan.name} · {money(selectedPrice)} دج · {manualPaymentInstructions.method}</p>
          <p dir="ltr" className="mt-4 rounded-xl bg-sky-50 p-4 text-center font-mono text-lg font-bold text-brand-deep">{manualPaymentInstructions.accountNumber}</p>
          <form className="mt-5 space-y-4" onSubmit={(event) => void submitTransfer(event)}>
            <label className="block text-sm font-bold text-slate-700" htmlFor="transfer-proof">صورة الإيصال أو ملف PDF (حتى ٥ ميغابايت)</label>
            <input id="transfer-proof" name="proof" type="file" accept="image/jpeg,image/png,application/pdf" required disabled={busy}
              className="focus-ring block min-h-12 w-full rounded-xl border border-slate-200 p-3 text-sm file:me-3 file:rounded-full file:border-0 file:bg-brand-light file:px-4 file:py-2 file:font-bold file:text-brand-dark" />
            <p className="text-xs leading-6 text-slate-500">سيبقى الإثبات خاصاً، ولا يراه إلا المسؤول المخوّل عبر رابط مؤقت. لا ترسل معلومات طبية في هذا الملف. رفعه لا يفعّل الاشتراك.</p>
            <div className="flex flex-wrap gap-3 pt-2">
              <button type="submit" disabled={busy} className="focus-ring min-h-11 rounded-full bg-brand-dark px-5 font-bold text-white disabled:opacity-60">{busy ? 'جارٍ إرسال الطلب…' : 'إرسال للمراجعة'}</button>
              <button type="button" disabled={busy} onClick={() => setSelectedPlan(null)} className="focus-ring min-h-11 rounded-full border border-slate-200 px-5 font-bold text-slate-700">إلغاء</button>
            </div>
          </form>
        </section>
      </div>}
    </main>
  );
}
