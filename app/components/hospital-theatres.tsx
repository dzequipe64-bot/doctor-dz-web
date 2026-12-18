'use client';

import { useFacilityLocale } from '@/lib/facility-i18n';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { facilityRequest, type HospitalAdmissions, type Surgery, type TheatreBoard } from '@/lib/facility';
import { Notice, SignInPrompt } from '../phase2-ui';

const input = 'mt-1 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 font-normal';
const teal = 'focus-ring min-h-11 rounded-full bg-[#0f766e] px-6 font-bold text-white disabled:opacity-60';
const ghost = 'focus-ring min-h-9 rounded-full border border-teal-200 px-4 text-sm font-bold text-[#0f766e] disabled:opacity-60';
const statusTone: Record<string, string> = {
  scheduled: 'bg-sky-100 text-sky-800', in_progress: 'bg-amber-100 text-amber-800', completed: 'bg-emerald-100 text-emerald-800', canceled: 'bg-slate-200 text-slate-600',
};
const statusLabel: Record<string, string> = { scheduled: 'مجدولة', in_progress: 'جارية الآن', completed: 'منتهية', canceled: 'ملغاة' };
const empty = { theatre_id: '', admission_id: '', patient_name: '', procedure_name: '', surgeon: '', anesthetist: '', scheduled_start: '', duration_minutes: '60', note: '' };

