'use client';

import { useEffect, useRef, useState } from 'react';
import { Notice, PageFrame, SignInPrompt, useVerifiedProfile } from '@/app/phase2-ui';
import { requireSupabaseClient } from '@/lib/supabase';
import { ClinicExamOrders } from '@/app/components/clinic-exam-orders';

type Patient = { patient_id: string; full_name: string; patient_code: string };
type ValueRow = { id: number; name: string; value: string; unit: string };
type DoctorLabRequest = { id: string; patient_id: string; patient_name: string; patient_code: string; doctor_name: string; tests: string[]; status: string; due_date: string | null; created_at: string };

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : 'تعذر إتمام العملية.';
}
function hasControlCharacters(value: string) {
  return Array.from(value).some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127;
  });
}

function todayLocalDate() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

function valuesFromRows(rows: ValueRow[], requireAtLeastOne: boolean) {
  const populated = rows.filter((row) => row.name.trim() || row.value.trim() || row.unit.trim());
  if (populated.some((row) => !row.name.trim() || !row.value.trim())) {
    throw new Error('أكمل اسم الفحص وقيمته لكل سطر بدأت بإدخاله، أو احذف السطر الفارغ.');
  }
  if (requireAtLeastOne && populated.length === 0) {
    throw new Error('أضف قيمة فحص واحدة على الأقل قبل الإرسال.');
  }

  const seen = new Set<string>();
  return Object.fromEntries(populated.map((row) => {
    const name = row.name.trim();
    if (!name || name.length > 40 || name.trim() !== name || hasControlCharacters(name)) {
      throw new Error('أدخل اسم فحص واضحاً لا يتجاوز 40 حرفاً.');
    }
    const normalized = name.toLocaleLowerCase();
    if (seen.has(normalized)) throw new Error(`اسم الفحص «${name}» مكرر. استخدم اسماً مختلفاً لكل قيمة.`);
    seen.add(normalized);
    const value = row.value.trim();
    const unit = row.unit.trim();
    const fullValue = unit ? `${value} ${unit}` : value;
    if (fullValue.length > 80 || unit.length > 30) throw new Error('يجب ألا تتجاوز القيمة المرسلة 80 حرفاً والوحدة 30 حرفاً.');
    return [name, fullValue];
  }));
}

