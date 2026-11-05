'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { invokeFirebaseFunction } from '@/lib/supabase';

type CurrentSubscription = { status: string; ends_at: string; plan: { name: string; audience: string } };
type PaymentSubmission = {
  status: 'pending' | 'approved' | 'rejected';
  submitted_at: string;
  amount_dzd: number;
  plan_name: string;
  review_reason: string | null;
};

export default function PaymentResultPage() {
  const [user, setUser] = useState<User | null>(null);
  const [submission, setSubmission] = useState<PaymentSubmission | null>(null);
  const [subscription, setSubscription] = useState<CurrentSubscription | null>(null);
  const [message, setMessage] = useState('تحقق من حالة طلب التحويل ومراجعة الإدارة.');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const app = getFirebaseApp();
    return app ? onAuthStateChanged(getAuth(app), setUser) : () => setUser(null);
  }, []);

  const refresh = async () => {
    if (!user) {
      setMessage('سجّل الدخول للتحقق من حالة طلب التحويل والاشتراك.');
      return;
    }
    setBusy(true);
    try {
      const [paymentResult, subscriptionResult] = await Promise.all([
        invokeFirebaseFunction(user, 'manual-transfer', { body: { action: 'status' } }),
        invokeFirebaseFunction(user, 'subscription-status', { body: {} }),
      ]);
      if (paymentResult.error || paymentResult.data?.error) {
        throw new Error(paymentResult.data?.error ?? paymentResult.error?.message ?? 'تعذر جلب حالة طلب التحويل.');
      }
      if (subscriptionResult.error || subscriptionResult.data?.error) {
        throw new Error(subscriptionResult.data?.error ?? subscriptionResult.error?.message ?? 'تعذر جلب حالة الاشتراك.');
      }

      const latestSubmission = paymentResult.data?.submission as PaymentSubmission | null;
      setSubmission(latestSubmission);
      setSubscription(subscriptionResult.data.active && subscriptionResult.data.subscription
        ? subscriptionResult.data.subscription as CurrentSubscription
        : null);
      if (latestSubmission?.status === 'pending') {
        setMessage('وصل إثبات التحويل وهو الآن قيد مراجعة الإدارة. لن يتفعّل الاشتراك قبل الموافقة.');
      } else if (latestSubmission?.status === 'rejected') {
        setMessage('رُفض إثبات التحويل. راجع سبب الرفض أدناه، ثم أرسل إثباتاً جديداً من صفحة الخطط.');
      } else if (latestSubmission?.status === 'approved') {
        setMessage('تمت الموافقة على التحويل. حالة اشتراكك محدثة من سجل الخادم.');
      } else if (subscriptionResult.data.active) {
        setMessage('يوجد اشتراك نشط في حسابك.');
      } else {
        setMessage('لا يوجد طلب تحويل مسجل أو اشتراك نشط في حسابك حالياً.');
      }
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : 'تعذر التحقق من حالة الاشتراك.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main dir="rtl" className="section-shell flex min-h-screen items-center justify-center py-10">
      <section className="soft-card w-full max-w-2xl rounded-[30px] p-7 sm:p-10">
        <span className="kicker">حالة الاشتراك</span>
        <div className="mt-6 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-light text-2xl font-black text-brand-dark" aria-hidden="true">…</div>
        <h1 className="mt-5 text-3xl font-black text-brand-deep">متابعة التحويل اليدوي</h1>
        <p role="status" aria-live="polite" className="mt-3 leading-8 text-slate-600">{message}</p>
        {submission && <div className={`mt-4 rounded-2xl p-4 text-sm leading-7 ${submission.status === 'rejected' ? 'bg-rose-50 text-rose-900' : submission.status === 'approved' ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-950'}`}>
          <p className="font-bold">{submission.plan_name} · {new Intl.NumberFormat('ar-DZ').format(submission.amount_dzd)} دج · {submission.status === 'pending' ? 'قيد المراجعة' : submission.status === 'approved' ? 'مقبول' : 'مرفوض'}</p>
          {submission.status === 'rejected' && submission.review_reason && <p className="mt-1">سبب الرفض: {submission.review_reason}</p>}
        </div>}
        {subscription && <p className="mt-4 rounded-2xl bg-emerald-50 p-4 text-sm font-bold leading-7 text-emerald-800">{subscription.plan.name} · ينتهي في {new Intl.DateTimeFormat('ar-DZ', { dateStyle: 'medium' }).format(new Date(subscription.ends_at))}</p>}
        <div className="mt-7 flex flex-wrap gap-3">
          <button type="button" onClick={() => void refresh()} disabled={busy} className="focus-ring min-h-11 rounded-full bg-brand-dark px-5 font-bold text-white disabled:opacity-60">{busy ? 'جارٍ التحقق…' : 'تحديث الحالة'}</button>
          <Link href="/plans" className="focus-ring inline-flex min-h-11 items-center rounded-full border border-sky-200 bg-white px-5 font-bold text-brand-dark">عرض الخطط</Link>
          <Link href="/" className="focus-ring inline-flex min-h-11 items-center rounded-full border border-sky-200 bg-white px-5 font-bold text-brand-dark">الرئيسية</Link>
        </div>
        <p className="mt-6 text-xs leading-6 text-slate-500">رفع الإثبات لا يفعّل الاشتراك. لا تتغير حالة الدفع إلا بعد مراجعة مسؤول مخوّل وتسجيل قراره في الخادم.</p>
      </section>
    </main>
  );
}
