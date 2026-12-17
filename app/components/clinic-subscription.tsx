'use client';

import { useFacilityLocale } from '@/lib/facility-i18n';
import { useEffect, useState } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { SignInPrompt } from '../phase2-ui';
import { ClinicBillingCard } from './clinic-billing';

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
    </main>
  );
}
