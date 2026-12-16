'use client';

import { FacilityLocaleToggle, useFacilityLocale } from '@/lib/facility-i18n';
import { CopyCode } from './copy-code';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import {
  documentStatusLabels, facilityRequest, formatDate, verificationStatusLabels,
  type FacilitySnapshot,
} from '@/lib/facility';
import { Notice, SignInPrompt } from '../phase2-ui';
import { ClinicBillingCard } from './clinic-billing';

const homeCopy = {
  clinic: { noun: 'العيادة', fallback: 'عيادتي', register: '/clinic/register', start: 'بدء تسجيل العيادة', resume: 'متابعة ملف العيادة', approved: 'اعتُمدت مؤسستك. فضاء العيادة مفعّل: افتحه من الزر أدناه.', pending: 'ملفك قيد المراجعة. لا تبدأ التجربة المجانية قبل اعتماد الإدارة.' },
  hospital: { noun: 'المستشفى', fallback: 'مستشفاي', register: '/hospital/register', start: 'بدء تسجيل المستشفى', resume: 'متابعة ملف المستشفى', approved: 'اعتُمدت مؤسستك. فضاء المستشفى مفعّل ومجاني: افتحه من الزر أدناه.', pending: 'ملفك قيد المراجعة. لا يوجد اشتراك أو دفع في حساب المستشفى.' },
} as const;

