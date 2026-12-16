'use client';

import { useFacilityLocale } from '@/lib/facility-i18n';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { billingStateLabels, facilityRequest, formatDate, type ClinicBilling } from '@/lib/facility';

function money(value: number) {
  return new Intl.NumberFormat('ar-DZ-u-nu-latn', { maximumFractionDigits: 0 }).format(value);
}

/** Clinic-only subscription card. Hospitals never render it. */
export function ClinicBillingCard({ user }: { user: User }) {
  const { t, locale } = useFacilityLocale();
  const [billing, setBilling] = useState<ClinicBilling | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    facilityRequest<{ billing: ClinicBilling }>(user, { action: 'billing' })
      .then((data) => { if (active) setBilling(data.billing); })
      .catch((caught) => { if (active) setError(caught instanceof Error ? caught.message : t('تعذر تحميل حالة الاشتراك.')); });
    return () => { active = false; };
  }, [user]);

  if (error) return <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{error}</p>;
  if (!billing?.billing_applicable || !billing.state) return null;
  const needsPayment = billing.state === 'TRIAL_EXPIRED' || billing.state === 'SUBSCRIPTION_EXPIRED';
  const canRenew = needsPayment || billing.state === 'TRIAL_ACTIVE' || billing.state === 'ACTIVE';

  return (
    <section className="rounded-[24px] border border-teal-100 bg-white p-6 shadow-sm" aria-labelledby="clinic-billing">
      <h2 id="clinic-billing" className="text-lg font-black text-brand-deep">{t('الاشتراك')}</h2>
      <p className="mt-2 text-sm font-bold text-slate-800">{t(billingStateLabels[billing.state])}</p>
      {billing.ends_at && (
        <p className="mt-1 text-sm text-slate-600">
          {t('ينتهي في')} {formatDate(billing.ends_at)}
          {typeof billing.days_left === 'number' && ` · ${locale === 'fr' ? `${billing.days_left} jours restants` : `متبقٍ ${billing.days_left} يوماً`}`}
        </p>
      )}
      {needsPayment && (
        <p className="mt-2 text-sm leading-7 text-rose-800">
          {t('الميزات المدفوعة مقيّدة حالياً، وبيانات العيادة ووثائقها محفوظة بالكامل.')}
        </p>
      )}
      {billing.state === 'PAYMENT_PENDING' && billing.payment_pending_since && (
        <p className="mt-2 text-sm text-slate-600">{t('أُرسل الإثبات في')} {formatDate(billing.payment_pending_since)} {t('ولن يُفعّل الاشتراك قبل موافقة الإدارة.')}</p>
      )}
      {billing.last_rejection && billing.state !== 'ACTIVE' && billing.state !== 'TRIAL_ACTIVE' && (
        <p className="mt-2 text-sm text-rose-800">{t('رُفض إثبات الدفع السابق')}{billing.last_rejection.reason ? `: ${billing.last_rejection.reason}` : '.'}</p>
      )}
      {billing.plans && billing.plans.length > 0 && (
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {billing.plans.map((plan) => (
            <li key={plan.id} className="rounded-2xl border border-slate-100 bg-slate-50 px-4 py-3 text-sm">
              <span className="font-bold">{plan.name}</span> · {money(plan.promo_price_dzd ?? plan.price_dzd)} {t('دج')}
            </li>
          ))}
        </ul>
      )}
      {canRenew && billing.state !== 'PAYMENT_PENDING' && (
        <Link href="/plans" className="focus-ring mt-4 inline-flex min-h-11 items-center rounded-full bg-brand-dark px-5 text-sm font-bold text-white">
          {t(needsPayment ? 'تجديد الاشتراك عبر CCP' : 'عرض خطط الاشتراك')}
        </Link>
      )}
    </section>
  );
}
