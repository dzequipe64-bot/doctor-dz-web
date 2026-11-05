'use client';

import { useState } from 'react';
import { Field, Notice, PageFrame, SignInPrompt, useVerifiedProfile } from '@/app/phase2-ui';
import { invokeFirebaseFunction, requireSupabaseClient } from '@/lib/supabase';
import { downloadLabResult } from '@/lib/phase2-download';

type SharedResult = {
  result_id: string;
  test_type: string;
  tested_at: string;
  structured_values: Record<string, unknown>;
  lab_name: string;
  has_file: boolean;
};

function formatDate(value: string) {
  return new Intl.DateTimeFormat('ar-DZ', { dateStyle: 'long' }).format(new Date(`${value}T12:00:00`));
}

function todayLocal() {
  const date = new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

async function hashShareCode(value: string) {
  const normalized = value.replace(/[\s-]/g, '').toUpperCase();
  if (!/^[A-F0-9]{32}$/.test(normalized)) {
    throw new Error('تحقق من الرمز؛ يجب إدخال الرمز الكامل كما استلمته من المريض.');
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export default function DoctorSharePage() {
  const auth = useVerifiedProfile('doctor');
  const [code, setCode] = useState('');
  const [activeShareCode, setActiveShareCode] = useState('');
  const [results, setResults] = useState<SharedResult[] | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState('');
  const [prescriptionCode, setPrescriptionCode] = useState('');
  const [prescription, setPrescription] = useState({ name: '', dosage: '', instructions: '', frequency: '1', start: todayLocal(), end: '' });
  const [prescriptionBusy, setPrescriptionBusy] = useState(false);
  const [prescriptionNotice, setPrescriptionNotice] = useState('');

  async function submitPrescription(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setPrescriptionNotice('');
    setPrescriptionBusy(true);
    try {
      const normalized = prescriptionCode.replace(/[\s-]/g, '').toUpperCase();
      if (!/^[A-F0-9]{48}$/.test(normalized)) {
        throw new Error('أدخل رمز الإذن الكامل الذي أصدره المريض لهذا الحساب.');
      }
      if (prescription.end && prescription.end < prescription.start) {
        throw new Error('تاريخ انتهاء الوصفة يجب أن يوافق تاريخ البدء أو يأتي بعده.');
      }
      if (!auth.user) throw new Error('انتهت جلسة تسجيل الدخول. سجّل الدخول مجدداً.');
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized));
      const authorizationHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
      const { data, error: functionError } = await invokeFirebaseFunction(auth.user, 'doctor-prescription', {
        body: { args: {
          p_authorization_hash: authorizationHash,
          p_name: prescription.name.trim(),
          p_dosage: prescription.dosage.trim(),
          p_instructions: prescription.instructions.trim(),
          p_frequency_per_day: Number(prescription.frequency),
          p_start_date: prescription.start,
          p_end_date: prescription.end || null,
        } },
      });
      if (functionError) {
        if (functionError.context instanceof Response) {
          const payload = await functionError.context.json().catch(() => ({})) as { error?: string };
          throw new Error(payload.error ?? functionError.message);
        }
        throw new Error(functionError.message);
      }
      if (data?.error) throw new Error(String(data.error));
      setPrescriptionCode('');
      setPrescription({ name: '', dosage: '', instructions: '', frequency: '1', start: todayLocal(), end: '' });
      setPrescriptionNotice('وصلت الوصفة إلى قسم الأدوية في ملف المريض. استُهلك الإذن لمرة واحدة.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر حفظ الوصفة.');
    } finally {
      setPrescriptionBusy(false);
    }
  }

  async function resolveShare(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setResults(null);
    setActiveShareCode('');
    setError('');
    setLoading(true);
    try {
      const submittedCode = code.trim();
      const codeHash = await hashShareCode(submittedCode);
      if (!auth.user) throw new Error('انتهت جلسة تسجيل الدخول. سجّل الدخول ثم حاول مجدداً.');
      await auth.user.getIdToken();
      const { data, error: rpcError } = await requireSupabaseClient().rpc('resolve_patient_share_code', {
        p_code_hash: codeHash,
      });
      if (rpcError) throw new Error(`تعذر فتح المشاركة: ${rpcError.message}`);
      const safeRows = (data ?? []) as SharedResult[];
      if (safeRows.length === 0) {
        setError('لم تُرجع الخدمة أي نتيجة لهذا الرمز. ربما لا يتضمن الرمز نتائج مرئية أو لم يعد صالحاً.');
      } else {
        setResults(safeRows);
        setActiveShareCode(submittedCode);
      }
      setCode('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر التحقق من رمز المشاركة.');
    } finally {
      setLoading(false);
    }
  }

  async function downloadSharedResult(resultId: string) {
    if (!auth.user || !activeShareCode) return;
    setDownloading(resultId);
    setError('');
    try {
      await downloadLabResult(auth.user, resultId, activeShareCode);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تنزيل التقرير.');
    } finally {
      setDownloading('');
    }
  }

  return (
    <PageFrame active="doctor">
      <div className="mb-8 border-b border-sky-100 pb-7">
        <p className="text-sm font-extrabold tracking-wide text-sky-700">مساحة الطبيب · اطّلاع بموافقة المريض</p>
        <h1 className="mt-2 text-3xl font-black text-brand-deep sm:text-4xl">عرض نتائج مشاركة</h1>
        <p className="mt-2 max-w-2xl leading-7 text-slate-600">استخدم رمزاً صالحاً استلمه المريض مباشرة. يعرض النظام النتائج التي أعادتها خدمة التحقق فقط.</p>
      </div>

      {auth.loading && <Notice kind="info">جارٍ التحقق من الحساب المهني…</Notice>}
      {!auth.loading && !auth.user && auth.error && <Notice>{auth.error}</Notice>}
      {!auth.loading && !auth.user && !auth.error && <SignInPrompt message="سجّل الدخول بحساب طبيب موثّق لفتح رمز مشاركة المريض." />}
      {!auth.loading && auth.user && auth.error && <Notice>{auth.error}</Notice>}
      {auth.profile && (
        <>
          <section className="mx-auto max-w-2xl rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-[15px] bg-sky-50 text-lg font-black text-brand-deep" aria-hidden="true">01</span>
              <div><p className="text-xs font-bold text-sky-700">رمز محدود الصلاحية</p><h2 className="text-lg font-black text-brand-deep">أدخل رمز المريض</h2></div>
            </div>
            <form onSubmit={resolveShare} className="mt-5 space-y-4">
              <label className="block">
                <span className="mb-2 block text-sm font-extrabold text-slate-700">رمز المشاركة</span>
                <input value={code} onChange={(event) => setCode(event.target.value)} dir="ltr" autoComplete="off" spellCheck={false} required maxLength={48} placeholder="ABCD-EF01-…" className="focus-ring w-full rounded-[14px] border border-slate-200 bg-slate-50 px-4 py-3 text-left font-mono tracking-widest text-slate-900 placeholder:text-slate-400" />
              </label>
              <p className="text-xs leading-5 text-slate-500">الرمز حساس ولا يُحفظ في المتصفح. لن تظهر بيانات المريض أو نتائج أخرى خارج نطاق الإذن.</p>
              <button disabled={loading || !code.trim()} className="focus-ring w-full rounded-full bg-brand-dark px-5 py-3.5 font-black text-white transition hover:bg-brand-deep disabled:cursor-not-allowed disabled:opacity-50">{loading ? 'جارٍ التحقق من الإذن…' : 'تحقق واعرض النتائج المصرح بها'}</button>
            </form>
          </section>
          <section className="mx-auto mt-6 max-w-2xl rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7">
            <p className="text-xs font-black text-sky-700">إرسال إلى ملف المريض</p>
            <h2 className="mt-1 text-xl font-black text-brand-deep">إضافة وصفة بإذن مريض مؤقت</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">أدخل الرمز الذي أصدره المريض لمرة واحدة، والمربوط بحساب الطبيب الحالي. لا يمكن إنشاء إذن أو انتحال موافقة المريض من هذه الصفحة. بعد الحفظ تظهر الوصفة في قسم الأدوية بملف المريض مع اسم الطبيب والمصدر.</p>
            <form onSubmit={submitPrescription} className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="block sm:col-span-2"><span className="mb-2 block text-sm font-extrabold text-slate-700">رمز إذن المريض</span><input value={prescriptionCode} onChange={(event) => setPrescriptionCode(event.target.value)} dir="ltr" autoComplete="off" spellCheck={false} required maxLength={70} placeholder="يصدره المريض ويشاركه مع الطبيب المحدد" className="focus-ring min-h-12 w-full rounded-[14px] border border-slate-200 bg-slate-50 px-4 text-left font-mono text-sm" /></label>
              <Field label="اسم الدواء" required maxLength={120} value={prescription.name} onChange={(event) => setPrescription({ ...prescription, name: event.target.value })} />
              <Field label="الجرعة/التركيز" required maxLength={120} value={prescription.dosage} onChange={(event) => setPrescription({ ...prescription, dosage: event.target.value })} />
              <label className="block"><span className="mb-2 block text-sm font-extrabold text-slate-700">مرات الاستخدام في اليوم</span><select value={prescription.frequency} onChange={(event) => setPrescription({ ...prescription, frequency: event.target.value })} className="focus-ring min-h-12 w-full rounded-[14px] border border-slate-200 bg-white px-4">{Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}</select></label>
              <Field label="تاريخ البدء" type="date" required value={prescription.start} onChange={(event) => setPrescription({ ...prescription, start: event.target.value })} />
              <Field label="تاريخ الانتهاء (اختياري)" type="date" value={prescription.end} onChange={(event) => setPrescription({ ...prescription, end: event.target.value })} />
              <label className="block sm:col-span-2"><span className="mb-2 block text-sm font-extrabold text-slate-700">تعليمات الوصفة</span><textarea value={prescription.instructions} onChange={(event) => setPrescription({ ...prescription, instructions: event.target.value })} maxLength={1000} rows={3} className="focus-ring w-full rounded-[14px] border border-slate-200 bg-white px-4 py-3" /></label>
              <button disabled={prescriptionBusy} className="focus-ring rounded-xl bg-brand-dark px-5 py-3 font-black text-white hover:bg-brand-deep disabled:opacity-50 sm:col-span-2">{prescriptionBusy ? 'جارٍ التحقق والحفظ…' : 'إرسال الوصفة إلى ملف المريض'}</button>
            </form>
            {prescriptionNotice && <div className="mt-4"><Notice kind="success">{prescriptionNotice}</Notice></div>}
            <p className="mt-3 text-xs leading-5 text-slate-500">الرمز لا يكشف معلومات المريض قبل إرساله ولا يتيح للطبيب القراءة العامة للملف. تعليمات الوصفة لا يمكن للمريض تعديلها، ويمكنه فقط تسجيل التناول أو إيقاف حالتها.</p>
          </section>
          {error && <div className="mx-auto mt-5 max-w-2xl"><Notice>{error}<span className="mt-1 block text-xs">لم يتم عرض أي معلومات طبية.</span></Notice></div>}
          {results && (
            <section className="mx-auto mt-8 max-w-4xl">
              <div className="mb-4 flex items-end justify-between gap-3">
                <div><p className="text-xs font-bold text-sky-700">النطاق المصرّح به فقط</p><h2 className="mt-1 text-2xl font-black text-brand-deep">النتائج المشتركة</h2></div>
                <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800">{results.length} نتيجة</span>
              </div>
              <div className="space-y-4">
                {results.map((result) => (
                  <article key={result.result_id} className="overflow-hidden rounded-[22px] border border-sky-100 bg-white shadow-sm">
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-sky-100 px-5 py-4 sm:px-7">
                      <div><h3 className="text-xl font-black text-brand-deep">{result.test_type}</h3><p className="mt-1 text-sm text-slate-500">تاريخ الفحص: {formatDate(result.tested_at)}</p></div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-800">المختبر: {result.lab_name}</span>
                          {result.has_file && <button type="button" disabled={downloading === result.result_id} onClick={() => void downloadSharedResult(result.result_id)} className="focus-ring rounded-xl border border-sky-200 px-3 py-2 text-xs font-bold text-brand-dark hover:bg-sky-50 disabled:opacity-50">{downloading === result.result_id ? 'جارٍ التنزيل…' : 'تنزيل التقرير'}</button>}
                        </div>
                      </div>
                    <div className="p-5 sm:p-7">
                      {Object.keys(result.structured_values ?? {}).length === 0 ? <p className="text-sm text-slate-500">لا تتضمن المشاركة قيماً مفصلة.</p> : (
                        <dl className="grid gap-3 sm:grid-cols-2">
                          {Object.entries(result.structured_values).map(([key, value]) => (
                            <div key={key} className="rounded-xl bg-sky-50/70 px-4 py-3">
                              <dt className="text-xs font-bold text-slate-500">{key}</dt>
                              <dd className="mt-1 break-all text-base font-bold text-brand-deep">{typeof value === 'object' ? JSON.stringify(value) : String(value)}</dd>
                            </div>
                          ))}
                        </dl>
                      )}
                    </div>
                  </article>
                ))}
              </div>
              <p className="mt-5 rounded-xl border border-slate-200 bg-white/70 px-4 py-3 text-xs leading-6 text-slate-500">سُجل الاطلاع وفق سجل النظام. النتائج المعروضة هي فقط التي أعادتها خدمة رمز المشاركة.</p>
            </section>
          )}
        </>
      )}
    </PageFrame>
  );
}