export function FacilityHome({ kind }: { kind: 'clinic' | 'hospital' }) {
  const { t, dir } = useFacilityLocale();
  const copy = homeCopy[kind];
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [snapshot, setSnapshot] = useState<FacilitySnapshot | null>(null);

  const load = useCallback(async (current: User) => {
    setError('');
    try {
      const data = await facilityRequest<FacilitySnapshot & { ok: boolean }>(current, { action: 'get' });
      setSnapshot(data);
      if (data.notifications.some((item) => !item.read_at)) {
        void facilityRequest(current, { action: 'mark-notifications-read' }).catch(() => undefined);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('تعذر تحميل ملف العيادة.'));
    }
  }, []);

  useEffect(() => {
    const app = getFirebaseApp();
    if (!app) {
      setError(t('إعداد تسجيل الدخول غير مكتمل.'));
      setLoading(false);
      return;
    }
    return onAuthStateChanged(getAuth(app), async (next) => {
      setUser(next);
      if (next) await load(next);
      setLoading(false);
    });
  }, [load]);

  const facility = snapshot?.facility ?? null;
  const status = facility?.verification_status ?? 'DRAFT';
  const editable = status === 'DRAFT' || status === 'DOCUMENTS_REQUIRED';
  const labelFor = (docType: string) => snapshot?.requirements.find((item) => item.doc_type === docType)?.label ?? docType;

  return (
    <main dir={dir} className="min-h-screen px-4 py-10">
      <div className="section-shell mx-auto max-w-3xl space-y-5">
        <FacilityLocaleToggle />
        <Link href="/" className="font-black text-brand-deep">Doctor DZ</Link>
        <h1 className="text-3xl font-black text-brand-deep">{facility?.official_name || t(copy.fallback)}</h1>
        {loading && <p className="py-10 text-center text-slate-500">{t('جارٍ التحميل…')}</p>}
        {!loading && !user && <SignInPrompt message={t(`سجّل الدخول بحساب ${copy.noun} لمتابعة الملف.`)} />}
        {error && <Notice>{error}</Notice>}

        {user && snapshot && (
          <>
            <section className="rounded-[24px] border border-sky-100 bg-white p-6 shadow-sm">
              <p className="text-sm font-bold text-slate-500">{t('حالة التحقق الإداري')}</p>
              <p className="mt-1 text-2xl font-black text-brand-deep">{facility ? t(verificationStatusLabels[status]) : t('لم يبدأ التسجيل')}</p>
              {facility?.submitted_at && <p className="mt-1 text-sm text-slate-600">{t('أُرسل الملف بتاريخ')} {formatDate(facility.submitted_at)}</p>}
              {status === 'PENDING_REVIEW' && <div className="mt-3"><Notice kind="info">{t(copy.pending)}</Notice></div>}
              {status === 'DOCUMENTS_REQUIRED' && <div className="mt-3"><Notice>{t('طلبت الإدارة وثائق إضافية أو تصحيحًا. راجع التعليقات أدناه ثم أعد الإرسال.')}{facility?.review_note ? ` ${t('ملاحظة الإدارة:')} ${facility.review_note}` : ''}</Notice></div>}
              {status === 'REJECTED' && <div className="mt-3"><Notice>{t('لم يُعتمد الملف.')}{facility?.review_note ? ` ${t('السبب:')} ${facility.review_note}` : ''}</Notice></div>}
              {status === 'SUSPENDED' && <div className="mt-3"><Notice>{t('الحساب موقوف بقرار إداري. تواصل مع الدعم.')}</Notice></div>}
              {status === 'APPROVED' && <div className="mt-3"><Notice kind="success">{t(copy.approved)}</Notice></div>}
              {(editable || !facility) && (
                <Link href={copy.register} className="focus-ring mt-4 inline-flex rounded-full bg-brand-dark px-5 py-3 font-bold text-white hover:bg-brand-deep">
                  {t(facility ? copy.resume : copy.start)}
                </Link>
              )}
            </section>

            {snapshot.account_code && <CopyCode code={snapshot.account_code} label={t('كود حسابك للتنسيق مع بقية الفئات')} copyLabel={t('نسخ')} copiedLabel={t('تم النسخ')} />}
            {status === 'APPROVED' && (
              <Link href="/directory?category=pharmacy" className="focus-ring inline-flex min-h-11 items-center rounded-full border border-sky-200 bg-white px-5 font-bold text-brand-dark">{t('البحث عن صيدلية')}</Link>
            )}
            {status === 'APPROVED' && (
              <Link href={`/${kind}/manage`} className="focus-ring flex min-h-14 w-full items-center justify-center rounded-full bg-brand-dark px-5 text-lg font-black text-white hover:bg-brand-deep">{t(`فتح فضاء ${copy.noun}`)}</Link>
            )}
            {kind === 'clinic' && user && <ClinicBillingCard user={user} />}

            {snapshot.documents.length > 0 && (
              <section className="rounded-[24px] border border-sky-100 bg-white p-6 shadow-sm">
                <h2 className="text-lg font-black text-brand-deep">{t('الوثائق')}</h2>
                <ul className="mt-3 divide-y divide-slate-100">
                  {snapshot.documents.map((doc) => (
                    <li key={doc.id} className="py-3 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-slate-800">{labelFor(doc.doc_type)}</span>
                        <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold">{t(documentStatusLabels[doc.status])}</span>
                      </div>
                      <p className="text-slate-500">{doc.original_name} · {formatDate(doc.uploaded_at)}</p>
                      {doc.admin_comment && <p className="mt-1 text-amber-800">{t('تعليق الإدارة:')} {doc.admin_comment}</p>}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="rounded-[24px] border border-sky-100 bg-white p-6 shadow-sm">
              <h2 className="text-lg font-black text-brand-deep">{t('الإشعارات')}</h2>
              {snapshot.notifications.length === 0 ? (
                <p className="mt-2 text-sm text-slate-500">{t('لا توجد إشعارات بعد.')}</p>
              ) : (
                <ul className="mt-3 space-y-3">
                  {snapshot.notifications.map((item) => (
                    <li key={item.id} className={`rounded-2xl border px-4 py-3 text-sm ${item.read_at ? 'border-slate-100' : 'border-sky-200 bg-sky-50'}`}>
                      <p className="font-black text-slate-800">{item.title}</p>
                      <p className="mt-1 leading-7 text-slate-600">{item.message}</p>
                      <p className="mt-1 text-xs text-slate-400">{formatDate(item.created_at)}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
