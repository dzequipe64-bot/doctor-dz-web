'use client';

import { useFacilityLocale } from '@/lib/facility-i18n';
import { useEffect, useState } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { SignInPrompt } from '../phase2-ui';
import { ClinicBillingCard } from './clinic-billing';

const benefits = [
  'ملفات المرضى وسجل الزيارات في مكان واحد.',
  'مواعيد الأطباء مع احترام ساعات العمل ومنع التعارض.',
  'استشارات ووصفات طبية قابلة للطباعة.',
  'طلب تحاليل وأشعة من المخابر ومراكز الأشعة بعد موافقة المريض.',
  'فواتير ومدفوعات وتحصيل جزئي ومتابعة الديون.',
  'مخزون المعدات والمستلزمات مع تنبيه النقص والانتهاء.',
  'تقارير وإحصائيات عن النشاط والإيرادات.',
  'فريق عمل بأدوار وصلاحيات: أطباء، ممرضون، سكرتارية، محاسبون.',
  'أقسام طبية وملف لكل طبيب وجدول عمله.',
  'صفحة عامة للعيادة في الدليل مع طلبات المواعيد من المرضى.',
  'إشعارات للمرضى المرتبطين بالعيادة عند حجز موعدهم أو تغييره.',
  'تجربة مجانية لمدة شهر قبل أي دفع.',
];

export function ClinicSubscription() {
  const { t } = useFacilityLocale();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const app = getFirebaseApp();
    if (!app) {
      setLoading(false);
      return;
    }
    return onAuthStateChanged(getAuth(app), (next) => {
      setUser(next);
      setLoading(false);
    });
  }, []);

  return (
    <main className="space-y-5">
      <h1 className="text-3xl font-black text-brand-deep">{t('الاشتراك')}</h1>
      {loading && <p className="py-10 text-center text-slate-500">{t('جارٍ التحميل…')}</p>}
      {!loading && !user && <SignInPrompt message={t('سجّل الدخول بحساب العيادة لمتابعة الملف.')} />}
      {user && <ClinicBillingCard user={user} />}
      <section aria-labelledby="benefits-title" className="rounded-[24px] border border-slate-100 bg-white p-6 shadow-sm">
        <h2 id="benefits-title" className="text-xl font-black text-brand-deep">{t('مزايا اشتراك العيادة')}</h2>
        <ul className="mt-4 grid gap-3 sm:grid-cols-2">
          {benefits.map((item) => (
            <li key={item} className="flex items-start gap-2 rounded-2xl bg-slate-50 px-4 py-3 text-sm leading-7 text-slate-700">
              <span aria-hidden="true" className="mt-1 font-black text-emerald-600">✓</span>{t(item)}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
