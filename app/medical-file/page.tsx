'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PageFrame, Notice, SignInPrompt, useVerifiedProfile } from '@/app/phase2-ui';
import { PatientRadiologyResults } from '@/app/components/patient-radiology-results';
import { signOutCurrentUser } from '@/lib/firebase';
import { requireSupabaseClient } from '@/lib/supabase';
import { downloadLabResult } from '@/lib/phase2-download';
import MedicationWorkspace from './medication-workspace';

type Result = {
  id: string;
  test_type: string;
  tested_at: string;
  structured_values: Record<string, unknown>;
  file_path: string | null;
  visibility: 'visible' | 'hidden' | 'declined';
  created_at: string;
};
type LabLink = { id: string; lab_id: string; consent_status: 'active' | 'revoked'; consented_at: string; revoked_at: string | null };
type ShareCode = { id: string; scope: string[]; expires_at: string; revoked_at: string | null; created_at: string };
type AccessEntry = {
  result_id: string;
  viewer_id: string;
  viewer_role: 'patient' | 'doctor' | 'lab' | 'pharmacy' | 'admin';
  viewed_at: string;
};

function localDateTime(date: Date) {
  const adjusted = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return adjusted.toISOString().slice(0, 16);
}

function formatDate(date: string) {
  return new Intl.DateTimeFormat('ar-DZ-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(date));
}

function readableError(error: unknown) {
  return error instanceof Error ? error.message : 'تعذر إتمام العملية. حاول مجدداً.';
}

async function makeShareSecret() {
  const randomBytes = crypto.getRandomValues(new Uint8Array(16));
  const code = Array.from(randomBytes, (byte) => byte.toString(16).padStart(2, '0').toUpperCase()).join('').match(/.{1,4}/g)?.join('-') ?? '';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code.replaceAll('-', '')));
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return { code, hash };
}

