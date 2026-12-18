'use client';

import { useFacilityLocale } from '@/lib/facility-i18n';
import { useCallback, useEffect, useState } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { facilityRequest } from '@/lib/facility';
import { Notice, SignInPrompt } from '../phase2-ui';

export const card = 'rounded-[24px] border border-slate-100 bg-white p-6 shadow-sm';
export const input = 'mt-1 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 font-normal';
export const primary = 'focus-ring min-h-11 rounded-full bg-brand-dark px-6 font-bold text-white disabled:opacity-60';
export const secondary = 'focus-ring min-h-11 rounded-full border border-slate-200 bg-white px-5 font-bold text-slate-600';

/** Signed-in clinic calls with one shared busy/error/message state. The server enforces every permission. */
export function useClinicRequest() {
  const { t } = useFacilityLocale();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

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

  const request = useCallback(async <T,>(payload: Record<string, unknown>, done?: string): Promise<T | null> => {
    if (!user) return null;
    setBusy(true);
    setError('');
    if (done) setMessage('');
    try {
      const data = await facilityRequest<{ result: T }>(user, payload);
      if (done) setMessage(done);
      return data.result;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('تعذر تنفيذ العملية.'));
      return null;
    } finally {
      setBusy(false);
    }
  }, [user]);

  const status = (
    <>
      {loading && <p className="py-10 text-center text-slate-500">{t('جارٍ التحميل…')}</p>}
      {!loading && !user && <SignInPrompt message={t('سجّل الدخول بحساب العيادة لمتابعة الملف.')} />}
      {error && <Notice>{error}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}
    </>
  );
  return { user, busy, request, status };
}