function valuesFromJson(input: string): Record<string, string | number> {
  const parsed: unknown = JSON.parse(input);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('يجب أن تكون القيم كائناً منظماً، وليس قائمة أو قيمة منفردة.');
  }
  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length === 0 || entries.length > 40) throw new Error('أدخل من قيمة واحدة إلى 40 قيمة فحص.');
  if (entries.some(([name, value]) => !name || name.trim() !== name || name.length > 40 || hasControlCharacters(name) ||
    (typeof value !== 'number' && typeof value !== 'string') ||
    (typeof value === 'number' && !Number.isFinite(value)) ||
    (typeof value === 'string' && value.length > 80))) {
    throw new Error('تحقق من أسماء الفحوص (40 حرفاً كحد أقصى) والقيم النصية أو الرقمية (80 حرفاً كحد أقصى).');
  }
  return parsed as Record<string, string | number>;
}
export default function LabIntakePage() {
  const auth = useVerifiedProfile('lab');
  const [identifier, setIdentifier] = useState('');
  const [patient, setPatient] = useState<Patient | null>(null);
  const [testType, setTestType] = useState('');
  const [testedAt, setTestedAt] = useState(todayLocalDate);
  const [valueRows, setValueRows] = useState<ValueRow[]>([{ id: 1, name: '', value: '', unit: '' }]);
  const [advancedValues, setAdvancedValues] = useState(false);
  const [valuesJson, setValuesJson] = useState('{}');
  const [file, setFile] = useState<File | null>(null);
  const [searching, setSearching] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [info, setInfo] = useState('');
  const nextRowIdRef = useRef(2);
  const [doctorRequests, setDoctorRequests] = useState<DoctorLabRequest[]>([]);
  const [selectedDoctorRequest, setSelectedDoctorRequest] = useState('');

  useEffect(() => {
    if (!auth.profile || !auth.user) return;
    void (async () => {
      const { data, error: rpcError } = await requireSupabaseClient().rpc('get_lab_workspace_requests');
      if (!rpcError) setDoctorRequests(Array.isArray(data) ? data as DoctorLabRequest[] : []);
    })();
  }, [auth.profile, auth.user]);

  function toggleAdvancedValues() {
    setError('');
    if (!advancedValues) {
      try {
        setValuesJson(JSON.stringify(valuesFromRows(valueRows, false), null, 2));
        setAdvancedValues(true);
      } catch (caught) {
        setError(messageOf(caught));
      }
      return;
    }

    try {
      const parsed: unknown = JSON.parse(valuesJson);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('يجب أن تكون القيم كائناً منظماً، وليس قائمة أو قيمة منفردة.');
      }
      const rows = Object.entries(parsed as Record<string, unknown>).map(([name, value]) => ({
        id: nextRowIdRef.current++,
        name,
        value: value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value),
        unit: '',
      }));
      setValueRows(rows.length ? rows : [{ id: nextRowIdRef.current++, name: '', value: '', unit: '' }]);
      setAdvancedValues(false);
    } catch (caught) {
      setError(caught instanceof SyntaxError
        ? 'تعذر الرجوع إلى الإدخال المبسّط: صيغة JSON غير صالحة.'
        : messageOf(caught));
    }
  }

  async function findPatient(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSuccess('');
    setInfo('');
    setPatient(null);
    setSearching(true);
    try {
      const { data, error: rpcError } = await requireSupabaseClient().rpc('find_linked_patient', {
        p_identifier: identifier.trim(),
      });
      if (rpcError) throw new Error(`تعذر البحث عن المريض: ${rpcError.message}`);
      const match = (data as Patient[] | null)?.[0];
      if (!match) {
        setInfo('لم يُعثر على مريض مرتبط بهذا المختبر مع موافقة نشطة. اطلب من المريض مراجعة رمز المختبر وإذن الربط.');
        return;
      }
      setPatient(match);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setSearching(false);
    }
  }

  async function uploadResult(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSuccess('');
    setInfo('');
    if (!patient) {
      setError('ابحث عن مريض مرتبط ومصرّح به قبل إرسال النتيجة.');
      return;
    }

    let values: Record<string, string | number>;
    try {
      if (advancedValues) {
        values = valuesFromJson(valuesJson);
      } else {
        values = valuesFromRows(valueRows, true);
      }
    } catch (caught) {
      setError(caught instanceof SyntaxError
        ? 'صيغة القيم غير صالحة. تحقق من الأقواس والفواصل وعلامات الاقتباس.'
        : caught instanceof Error ? caught.message : 'صيغة القيم غير صالحة.');
      return;
    }
    if (file && (file.type !== 'application/pdf' || !file.name.toLowerCase().endsWith('.pdf') || file.size > 15 * 1024 * 1024)) {
      setError('يُقبل ملف PDF فقط وبحجم لا يتجاوز 15 ميغابايت.');
      return;
    }

    setUploading(true);
    try {
      if (!auth.user) throw new Error('انتهت جلسة تسجيل الدخول. سجّل الدخول ثم حاول مجدداً.');
      const token = await auth.user.getIdToken();
      const body = new FormData();
      body.append('patient_id', patient.patient_id);
      body.append('test_type', testType.trim());
      body.append('tested_at', testedAt);
      body.append('values_json', JSON.stringify(values));
      if (file) body.append('file', file, file.name);

      const { data, error: functionError } = await requireSupabaseClient().functions.invoke('upload-lab-result', {
        body,
        headers: { Authorization: `Bearer ${token}` },
      });
      if (functionError) {
        let detail = functionError.message;
        if (functionError.context instanceof Response) {
          try {
            const payload = await functionError.context.json() as { error?: string; message?: string };
            detail = payload.error ?? payload.message ?? detail;
          } catch {
            // The function may return a non-JSON error response.
          }
        }
        throw new Error(`لم يتم رفع النتيجة. ${detail}. تحقق من نشر خدمة upload-lab-result ثم أعد المحاولة.`);
      }
      if (data?.error) throw new Error(`رفضت خدمة رفع النتائج الطلب: ${String(data.error)}`);
      setSuccess('أكدت خدمة المختبر استلام النتيجة بنجاح.');
      if (selectedDoctorRequest) {
        await requireSupabaseClient().rpc('review_doctor_lab_request', {
          p_request_id: selectedDoctorRequest,
          p_status: 'received',
        });
      }
      setTestType('');
      setValueRows([{ id: nextRowIdRef.current++, name: '', value: '', unit: '' }]);
      setValuesJson('{}');
      setFile(null);
      const fileInput = document.getElementById('lab-result-file') as HTMLInputElement | null;
      if (fileInput) fileInput.value = '';
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setUploading(false);
    }
  }

  return (
    <PageFrame active="lab">
      <div className="dz-screen mb-8">
        <p className="text-sm font-extrabold tracking-wide text-sky-700">مساحة المختبر · وصول بعد الموافقة</p>
        <h1 className="mt-2 text-3xl font-black text-brand-deep sm:text-4xl">استقبال نتيجة تحليل</h1>
        <p className="mt-2 max-w-2xl leading-7 text-slate-600">ابحث برمز المريض أو رقم هاتفه، ثم أرسل نتيجة منظمة إلى ملفه بإذن نشط.</p>
      </div>

      {auth.loading && <Notice kind="info">جارٍ التحقق من الحساب المهني…</Notice>}
      {!auth.loading && !auth.user && auth.error && <Notice>{auth.error}</Notice>}
      {!auth.loading && !auth.user && !auth.error && <SignInPrompt message="يجب تسجيل الدخول بحساب مختبر معتمد للوصول إلى استقبال النتائج." />}
      {!auth.loading && auth.user && auth.error && <Notice>{auth.error}</Notice>}
      {auth.profile && (
        <>
        <section className="mb-6 rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7">
          <p className="text-xs font-bold text-sky-700">طلبات إلكترونية من أطباء موثّقين</p>
          <h2 className="mt-1 text-xl font-black text-brand-deep">طلبات التحاليل الواردة</h2>
          {doctorRequests.length === 0 ? <p className="mt-4 rounded-xl border border-dashed border-sky-200 bg-sky-50/40 p-5 text-sm text-slate-600">لا توجد طلبات حالياً لهذا المختبر.</p> : (
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {doctorRequests.map((request) => (
                <button key={request.id} type="button" onClick={() => {
                  setSelectedDoctorRequest(request.id);
                  setIdentifier(request.patient_code);
                  setTestType(request.tests[0] ?? '');
                  setPatient(null);
                }} className={`focus-ring rounded-2xl border p-4 text-right ${selectedDoctorRequest === request.id ? 'border-sky-400 bg-sky-50' : 'border-slate-200 bg-white hover:bg-sky-50/50'}`}>
                  <span className="block font-black text-brand-deep">{request.patient_name}</span>
                  <span dir="ltr" className="mt-1 block font-mono text-xs text-slate-500">{request.patient_code}</span>
                  <span className="mt-2 block text-sm text-slate-700">{request.tests.join(' · ')}</span>
                  <span className="mt-2 block text-xs text-slate-500">الطبيب: {request.doctor_name} · {request.status === 'requested' ? 'بانتظار التنفيذ' : request.status === 'received' ? 'تم استلام النتيجة' : request.status}</span>
                </button>
              ))}
            </div>
          )}
        </section>

        <ClinicExamOrders />

        <div className="grid gap-6 lg:grid-cols-[0.8fr_1.2fr]">
          <section className="h-fit rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7">
            <span className="inline-flex rounded-full bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-800">الخطوة 1</span>
            <h2 className="mt-3 text-xl font-black text-brand-deep">تحقق من المريض</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">لا يظهر إلا المريض الذي ربط مختبرك ووافق على الوصول.</p>
            <form onSubmit={findPatient} className="mt-5 space-y-4">
              <label className="block">
                <span className="mb-2 block text-sm font-extrabold text-slate-700">رمز المريض أو رقم الهاتف</span>
                <input value={identifier} onChange={(event) => { setIdentifier(event.target.value); setPatient(null); setInfo(''); }} required minLength={4} maxLength={160} autoComplete="off" className="focus-ring w-full rounded-[14px] border border-slate-200 bg-white px-4 py-3 text-slate-800 placeholder:text-slate-400" placeholder="DZ-… أو رقم الهاتف" />
              </label>
              <button disabled={searching} className="focus-ring w-full rounded-full bg-brand-dark px-5 py-3 font-bold text-white hover:bg-brand-deep disabled:cursor-not-allowed disabled:opacity-50">{searching ? 'جارٍ التحقق…' : 'البحث عن مريض مرتبط'}</button>
            </form>
            {patient && <div className="mt-5 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
              <span className="text-xs font-bold text-emerald-800">تم التحقق من الموافقة</span>
              <p className="mt-1 text-lg font-black text-emerald-950">{patient.full_name}</p>
              <p dir="ltr" className="text-sm font-mono text-emerald-800">{patient.patient_code}</p>
              <p className="mt-2 text-xs leading-5 text-emerald-800">أُعيد هذا الملف عبر خدمة البحث بعد التحقق من ربط المختبر النشط.</p>
            </div>}
          </section>

          <section className={`rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7 ${patient ? '' : 'opacity-70'}`}>
            <div className="flex items-center gap-3">
              <span className="inline-flex rounded-full bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-800">الخطوة 2</span>
              <h2 className="text-xl font-black text-brand-deep">بيانات النتيجة</h2>
            </div>
            <p className="mt-2 text-sm leading-6 text-slate-600">تُرفع البيانات إلى خدمة المختبر الخاصة؛ لا يتم إنشاء رابط عام للملف.</p>
            <form onSubmit={uploadResult} className="mt-5 space-y-4">
              <fieldset disabled={!patient || uploading} className="space-y-4 disabled:cursor-not-allowed">
                <label className="block">
                  <span className="mb-2 block text-sm font-extrabold text-slate-700">نوع الفحص</span>
                  <input value={testType} onChange={(event) => setTestType(event.target.value)} required maxLength={120} placeholder="مثال: تعداد دم كامل" className="focus-ring w-full rounded-[14px] border border-slate-200 bg-white px-4 py-3 text-slate-800 placeholder:text-slate-400" />
                </label>
                <label className="block">
                  <span className="mb-2 block text-sm font-extrabold text-slate-700">تاريخ إجراء الفحص</span>
                  <input type="date" value={testedAt} onChange={(event) => setTestedAt(event.target.value)} required max={todayLocalDate()} className="focus-ring w-full rounded-[14px] border border-slate-200 bg-white px-4 py-3 text-slate-800" />
                </label>
                <section aria-labelledby="values-heading" className="rounded-2xl border border-sky-100 bg-sky-50/40 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <span className="mb-1 block text-sm font-extrabold text-slate-700" id="values-heading">القيم والنتائج</span>
                      <p className="text-xs leading-5 text-slate-500">أدخل اسم الفحص والقيمة، وأضف الوحدة عند الحاجة.</p>
                    </div>
                    <button type="button" onClick={toggleAdvancedValues} className="focus-ring rounded-xl border border-sky-200 bg-white px-3 py-2 text-xs font-bold text-brand-dark hover:bg-sky-50">
                      {advancedValues ? 'العودة إلى الإدخال المبسّط' : 'تحرير JSON متقدم'}
                    </button>
                  </div>
                  {advancedValues ? (
                    <label className="mt-4 block">
                      <span className="mb-2 block text-sm font-bold text-slate-700">القيم المنظمة بصيغة JSON</span>
                      <textarea value={valuesJson} onChange={(event) => setValuesJson(event.target.value)} required rows={7} dir="ltr" spellCheck={false} className="focus-ring w-full rounded-[14px] border border-slate-200 bg-white px-4 py-3 text-left font-mono text-sm text-slate-800" aria-describedby="values-help" />
                      <span id="values-help" className="mt-1 block text-xs leading-5 text-slate-500">اكتب كائناً مثل {"{ \"الهيموغلوبين\": \"13.2 غ/دل\" }"}؛ يستخدم هذا الوضع للبيانات المتقدمة فقط.</span>
                    </label>
                  ) : (
                    <>
                      <div className="mt-4 space-y-3">
                        {valueRows.map((row, index) => (
                          <div key={row.id} className="grid gap-3 rounded-xl border border-sky-100 bg-white p-3 sm:grid-cols-[1fr_0.85fr_0.65fr_auto] sm:items-end">
                            <label className="block">
                              <span className="mb-1.5 block text-xs font-bold text-slate-600">اسم الفحص</span>
                              <input value={row.name} onChange={(event) => setValueRows((current) => current.map((item) => item.id === row.id ? { ...item, name: event.target.value } : item))} required maxLength={80} placeholder="مثال: الهيموغلوبين" className="focus-ring w-full rounded-[12px] border border-slate-200 px-3 py-2.5 text-sm text-slate-800 placeholder:text-slate-400" />
                            </label>
                            <label className="block">
                              <span className="mb-1.5 block text-xs font-bold text-slate-600">القيمة</span>
                              <input value={row.value} onChange={(event) => setValueRows((current) => current.map((item) => item.id === row.id ? { ...item, value: event.target.value } : item))} required maxLength={80} placeholder="مثال: 13.2" className="focus-ring w-full rounded-[12px] border border-slate-200 px-3 py-2.5 text-sm text-slate-800 placeholder:text-slate-400" />
                            </label>
                            <label className="block">
                              <span className="mb-1.5 block text-xs font-bold text-slate-600">الوحدة <span className="font-normal text-slate-400">(اختياري)</span></span>
                              <input value={row.unit} onChange={(event) => setValueRows((current) => current.map((item) => item.id === row.id ? { ...item, unit: event.target.value } : item))} maxLength={30} placeholder="غ/دل" className="focus-ring w-full rounded-[12px] border border-slate-200 px-3 py-2.5 text-sm text-slate-800 placeholder:text-slate-400" />
                            </label>
                            <button type="button" aria-label={`حذف السطر ${index + 1}`} onClick={() => setValueRows((current) => current.filter((item) => item.id !== row.id))} className="focus-ring min-h-10 rounded-xl px-3 text-sm font-bold text-red-700 hover:bg-red-50">حذف</button>
                          </div>
                        ))}
                        <button type="button" onClick={() => {
                          const id = nextRowIdRef.current++;
                          setValueRows((current) => [...current, { id, name: '', value: '', unit: '' }]);
                        }} className="focus-ring inline-flex min-h-10 items-center gap-2 rounded-xl px-3 text-sm font-bold text-brand-dark hover:bg-white">
                          <span aria-hidden="true" className="text-lg">＋</span> إضافة قيمة فحص
                        </button>
                      </div>
                      <p className="mt-2 text-xs leading-5 text-slate-500">ستُرسل القيم كبيانات منظمة بعد التحقق منها. لا تُحفظ في هذا المتصفح.</p>
                    </>
                  )}
                </section>
                <label className="block">
                  <span className="mb-2 block text-sm font-extrabold text-slate-700">تقرير PDF (اختياري)</span>
                  <input id="lab-result-file" type="file" accept="application/pdf,.pdf" onChange={(event) => setFile(event.target.files?.[0] ?? null)} className="focus-ring w-full rounded-[14px] border border-slate-200 bg-white px-3 py-3 text-sm text-slate-700 file:ml-3 file:rounded-lg file:border-0 file:bg-sky-50 file:px-3 file:py-2 file:font-bold file:text-brand-dark" />
                  <span className="mt-1 block text-xs text-slate-500">PDF فقط، بحد أقصى 15 ميغابايت.</span>
                </label>
                <button className="focus-ring w-full rounded-full bg-brand-dark px-5 py-3.5 font-black text-white transition hover:bg-brand-deep disabled:cursor-not-allowed disabled:opacity-50">{uploading ? 'جارٍ إرسال النتيجة…' : 'إرسال آمن إلى الملف الطبي'}</button>
              </fieldset>
            </form>
            {!patient && <p className="mt-3 text-xs text-slate-500">أكمل التحقق من المريض أولاً لتفعيل حقول الإرسال.</p>}
          </section>
        </div>
        </>
      )}
      {(error || success || info) && <div className="mt-5">{error ? <Notice>{error}</Notice> : success ? <Notice kind="success">{success}</Notice> : <Notice kind="info">{info}</Notice>}</div>}
      <div className="mt-7 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm leading-6 text-amber-950">
        <b>تأكيد الإرسال:</b> لا نعرض نجاحاً إلا بعد رد خدمة الرفع بتأكيد الاستلام؛ عند فشل الطلب تظهر رسالة الخطأ لإعادة المحاولة.
      </div>
    </PageFrame>
  );
}