const dateTime = (value: string) => new Intl.DateTimeFormat('ar-DZ-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));

/** Operating theatres: manage theatres and schedule surgeries without overlaps. */
export function HospitalTheatres() {
  const { t } = useFacilityLocale();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [view, setView] = useState<'upcoming' | 'done'>('upcoming');
  const [data, setData] = useState<TheatreBoard | null>(null);
  const [admitted, setAdmitted] = useState<{ id: string; name: string }[]>([]);
  const [form, setForm] = useState(empty);
  const [showForm, setShowForm] = useState(false);
  const [theatreName, setTheatreName] = useState('');

  const load = useCallback(async (current: User, mode: 'upcoming' | 'done') => {
    try {
      const list = await facilityRequest<{ theatre: TheatreBoard }>(current, { action: 'hospital-or-list', view: mode });
      setData(list.theatre);
      const adm = await facilityRequest<{ admissions: HospitalAdmissions }>(current, { action: 'hospital-admissions', status: 'admitted' }).catch(() => null);
      setAdmitted((adm?.admissions.items ?? []).map((item) => ({ id: item.id, name: item.patient_name })));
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

  const schedule = async (event: FormEvent) => {
    event.preventDefault();
    if (await act({ action: 'hospital-or-schedule', ...form }, t('جُدولت العملية.'))) {
      setForm(empty);
      setShowForm(false);
    }
  };

  const activeTheatres = data?.theatres.filter((item) => item.status === 'active') ?? [];

  return (
    <main className="space-y-4">
      <h1 className="text-3xl font-black text-[#053b37]">{t('قاعات العمليات')}</h1>
      {loading && <p className="py-10 text-center text-slate-500">{t('جارٍ التحميل…')}</p>}
      {!loading && !user && <SignInPrompt message={t('سجّل الدخول بحساب المستشفى لمتابعة الملف.')} />}
      {error && <Notice>{error}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}

      {data && (
        <>
          {data.can_manage && (
            <section className="space-y-3 rounded-[24px] border border-teal-100 bg-white p-5 shadow-sm">
              <h2 className="text-lg font-black text-[#053b37]">{t('القاعات')}</h2>
              <ul className="flex flex-wrap gap-2">
                {data.theatres.length === 0 && <li className="text-sm text-slate-500">{t('لا توجد قاعات بعد.')}</li>}
                {data.theatres.map((item) => (
                  <li key={item.id} className={`flex items-center gap-2 rounded-full border border-teal-100 px-3 py-1 text-sm ${item.status === 'inactive' ? 'opacity-60' : ''}`}>
                    {item.name}
                    <button type="button" disabled={busy} className="text-xs font-bold text-[#0f766e]"
                      onClick={() => void act({ action: 'hospital-or-save-theatre', id: item.id, name: item.name, active: item.status !== 'active' }, t('تحدّثت القاعة.'))}>
                      {t(item.status === 'active' ? 'تعطيل' : 'تفعيل')}
                    </button>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-sm font-bold text-slate-700">{t('اسم القاعة')}
                  <input maxLength={80} className={input} value={theatreName} onChange={(e) => setTheatreName(e.target.value)} /></label>
                <button type="button" disabled={busy || !theatreName.trim()} className={teal}
                  onClick={() => void act({ action: 'hospital-or-save-theatre', name: theatreName }, t('أُضيفت القاعة.')).then((ok) => ok && setTheatreName(''))}>{t('إضافة قاعة')}</button>
              </div>
            </section>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {(['upcoming', 'done'] as const).map((key) => (
              <button key={key} type="button" onClick={() => { setView(key); setData(null); }}
                className={`focus-ring min-h-10 rounded-full px-5 text-sm font-bold ${view === key ? 'bg-[#0f766e] text-white' : 'border border-teal-200 text-[#0f766e]'}`}>
                {t(key === 'upcoming' ? 'العمليات القادمة' : 'السجل')}
              </button>
            ))}
            {data.can_schedule && view === 'upcoming' && activeTheatres.length > 0 && (
              <button type="button" className={`${teal} ms-auto`} onClick={() => setShowForm(!showForm)}>{t(showForm ? 'إغلاق' : 'جدولة عملية')}</button>
            )}
          </div>

          {showForm && (
            <form onSubmit={schedule} className="space-y-3 rounded-[24px] border border-teal-100 bg-white p-5 shadow-sm">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm font-bold text-slate-700">{t('القاعة')}
                  <select required className={input} value={form.theatre_id} onChange={(e) => setForm({ ...form, theatre_id: e.target.value })}>
                    <option value="">{t('اختر القاعة')}</option>{activeTheatres.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select></label>
                <label className="text-sm font-bold text-slate-700">{t('مريض مقيم')}
                  <select className={input} value={form.admission_id} onChange={(e) => setForm({ ...form, admission_id: e.target.value })}>
                    <option value="">{t('مريض آخر (أكتب الاسم)')}</option>{admitted.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select></label>
                {!form.admission_id && (
                  <label className="text-sm font-bold text-slate-700">{t('اسم المريض')}
                    <input required minLength={2} maxLength={120} className={input} value={form.patient_name} onChange={(e) => setForm({ ...form, patient_name: e.target.value })} /></label>
                )}
                <label className="text-sm font-bold text-slate-700">{t('نوع العملية')}
                  <input required minLength={2} maxLength={200} className={input} value={form.procedure_name} onChange={(e) => setForm({ ...form, procedure_name: e.target.value })} /></label>
                <label className="text-sm font-bold text-slate-700">{t('الجرّاح')}
                  <input maxLength={120} className={input} value={form.surgeon} onChange={(e) => setForm({ ...form, surgeon: e.target.value })} /></label>
                <label className="text-sm font-bold text-slate-700">{t('طبيب التخدير')}
                  <input maxLength={120} className={input} value={form.anesthetist} onChange={(e) => setForm({ ...form, anesthetist: e.target.value })} /></label>
                <label className="text-sm font-bold text-slate-700">{t('موعد البدء')}
                  <input required type="datetime-local" className={input} value={form.scheduled_start} onChange={(e) => setForm({ ...form, scheduled_start: e.target.value })} /></label>
                <label className="text-sm font-bold text-slate-700">{t('المدة (دقيقة)')}
                  <input required type="number" min={15} max={720} inputMode="numeric" className={input} value={form.duration_minutes} onChange={(e) => setForm({ ...form, duration_minutes: e.target.value })} /></label>
                <label className="text-sm font-bold text-slate-700 sm:col-span-2">{t('ملاحظة')}
                  <input maxLength={1000} className={input} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
              </div>
              <button disabled={busy} className={teal}>{t('جدولة')}</button>
            </form>
          )}

          {data.surgeries.length === 0 && (
            <p className="rounded-[24px] border border-dashed border-teal-200 bg-white p-8 text-center text-sm text-slate-500">
              {t(view === 'upcoming' ? 'لا توجد عمليات مجدولة.' : 'لا يوجد سجل بعد.')}
            </p>
          )}

          {data.surgeries.map((item: Surgery) => (
            <article key={item.id} className="rounded-[24px] border border-teal-100 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-black text-[#053b37]">{item.procedure_name}</h2>
                  <p className="text-sm text-slate-500">{item.patient_name} · {item.theatre_name}</p>
                </div>
                <span className={`rounded-full px-3 py-1 text-xs font-bold ${statusTone[item.status]}`}>{t(statusLabel[item.status])}</span>
              </div>
              <dl className="mt-3 grid gap-2 text-sm text-slate-700 sm:grid-cols-2">
                <div><dt className="font-bold">{t('موعد البدء')}</dt><dd>{dateTime(item.scheduled_start)} · {item.duration_minutes} {t('دقيقة')}</dd></div>
                {item.surgeon && <div><dt className="font-bold">{t('الجرّاح')}</dt><dd>{item.surgeon}</dd></div>}
                {item.anesthetist && <div><dt className="font-bold">{t('طبيب التخدير')}</dt><dd>{item.anesthetist}</dd></div>}
                {item.note && <div className="sm:col-span-2"><dt className="font-bold">{t('ملاحظة')}</dt><dd>{item.note}</dd></div>}
              </dl>
              {data.can_schedule && (item.status === 'scheduled' || item.status === 'in_progress') && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {item.status === 'scheduled' && <button type="button" disabled={busy} className={ghost}
                    onClick={() => void act({ action: 'hospital-or-status', id: item.id, operation: 'start' }, t('بدأت العملية.'))}>{t('بدء العملية')}</button>}
                  {item.status === 'in_progress' && <button type="button" disabled={busy} className={ghost}
                    onClick={() => void act({ action: 'hospital-or-status', id: item.id, operation: 'finish' }, t('انتهت العملية.'))}>{t('إنهاء العملية')}</button>}
                  <button type="button" disabled={busy} className={ghost}
                    onClick={() => void act({ action: 'hospital-or-status', id: item.id, operation: 'cancel' }, t('أُلغيت العملية.'))}>{t('إلغاء')}</button>
                </div>
              )}
            </article>
          ))}
        </>
      )}
    </main>
  );
}