export default function MedicalFilePage() {
  const auth = useVerifiedProfile('patient');
  const [results, setResults] = useState<Result[]>([]);
  const [links, setLinks] = useState<LabLink[]>([]);
  const [shares, setShares] = useState<ShareCode[]>([]);
  const [accessLog, setAccessLog] = useState<AccessEntry[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [labCode, setLabCode] = useState('');
  const [expiresAt, setExpiresAt] = useState(() => localDateTime(new Date(Date.now() + 24 * 60 * 60 * 1000)));
  const [oneTimeCode, setOneTimeCode] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [liveStatus, setLiveStatus] = useState('');
  const [busy, setBusy] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState('');

  const handleRecoverySignOut = async () => {
    setSigningOut(true);
    setSignOutError('');
    try {
      await signOutCurrentUser();
    } catch {
      setSignOutError('تعذر تسجيل الخروج الآن. أعد المحاولة.');
    } finally {
      setSigningOut(false);
    }
  };

  const loadData = useCallback(async (silent = false) => {
    if (!auth.profile) return;
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const supabase = requireSupabaseClient();
      const [resultQuery, linkQuery, shareQuery, logQuery] = await Promise.all([
        supabase.from('lab_results').select('id, test_type, tested_at, structured_values, file_path, visibility, created_at')
          .eq('patient_id', auth.profile.user_id).order('tested_at', { ascending: false }),
        supabase.from('patient_lab_links').select('id, lab_id, consent_status, consented_at, revoked_at')
          .eq('patient_id', auth.profile.user_id).order('consented_at', { ascending: false }),
        supabase.from('share_codes').select('id, scope, expires_at, revoked_at, created_at')
          .eq('patient_id', auth.profile.user_id).order('created_at', { ascending: false }),
        supabase.from('access_log').select('result_id, viewer_id, viewer_role, viewed_at')
          .eq('patient_id', auth.profile.user_id).order('viewed_at', { ascending: false }).limit(20),
      ]);
      const failed = [resultQuery, linkQuery, shareQuery, logQuery].find((query) => query.error);
      if (failed?.error) throw new Error(`تعذر تحميل الملف الطبي: ${failed.error.message}`);
      setResults((resultQuery.data ?? []) as Result[]);
      setLinks((linkQuery.data ?? []) as LabLink[]);
      setShares((shareQuery.data ?? []) as ShareCode[]);
      setAccessLog((logQuery.data ?? []) as AccessEntry[]);
      const visibleIds = new Set((resultQuery.data ?? [])
        .filter((result) => result.visibility === 'visible')
        .map((result) => result.id));
      setSelected((current) => current.filter((id) => visibleIds.has(id)));
    } catch (caught) {
      setError(readableError(caught));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [auth.profile]);

  useEffect(() => {
    if (auth.profile) void loadData();
    else if (!auth.loading) setLoading(false);
  }, [auth.profile, auth.loading, loadData]);

  useEffect(() => {
    if (!auth.profile) return;
    const channel = requireSupabaseClient()
      .channel(`patient-lab-results-${auth.profile.user_id}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'lab_results',
        filter: `patient_id=eq.${auth.profile.user_id}`,
      }, () => {
        setNotice('وصلت نتيجة مختبر جديدة إلى ملفك الطبي.');
        void loadData(true);
      })
      .on('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'lab_results',
        filter: `patient_id=eq.${auth.profile.user_id}`,
      }, () => { void loadData(true); })
      .subscribe((status) => {
        setLiveStatus(status === 'SUBSCRIBED'
          ? ''
          : 'التحديث المباشر غير متاح حالياً؛ استخدم «تحديث الملف» لمزامنة النتائج.');
      });
    return () => {
      void requireSupabaseClient().removeChannel(channel);
    };
  }, [auth.profile, loadData]);

  const visibleResults = useMemo(() => results.filter((result) => result.visibility === 'visible'), [results]);
  async function connectLab(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    setBusy('connect');
    try {
      const { error: rpcError } = await requireSupabaseClient().rpc('connect_patient_to_lab', { p_lab_code: labCode.trim() });
      if (rpcError) throw new Error(`تعذر ربط المختبر: ${rpcError.message}`);
      setLabCode('');
      setNotice('تم تسجيل موافقتك وربط المختبر.');
      await loadData();
    } catch (caught) {
      setError(readableError(caught));
    } finally {
      setBusy('');
    }
  }

  async function revokeLab(labId: string) {
    setError('');
    setNotice('');
    setBusy(`lab-${labId}`);
    try {
      const { error: rpcError } = await requireSupabaseClient().rpc('revoke_patient_lab_access', { p_lab_id: labId });
      if (rpcError) throw new Error(`تعذر إلغاء الموافقة: ${rpcError.message}`);
      setNotice('أُلغيت موافقة هذا المختبر.');
      await loadData();
    } catch (caught) {
      setError(readableError(caught));
    } finally {
      setBusy('');
    }
  }

  async function changeVisibility(result: Result, visibility: 'hidden' | 'declined') {
    const question = visibility === 'hidden'
      ? 'إخفاء هذه النتيجة؟ لن تظهر ضمن المشاركات الجديدة.'
      : 'رفض هذه النتيجة؟ لن تكون متاحة للمشاركة.';
    if (!window.confirm(question)) return;
    setBusy(`result-${result.id}`);
    setError('');
    setNotice('');
    try {
      const { error: updateError } = await requireSupabaseClient().from('lab_results')
        .update({ visibility }).eq('id', result.id).eq('patient_id', auth.profile?.user_id);
      if (updateError) throw new Error(`تعذر تحديث ظهور النتيجة: ${updateError.message}`);
      setNotice(visibility === 'hidden' ? 'أُخفيت النتيجة.' : 'رُفضت النتيجة.');
      await loadData();
    } catch (caught) {
      setError(readableError(caught));
    } finally {
      setBusy('');
    }
  }

  async function downloadReport(resultId: string) {
    if (!auth.user) return;
    setBusy(`download-${resultId}`);
    setError('');
    try {
      await downloadLabResult(auth.user, resultId);
    } catch (caught) {
      setError(readableError(caught));
    } finally {
      setBusy('');
    }
  }

  async function createShare(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    setOneTimeCode('');
    const expiry = new Date(expiresAt);
    if (selected.length === 0) {
      setError('اختر نتيجة واحدة على الأقل للمشاركة.');
      return;
    }
    if (Number.isNaN(expiry.getTime()) || expiry <= new Date() || expiry > new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)) {
      setError('اختر وقت انتهاء خلال الأيام السبعة القادمة.');
      return;
    }

    setBusy('share');
    try {
      const { code, hash } = await makeShareSecret();
      const { error: rpcError } = await requireSupabaseClient().rpc('create_patient_share_code', {
        p_code_hash: hash,
        p_scope: selected,
        p_expires_at: expiry.toISOString(),
      });
      if (rpcError) throw new Error(`تعذر إنشاء رمز المشاركة: ${rpcError.message}`);
      setOneTimeCode(code);
      setNotice('أُنشئ رمز مشاركة جديد. انسخه الآن؛ لن يظهر مرة أخرى.');
      await loadData();
    } catch (caught) {
      setError(readableError(caught));
    } finally {
      setBusy('');
    }
  }

  async function revokeShare(id: string) {
    setBusy(`share-${id}`);
    setError('');
    setNotice('');
    try {
      const { error: updateError } = await requireSupabaseClient().from('share_codes')
        .update({ revoked_at: new Date().toISOString() }).eq('id', id);
      if (updateError) throw new Error(`تعذر إلغاء رمز المشاركة: ${updateError.message}`);
      setNotice('أُلغي رمز المشاركة.');
      await loadData();
    } catch (caught) {
      setError(readableError(caught));
    } finally {
      setBusy('');
    }
  }

  return (
    <PageFrame active="patient">
      <div className="dz-screen mb-8 flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
        <div>
          <p className="text-sm font-extrabold tracking-wide text-sky-700">مساحة المريض · تحكمك أولاً</p>
          <h1 className="mt-2 text-3xl font-black text-brand-deep sm:text-4xl">ملفي الطبي</h1>
          <p className="mt-2 max-w-2xl leading-7 text-slate-600">راجع نتائجك، اختر ما تريد مشاركته، وأوقف أي إذن متى شئت.</p>
        </div>
        {auth.profile?.patient_code && (
          <div className="rounded-2xl border border-sky-100 bg-white px-4 py-3 text-sm">
            <span className="block text-slate-500">رمز المريض</span>
            <b dir="ltr" className="mt-1 block font-mono text-brand-deep">{auth.profile.patient_code}</b>
          </div>
        )}
      </div>

      {auth.loading && <Notice kind="info">جارٍ التحقق من الحساب…</Notice>}
      {!auth.loading && !auth.user && auth.error && <Notice>{auth.error}</Notice>}
      {!auth.loading && !auth.user && !auth.error && <SignInPrompt message="سجّل الدخول بحساب المريض لعرض نتائجك وإدارة الموافقات." />}
      {!auth.loading && auth.user && auth.error && (
        <section aria-labelledby="profile-recovery-title" className="mx-auto max-w-4xl space-y-4">
          <Notice>{auth.error}</Notice>
          <div className="overflow-hidden rounded-[24px] border border-sky-100 bg-gradient-to-l from-sky-50 via-white to-white p-5 shadow-sm sm:p-7">
            <div className="flex flex-col-reverse items-center gap-5 sm:flex-row sm:justify-between">
              <div className="w-full">
                <p className="text-xs font-extrabold tracking-wide text-sky-700">استعادة الوصول</p>
                <h2 id="profile-recovery-title" className="mt-2 text-xl font-black text-brand-deep sm:text-2xl">
                  {auth.profileMissing ? 'لم يرتبط ملف مريض بهذا الحساب بعد' : 'تعذّر التحقق من الحساب'}
                </h2>
                <p className="mt-2 max-w-2xl text-sm leading-7 text-slate-600">
                  {auth.profileMissing
                    ? 'لا يوجد ملف مريض مرتبط بهوية الدخول الحالية. إنشاء حساب جديد لن يصلح هذا الربط؛ أعد التحقق، أو سجّل الخروج ثم ادخل بالحساب الذي استُخدم لإنشاء الملف. لم تُعرض بيانات طبية.'
                    : 'يمكنك إعادة التحقق من الجلسة أو فتح صفحة الحساب لاختيار تسجيل الدخول. لم تُعرض أي بيانات طبية.'}
                </p>
                <div className="mt-5 flex flex-wrap gap-3">
                  <button type="button" onClick={auth.retry} className="focus-ring inline-flex min-h-12 items-center justify-center rounded-full bg-brand-dark px-5 py-3 text-sm font-bold text-white hover:bg-brand-deep">إعادة التحقق</button>
                  <button type="button" onClick={handleRecoverySignOut} disabled={signingOut} className="focus-ring inline-flex min-h-12 items-center justify-center rounded-full border border-sky-200 bg-white px-5 py-3 text-sm font-bold text-brand-deep hover:bg-sky-50 disabled:cursor-wait disabled:opacity-60">
                    {signingOut ? 'جارٍ تسجيل الخروج…' : 'تسجيل الخروج لتبديل الحساب'}
                  </button>
                </div>
                {signOutError && <p role="alert" className="mt-3 text-sm font-semibold text-rose-700">{signOutError}</p>}
              </div>
              <Image src="/role-art/patient.webp" alt="" width={180} height={144} className="h-28 w-36 shrink-0 object-contain sm:h-36 sm:w-44" />
            </div>
          </div>
        </section>
      )}
      {auth.profile && (
        <>
          <section aria-label="ملخص ملف المريض" className="mb-7 rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xs font-bold text-sky-700">ملفك الشخصي · حساب مريض موثّق</p>
                <h2 className="mt-1 text-xl font-black text-brand-deep">مرحباً، {auth.profile.full_name}</h2>
                <p className="mt-1 text-sm text-slate-600">بيانات هذا الملف خاصة بحسابك، وتبقى مشاركتها خاضعة لموافقتك.</p>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                <Link href="#glucose-measurement" className="focus-ring inline-flex min-h-11 items-center justify-center rounded-full bg-brand-dark px-4 py-3 text-sm font-bold text-white hover:bg-brand-deep">تسجيل السكر</Link>
                <Link href="#blood-pressure-measurement" className="focus-ring inline-flex min-h-11 items-center justify-center rounded-full border border-sky-200 bg-white px-4 py-3 text-sm font-bold text-brand-deep hover:bg-sky-50">تسجيل الضغط</Link>
              </div>
            </div>
            <nav aria-label="أقسام الملف الطبي" className="mt-4 flex flex-wrap gap-2 border-t border-sky-50 pt-4 text-sm font-bold">
              <Link href="#measurements" className="focus-ring rounded-full bg-sky-50 px-4 py-2 text-brand-deep hover:bg-sky-100">القياسات</Link>
              <Link href="#medications" className="focus-ring rounded-full bg-sky-50 px-4 py-2 text-brand-deep hover:bg-sky-100">الأدوية</Link>
              <Link href="#documents" className="focus-ring rounded-full bg-sky-50 px-4 py-2 text-brand-deep hover:bg-sky-100">المستندات</Link>
              <Link href="#lab-results" className="focus-ring rounded-full bg-sky-50 px-4 py-2 text-brand-deep hover:bg-sky-100">نتائج الفحوصات</Link>
              <Link href="#messages" className="focus-ring rounded-full bg-sky-50 px-4 py-2 text-brand-deep hover:bg-sky-100">الرسائل</Link>
            </nav>
          </section>
          {(error || notice) && <div className="mb-5">{error ? <Notice>{error}</Notice> : <Notice kind="success">{notice}</Notice>}</div>}
          {loading ? <Notice kind="info">جارٍ تحميل الملف الطبي بأمان…</Notice> : (
            <div className="space-y-7">
              {auth.user && <MedicationWorkspace patientId={auth.profile.user_id} user={auth.user} />}
              <section className="grid gap-7 lg:grid-cols-[1.15fr_0.85fr]">
                <div id="lab-results" className="scroll-mt-5 overflow-hidden rounded-[24px] border border-sky-100 bg-white shadow-sm">
                  <div className="flex items-end justify-between gap-4 border-b border-sky-100 px-5 py-5 sm:px-7">
                    <div><p className="text-xs font-bold text-sky-700">سجل زمني</p><h2 className="mt-1 text-xl font-black text-brand-deep">نتائج الفحوصات</h2></div>
                    <div className="flex items-center gap-3">
                      <span className="text-sm text-slate-500">{results.length} نتيجة</span>
                      <button onClick={() => void loadData()} disabled={loading} className="focus-ring rounded-lg px-2 py-1 text-xs font-bold text-brand-dark hover:bg-sky-50 disabled:opacity-50">تحديث الملف</button>
                    </div>
                  </div>
                  {liveStatus && <p className="border-b border-amber-100 bg-amber-50 px-5 py-2 text-xs text-amber-900 sm:px-7">{liveStatus}</p>}
                  {results.length === 0 ? (
                    <div className="px-6 py-12 text-center">
                      <span aria-hidden="true" className="text-3xl text-sky-500">＋</span>
                      <h3 className="mt-3 font-black text-brand-deep">لا توجد نتائج بعد</h3>
                      <p className="mt-1 text-sm leading-6 text-slate-500">بعد ربط مختبر بموافقتك، يمكنه إرسال نتيجة إلى هذا الملف.</p>
                    </div>
                  ) : (
                    <div className="divide-y divide-sky-50">
                      {results.map((result) => (
                        <article key={result.id} className="relative px-5 py-5 sm:px-7">
                          <div className="absolute bottom-0 right-0 top-0 w-1 bg-sky-200" aria-hidden="true" />
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="text-lg font-black text-brand-deep">{result.test_type}</h3>
                                <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${result.visibility === 'visible' ? 'bg-emerald-50 text-emerald-800' : result.visibility === 'hidden' ? 'bg-amber-50 text-amber-800' : 'bg-slate-100 text-slate-600'}`}>
                                  {result.visibility === 'visible' ? 'مرئية' : result.visibility === 'hidden' ? 'مخفية' : 'مرفوضة'}
                                </span>
                              </div>
                              <p className="mt-1 text-sm text-slate-500">تاريخ الفحص: {formatDate(result.tested_at)}</p>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {result.file_path && <button type="button" disabled={busy === `download-${result.id}`} onClick={() => void downloadReport(result.id)} className="focus-ring rounded-xl border border-sky-200 px-3 py-2 text-xs font-bold text-brand-dark hover:bg-sky-50 disabled:opacity-50">{busy === `download-${result.id}` ? 'جارٍ التنزيل…' : 'تنزيل التقرير'}</button>}
                              {result.visibility === 'visible' && <>
                                <button type="button" disabled={busy === `result-${result.id}`} onClick={() => void changeVisibility(result, 'hidden')} className="focus-ring rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50">إخفاء</button>
                                <button type="button" disabled={busy === `result-${result.id}`} onClick={() => void changeVisibility(result, 'declined')} className="focus-ring rounded-xl border border-red-200 px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-50 disabled:opacity-50">رفض</button>
                              </>}
                            </div>
                          </div>
                          {Object.keys(result.structured_values ?? {}).length > 0 ? (
                            <dl className="mt-4 grid gap-2 sm:grid-cols-2">
                              {Object.entries(result.structured_values).map(([key, value]) => (
                                <div key={key} className="flex min-w-0 justify-between gap-3 rounded-xl bg-sky-50/70 px-3 py-2 text-sm">
                                  <dt className="truncate font-bold text-slate-600">{key}</dt><dd className="break-all text-left text-slate-800">{typeof value === 'object' ? JSON.stringify(value) : String(value)}</dd>
                                </div>
                              ))}
                            </dl>
                          ) : <p className="mt-3 text-sm text-slate-500">لا توجد قيم مفصلة لهذه النتيجة.</p>}
                        </article>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-6">
                  <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-6">
                    <p className="text-xs font-bold text-sky-700">إذن مباشر</p>
                    <h2 className="mt-1 text-xl font-black text-brand-deep">ربط مختبر</h2>
                    <p className="mt-2 text-sm leading-6 text-slate-600">أدخل رمز مختبر موثّق لمنحه إذناً بإرسال النتائج. يمكنك إلغاء الإذن لاحقاً.</p>
                    <form onSubmit={connectLab} className="mt-4 space-y-3">
                      <label className="block">
                        <span className="mb-1.5 block text-sm font-bold text-slate-700">رمز المختبر</span>
                        <input value={labCode} onChange={(event) => setLabCode(event.target.value)} dir="ltr" maxLength={40} required autoComplete="off" placeholder="DZL-XXXXXXXXXXXX" className="focus-ring w-full rounded-[13px] border border-slate-200 bg-white px-4 py-3 text-left font-mono text-slate-800 placeholder:text-slate-400" />
                      </label>
                      <button disabled={busy === 'connect'} className="focus-ring w-full rounded-full bg-brand-dark px-5 py-3 font-bold text-white transition hover:bg-brand-deep disabled:cursor-not-allowed disabled:opacity-50">{busy === 'connect' ? 'جارٍ ربط المختبر…' : 'منح الإذن وربط المختبر'}</button>
                    </form>
                    <div className="mt-5 border-t border-sky-100 pt-4">
                      <h3 className="text-sm font-extrabold text-brand-deep">المختبرات المرتبطة</h3>
                      {links.length === 0 ? <p className="mt-2 text-sm text-slate-500">لم تربط أي مختبر بعد.</p> : (
                        <ul className="mt-2 space-y-2">
                          {links.map((link) => (
                            <li key={link.id} className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-3 py-3">
                              <div><b className="block text-sm text-slate-700">مختبر موثّق</b><span className="text-xs text-slate-500">{link.consent_status === 'active' ? 'الإذن نشط' : 'الإذن ملغى'} · {formatDate(link.consented_at)}</span></div>
                              {link.consent_status === 'active' && <button disabled={busy === `lab-${link.id}`} onClick={() => void revokeLab(link.lab_id)} className="focus-ring rounded-lg px-2 py-1 text-xs font-bold text-red-700 hover:bg-red-50 disabled:opacity-50">إلغاء الإذن</button>}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </section>
                </div>
              </section>

              <PatientRadiologyResults />

              <section className="grid gap-7 lg:grid-cols-[1.15fr_0.85fr]">
                <div className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7">
                  <p className="text-xs font-bold text-sky-700">مشاركة محدودة</p>
                  <h2 className="mt-1 text-xl font-black text-brand-deep">إنشاء رمز للطبيب</h2>
                  <p className="mt-2 text-sm leading-6 text-slate-600">اختر النتائج التي تريد مشاركتها ووقت انتهاء الإذن. لا يمكن تمديد الرمز لأكثر من سبعة أيام.</p>
                  {visibleResults.length === 0 ? (
                    <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">لا توجد نتائج مرئية صالحة للمشاركة.</p>
                  ) : (
                    <form onSubmit={createShare} className="mt-4 space-y-4">
                      <fieldset className="space-y-2">
                        <legend className="mb-2 text-sm font-bold text-slate-700">النتائج المشمولة</legend>
                        {visibleResults.map((result) => (
                          <label key={result.id} className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-100 p-3 hover:bg-sky-50/60">
                            <input type="checkbox" checked={selected.includes(result.id)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, result.id] : current.filter((id) => id !== result.id))} className="mt-1 h-4 w-4 accent-sky-600" />
                            <span><b className="block text-sm text-brand-deep">{result.test_type}</b><small className="text-slate-500">{formatDate(result.tested_at)}</small></span>
                          </label>
                        ))}
                      </fieldset>
                      <label className="block max-w-sm">
                        <span className="mb-2 block text-sm font-bold text-slate-700">ينتهي الإذن في</span>
                        <input type="datetime-local" value={expiresAt} min={localDateTime(new Date(Date.now() + 60_000))} max={localDateTime(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000))} onChange={(event) => setExpiresAt(event.target.value)} required className="focus-ring w-full rounded-[13px] border border-slate-200 bg-white px-3 py-3 text-slate-800" />
                      </label>
                      <button disabled={busy === 'share'} className="focus-ring rounded-full bg-brand-dark px-6 py-3 font-bold text-white transition hover:bg-brand-deep disabled:cursor-not-allowed disabled:opacity-50">{busy === 'share' ? 'جارٍ إنشاء الرمز…' : 'إنشاء رمز مشاركة آمن'}</button>
                    </form>
                  )}
                  {oneTimeCode && (
                    <div className="mt-5 rounded-2xl border border-amber-300 bg-amber-50 p-4" role="status">
                      <p className="font-black text-amber-950">رمزك السري — يظهر مرة واحدة فقط</p>
                      <p className="mt-1 text-sm leading-6 text-amber-900">أرسله للطبيب المقصود عبر قناة آمنة. لا تشاركه إلا مع من تثق به.</p>
                      <div className="mt-3 flex flex-wrap items-center gap-3">
                        <code dir="ltr" className="rounded-lg border border-amber-200 bg-white px-3 py-2 font-mono text-lg font-black tracking-widest text-brand-deep">{oneTimeCode}</code>
                        <button onClick={() => { void navigator.clipboard.writeText(oneTimeCode); }} className="focus-ring rounded-xl border border-amber-300 px-3 py-2 text-sm font-bold text-amber-950 hover:bg-white">نسخ الرمز</button>
                        <button onClick={() => setOneTimeCode('')} className="focus-ring rounded-xl px-3 py-2 text-sm font-bold text-amber-900 hover:bg-amber-100">إخفاء الآن</button>
                      </div>
                    </div>
                  )}
                </div>
                <div className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7">
                  <p className="text-xs font-bold text-sky-700">سجل الأذونات</p>
                  <h2 className="mt-1 text-xl font-black text-brand-deep">رموز المشاركة</h2>
                  {shares.length === 0 ? <p className="mt-3 text-sm leading-6 text-slate-500">لا توجد رموز مشاركة سابقة.</p> : (
                    <ul className="mt-4 space-y-3">
                      {shares.map((share) => {
                        const expired = new Date(share.expires_at) <= new Date();
                        const inactive = Boolean(share.revoked_at) || expired;
                        return <li key={share.id} className="rounded-xl border border-slate-100 p-3">
                          <div className="flex items-start justify-between gap-2">
                            <div><b className={`text-sm ${inactive ? 'text-slate-500' : 'text-emerald-800'}`}>{share.revoked_at ? 'ملغى' : expired ? 'منتهي' : 'نشط'}</b><p className="mt-1 text-xs text-slate-500">{share.scope.length} نتيجة · ينتهي {formatDate(share.expires_at)}</p></div>
                            {!inactive && <button disabled={busy === `share-${share.id}`} onClick={() => void revokeShare(share.id)} className="focus-ring rounded-lg px-2 py-1 text-xs font-bold text-red-700 hover:bg-red-50 disabled:opacity-50">إلغاء</button>}
                          </div>
                        </li>;
                      })}
                    </ul>
                  )}
                  <div className="mt-6 border-t border-sky-100 pt-4">
                    <h3 className="text-sm font-extrabold text-brand-deep">آخر عمليات الاطلاع</h3>
                    {accessLog.length === 0 ? <p className="mt-2 text-sm text-slate-500">لا توجد عمليات مسجلة بعد.</p> : (
                      <ul className="mt-2 space-y-2">
                        {accessLog.map((entry, index) => {
                          const actor = {
                            patient: 'المريض',
                            doctor: 'طبيب',
                            lab: 'مختبر',
                            pharmacy: 'صيدلية',
                            admin: 'مشرف',
                          }[entry.viewer_role];
                          const viewedResult = results.find((result) => result.id === entry.result_id)?.test_type ?? 'نتيجة طبية';
                          return <li key={`${entry.result_id}-${entry.viewed_at}-${index}`} className="flex flex-wrap justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs">
                            <span className="text-slate-600">{actor} · {viewedResult} · معرّف …{entry.viewer_id.slice(-6)}</span>
                            <time className="text-slate-500">{formatDate(entry.viewed_at)}</time>
                          </li>;
                        })}
                      </ul>
                    )}
                    <p className="mt-2 text-[11px] leading-5 text-slate-400">سجلّ الاطلاع يقتصر على المعلومات التي يسمح بها النظام؛ لا نعرض معرّفات حسابات الزائرين هنا.</p>
                  </div>
                </div>
              </section>
            </div>
          )}
        </>
      )}
      <p className="mt-8 text-center text-xs leading-6 text-slate-500">
        <Link href="/privacy" className="underline hover:text-brand-dark">معلومات الخصوصية</Link>
        {' '}· رمز مشاركة النتائج يمنح الطبيب المحدد وصولاً مؤقتاً إلى النتائج التي اخترتها؛ أرسله للطبيب المقصود فقط.
      </p>
    </PageFrame>
  );
}
