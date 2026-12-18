'use client';

import { useFacilityLocale } from '@/lib/facility-i18n';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { facilityRequest, formatDate, type HospitalAdmission, type HospitalAdmissions as AdmissionsData, type HospitalStructure } from '@/lib/facility';
import { Notice, SignInPrompt } from '../phase2-ui';

const input = 'mt-1 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 font-normal';
const teal = 'focus-ring min-h-11 rounded-full bg-[#0f766e] px-6 font-bold text-white disabled:opacity-60';
const ghost = 'focus-ring min-h-9 rounded-full border border-teal-200 px-4 text-sm font-bold text-[#0f766e] disabled:opacity-60';
const empty = { patient_name: '', birth_date: '', sex: '', phone: '', reason: '', diagnosis: '', attending_doctor: '', bed_id: '' };

/** Admitted patients of the hospital: admit to a bed, transfer, discharge, and the discharged history. */
export function HospitalAdmissions() {
  const { t } = useFacilityLocale();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [view, setView] = useState<'admitted' | 'discharged'>('admitted');
  const [data, setData] = useState<AdmissionsData | null>(null);
  const [beds, setBeds] = useState<{ id: string; label: string }[]>([]);
  const [form, setForm] = useState(empty);
  const [showForm, setShowForm] = useState(false);
  const [transfer, setTransfer] = useState<Record<string, string>>({});
  const [summary, setSummary] = useState<Record<string, string>>({});
  const [discharging, setDischarging] = useState('');

  const load = useCallback(async (current: User, status: 'admitted' | 'discharged') => {
    try {
      const [list, structure] = await Promise.all([
        facilityRequest<{ admissions: AdmissionsData }>(current, { action: 'hospital-admissions', status }),
        facilityRequest<{ structure: HospitalStructure }>(current, { action: 'hospital-structure' }),
      ]);
      setData(list.admissions);
      setBeds(structure.structure.wards.filter((ward) => ward.status === 'active').flatMap((ward) => ward.rooms.filter((room) => room.status === 'active')
        .flatMap((room) => room.beds.filter((bed) => bed.status === 'available').map((bed) => ({ id: bed.id, label: `${ward.name} / ${room.name} / ${bed.label}` })))));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('تعذر تنفيذ العملية.'));
    }
  }, []);

  useEffect(() => {
    const app = getFirebaseApp();
    if (!app) { setLoading(false); return; }
    return onAuthStateChanged(getAuth(app), async (next) => {
      setUser(next);
      if (next) await load(next, view);
      setLoading(false);
    });
  }, [load, view]);

  const act = async (payload: Record<string, unknown>, done: string) => {
    if (!user) return false;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await facilityRequest(user, payload);
      setMessage(done);
      await load(user, view);
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('تعذر تنفيذ العملية.'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const admit = async (event: FormEvent) => {
    event.preventDefault();
    if (await act({ action: 'hospital-admit', ...form }, t('سُجّل استشفاء المريض.'))) {
      setForm(empty);
      setShowForm(false);
    }
  };

  const bedOptions = useMemo(() => beds.map((bed) => <option key={bed.id} value={bed.id}>{bed.label}</option>), [beds]);

  return (
    <main className="space-y-4">
      <h1 className="text-3xl font-black text-[#053b37]">{t('المرضى والاستشفاء')}</h1>
      {loading && <p className="py-10 text-center text-slate-500">{t('جارٍ التحميل…')}</p>}
      {!loading && !user && <SignInPrompt message={t('سجّل الدخول بحساب المستشفى لمتابعة الملف.')} />}
      {error && <Notice>{error}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}

      {data && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {(['admitted', 'discharged'] as const).map((key) => (
              <button key={key} type="button" onClick={() => { setView(key); setData(null); }}
                className={`focus-ring min-h-10 rounded-full px-5 text-sm font-bold ${view === key ? 'bg-[#0f766e] text-white' : 'border border-teal-200 text-[#0f766e]'}`}>
                {t(key === 'admitted' ? 'المرضى المقيمون' : 'سجل الخروج')}
              </button>
            ))}
            {data.can_admit && view === 'admitted' && (
              <button type="button" className={`${teal} ms-auto`} onClick={() => setShowForm(!showForm)}>{t(showForm ? 'إغلاق' : 'استشفاء مريض جديد')}</button>
            )}
          </div>

          {showForm && data.can_admit && (
            <form onSubmit={admit} className="space-y-3 rounded-[24px] border border-teal-100 bg-white p-5 shadow-sm">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm font-bold text-slate-700">{t('اسم المريض')}
                  <input required minLength={2} maxLength={120} className={input} value={form.patient_name} onChange={(e) => setForm({ ...form, patient_name: e.target.value })} /></label>
                <label className="text-sm font-bold text-slate-700">{t('تاريخ الميلاد')}
                  <input type="date" className={input} value={form.birth_date} onChange={(e) => setForm({ ...form, birth_date: e.target.value })} /></label>
                <label className="text-sm font-bold text-slate-700">{t('الجنس')}
                  <select className={input} value={form.sex} onChange={(e) => setForm({ ...form, sex: e.target.value })}>
                    <option value="">{t('غير محدد')}</option><option value="male">{t('ذكر')}</option><option value="female">{t('أنثى')}</option>
                  </select></label>
                <label className="text-sm font-bold text-slate-700">{t('الهاتف')}
                  <input maxLength={32} inputMode="tel" className={input} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
                <label className="text-sm font-bold text-slate-700">{t('سبب الدخول')}
                  <input maxLength={500} className={input} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></label>
                <label className="text-sm font-bold text-slate-700">{t('التشخيص')}
                  <input maxLength={500} className={input} value={form.diagnosis} onChange={(e) => setForm({ ...form, diagnosis: e.target.value })} /></label>
                <label className="text-sm font-bold text-slate-700">{t('الطبيب المعالج')}
                  <input maxLength={120} className={input} value={form.attending_doctor} onChange={(e) => setForm({ ...form, attending_doctor: e.target.value })} /></label>
                <label className="text-sm font-bold text-slate-700">{t('السرير')}
                  <select className={input} value={form.bed_id} onChange={(e) => setForm({ ...form, bed_id: e.target.value })}>
                    <option value="">{t('بدون سرير حالياً')}</option>{bedOptions}
                  </select></label>
              </div>
              {beds.length === 0 && <p className="text-sm text-slate-500">{t('لا توجد أسرّة شاغرة. أضف أجنحة وأسرّة من «المصالح والأجنحة».')}</p>}
              <button disabled={busy} className={teal}>{t('تسجيل الاستشفاء')}</button>
            </form>
          )}

          {data.items.length === 0 && (
            <p className="rounded-[24px] border border-dashed border-teal-200 bg-white p-8 text-center text-sm text-slate-500">
              {t(view === 'admitted' ? 'لا يوجد مرضى مقيمون حالياً.' : 'لا توجد حالات خروج مسجلة.')}
            </p>
          )}

          {data.items.map((item: HospitalAdmission) => (
            <article key={item.id} className="rounded-[24px] border border-teal-100 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-black text-[#053b37]">{item.patient_name}</h2>
                  <p className="text-sm text-slate-500">
                    {item.sex ? `${t(item.sex === 'male' ? 'ذكر' : 'أنثى')} · ` : ''}{item.birth_date ? `${formatDate(item.birth_date)} · ` : ''}{item.phone}
                  </p>
                </div>
                <span className="rounded-full bg-teal-50 px-3 py-1 text-xs font-bold text-[#0f766e]">{item.bed_label || t('بدون سرير')}</span>
              </div>
              <dl className="mt-3 grid gap-2 text-sm text-slate-700 sm:grid-cols-2">
                {item.reason && <div><dt className="font-bold">{t('سبب الدخول')}</dt><dd>{item.reason}</dd></div>}
                {item.diagnosis && <div><dt className="font-bold">{t('التشخيص')}</dt><dd>{item.diagnosis}</dd></div>}
                {item.attending_doctor && <div><dt className="font-bold">{t('الطبيب المعالج')}</dt><dd>{item.attending_doctor}</dd></div>}
                <div><dt className="font-bold">{t('تاريخ الدخول')}</dt><dd>{formatDate(item.admitted_at)}</dd></div>
                {item.discharged_at && <div><dt className="font-bold">{t('تاريخ الخروج')}</dt><dd>{formatDate(item.discharged_at)}</dd></div>}
                {item.discharge_summary && <div className="sm:col-span-2"><dt className="font-bold">{t('ملخص الخروج')}</dt><dd>{item.discharge_summary}</dd></div>}
              </dl>

              {view === 'admitted' && data.can_admit && (
                <div className="mt-4 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <select aria-label={t('نقل إلى سرير')} className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm" value={transfer[item.id] ?? ''}
                      onChange={(e) => setTransfer({ ...transfer, [item.id]: e.target.value })}>
                      <option value="">{t('نقل إلى سرير…')}</option>{bedOptions}
                    </select>
                    <button type="button" disabled={busy || !transfer[item.id]} className={ghost}
                      onClick={() => void act({ action: 'hospital-transfer', id: item.id, bed_id: transfer[item.id] }, t('نُقل المريض.'))}>{t('نقل')}</button>
                    <button type="button" className={ghost} onClick={() => setDischarging(discharging === item.id ? '' : item.id)}>{t('تسجيل الخروج')}</button>
                  </div>
                  {discharging === item.id && (
                    <div className="space-y-2">
                      <label className="block text-sm font-bold text-slate-700">{t('ملخص الخروج')}
                        <textarea maxLength={2000} rows={3} className={input} value={summary[item.id] ?? ''} onChange={(e) => setSummary({ ...summary, [item.id]: e.target.value })} /></label>
                      <button type="button" disabled={busy} className={teal}
                        onClick={() => void act({ action: 'hospital-discharge', id: item.id, summary: summary[item.id] ?? '' }, t('سُجّل خروج المريض.')).then((ok) => ok && setDischarging(''))}>{t('تأكيد الخروج')}</button>
                    </div>
                  )}
                </div>
              )}
            </article>
          ))}
        </>
      )}
    </main>
  );
}
