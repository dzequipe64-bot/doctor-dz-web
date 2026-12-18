'use client';

import { useFacilityLocale } from '@/lib/facility-i18n';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { appointmentStatusLabels, formatDate, type ClinicAppointment, type ClinicAppointmentList, type ClinicPatientList, type ClinicPatientRow } from '@/lib/facility';
import { card, input, primary, secondary, useClinicRequest } from './clinic-common';

type View = 'day' | 'week' | 'month';
const viewLabels: Record<View, string> = { day: 'يوم', week: 'أسبوع', month: 'شهر' };
const statusStyles: Record<string, string> = {
  scheduled: 'bg-amber-100 text-amber-800', confirmed: 'bg-emerald-100 text-emerald-800', arrived: 'bg-sky-100 text-sky-800',
  completed: 'bg-slate-200 text-slate-700', canceled: 'bg-rose-100 text-rose-800', no_show: 'bg-rose-100 text-rose-800',
};

const iso = (value: Date) => value.toISOString().slice(0, 10);
const todayInAlgiers = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(new Date());

/** Inclusive date range of the selected view; weeks start on Sunday. */
function range(day: string, view: View) {
  const from = new Date(`${day}T00:00:00Z`);
  const to = new Date(from);
  if (view === 'week') {
    from.setUTCDate(from.getUTCDate() - from.getUTCDay());
    to.setTime(from.getTime());
    to.setUTCDate(from.getUTCDate() + 6);
  }
  if (view === 'month') {
    from.setUTCDate(1);
    to.setUTCFullYear(from.getUTCFullYear(), from.getUTCMonth() + 1, 0);
  }
  return { from: iso(from), to: iso(to) };
}

const emptyForm = { id: '', patient_id: '', member_id: '', date: '', time: '09:00', reason: '' };

export function ClinicAppointments() {
  const { t } = useFacilityLocale();
  const { user, busy, request, status } = useClinicRequest();
  const [day, setDay] = useState(todayInAlgiers);
  const [view, setView] = useState<View>('day');
  const [list, setList] = useState<ClinicAppointmentList | null>(null);
  const [patients, setPatients] = useState<ClinicPatientRow[]>([]);
  const [search, setSearch] = useState('');
  const [form, setForm] = useState<typeof emptyForm | null>(null);

  const load = useCallback(async () => {
    if (!day) return;
    const result = await request<ClinicAppointmentList>({ action: 'clinic-appointments', ...range(day, view) });
    if (result) setList(result);
  }, [request, day, view]);

  useEffect(() => { if (user) void load(); }, [user, load]);

  const findPatients = async (term: string) => {
    const result = await request<ClinicPatientList>({ action: 'clinic-patients', search: term });
    if (result) setPatients(result.patients);
  };

  const openForm = async (item?: ClinicAppointment) => {
    setForm(item
      ? { id: item.id, patient_id: item.patient_id, member_id: item.member_id, date: item.date, time: item.time, reason: item.reason }
      : { ...emptyForm, date: day });
    const term = item ? String(item.file_number) : '';
    setSearch(term);
    await findPatients(term);
  };

  const save = async () => {
    if (!form) return;
    const id = await request<string>({ action: 'clinic-save-appointment', ...form }, t('تم الحفظ.'));
    if (!id) return;
    setForm(null);
    await load();
  };

  const setStatus = async (id: string, value: string) => {
    await request({ action: 'clinic-appointment-status', id, status: value });
    await load();
  };

  const canBook = Boolean(list?.has_access && list.front_desk);
  const dates = Array.from(new Set(list?.appointments.map((item) => item.date) ?? []));

  return (
    <main className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-black text-brand-deep">{t('المواعيد')}</h1>
        {canBook && <button type="button" className={primary} onClick={() => void openForm()}>{t('موعد جديد')}</button>}
      </div>
      {status}
      {list && !list.has_access && <p className={`${card} text-sm text-amber-800`}>{t('التجربة أو الاشتراك غير ساريين، والبيانات أدناه للقراءة فقط وهي محفوظة بالكامل.')}</p>}

      {form && list && (
        <form className={`${card} space-y-3`} onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <h2 className="text-lg font-black text-brand-deep">{t(form.id ? 'تعديل الموعد' : 'موعد جديد')}</h2>
          {list.doctors.length === 0 && <p className="text-sm text-amber-800">{t('لا يوجد أطباء مرتبطون بالعيادة بعد.')} <Link href="/clinic/team" className="underline">{t('دعوة طبيب')}</Link></p>}
          <div className="flex gap-2">
            <input className="w-full rounded-2xl border border-slate-200 px-4 py-3" placeholder={t('ابحث بالاسم أو الهاتف أو رقم الملف')} aria-label={t('ابحث بالاسم أو الهاتف أو رقم الملف')} value={search} onChange={(e) => setSearch(e.target.value)} />
            <button type="button" disabled={busy} className={secondary} onClick={() => void findPatients(search)}>{t('بحث')}</button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-bold text-slate-700">{t('المريض')}
              <select required className={input} value={form.patient_id} onChange={(e) => setForm({ ...form, patient_id: e.target.value })}>
                <option value="">—</option>
                {patients.map((item) => <option key={item.id} value={item.id}>{item.file_number} · {item.full_name}</option>)}
              </select>
            </label>
            <label className="block text-sm font-bold text-slate-700">{t('الطبيب')}
              <select required className={input} value={form.member_id} onChange={(e) => setForm({ ...form, member_id: e.target.value })}>
                <option value="">—</option>
                {list.doctors.map((item) => <option key={item.member_id} value={item.member_id}>{item.name} ({item.minutes} {t('د')})</option>)}
              </select>
            </label>
            <label className="block text-sm font-bold text-slate-700">{t('التاريخ')}
              <input type="date" required className={input} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            </label>
            <label className="block text-sm font-bold text-slate-700">{t('الوقت')}
              <input type="time" required className={input} value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} />
            </label>
          </div>
          <label className="block text-sm font-bold text-slate-700">{t('سبب الزيارة')}
            <input maxLength={300} className={input} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
          </label>
          {!patients.length && <Link href="/clinic/patients" className="block text-sm font-bold text-brand-dark underline">{t('أنشئ ملف المريض أولاً')}</Link>}
          <div className="flex gap-2">
            <button disabled={busy} className={primary}>{t('حفظ')}</button>
            <button type="button" className={secondary} onClick={() => setForm(null)}>{t('إغلاق')}</button>
          </div>
        </form>
      )}

      <section className={card}>
        <div className="flex flex-wrap items-center gap-3">
          <input type="date" className="rounded-2xl border border-slate-200 px-4 py-2" value={day} onChange={(e) => setDay(e.target.value)} aria-label={t('التاريخ')} />
          <div className="flex gap-1 rounded-full bg-slate-100 p-1">
            {(Object.keys(viewLabels) as View[]).map((key) => (
              <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)} className={`focus-ring rounded-full px-4 py-1.5 text-sm font-bold ${view === key ? 'bg-brand-dark text-white' : 'text-slate-600'}`}>{t(viewLabels[key])}</button>
            ))}
          </div>
        </div>
        {list && list.appointments.length === 0 && <p className="mt-4 text-sm text-slate-500">{t('لا توجد مواعيد في هذه الفترة.')}</p>}
        {dates.map((date) => (
          <div key={date} className="mt-4">
            <h2 className="text-sm font-black text-brand-deep">{formatDate(`${date}T12:00:00Z`)}</h2>
            <ul className="mt-2 divide-y divide-slate-100">
              {list?.appointments.filter((item) => item.date === date).map((item) => (
                <li key={item.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                  <span className="w-14 font-black text-brand-dark" dir="ltr">{item.time}</span>
                  <span>
                    <span className="block font-bold text-slate-800">{item.patient}</span>
                    <span className="block text-slate-500">{item.doctor}{item.department ? ` · ${item.department}` : ''}{item.reason ? ` · ${item.reason}` : ''}</span>
                  </span>
                  <span className={`ms-auto rounded-full px-3 py-1 text-xs font-bold ${statusStyles[item.status] ?? ''}`}>{t(appointmentStatusLabels[item.status] ?? item.status)}</span>
                  {list.has_access && (list.front_desk || item.own) && (
                    <select className="rounded-xl border border-slate-200 px-2 py-1" aria-label={t('تغيير الحالة')} disabled={busy} value={item.status} onChange={(e) => void setStatus(item.id, e.target.value)}>
                      {Object.entries(appointmentStatusLabels).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
                    </select>
                  )}
                  {list.has_access && item.own && !['canceled', 'no_show', 'completed'].includes(item.status) && (
                    <Link href={`/clinic/consultations?patient=${item.patient_id}&appointment=${item.id}`} className="font-bold text-emerald-700 underline">{t('بدء الاستشارة')}</Link>
                  )}
                  {canBook && item.status !== 'completed' && <button type="button" onClick={() => void openForm(item)} className="font-bold text-brand-dark underline">{t('تعديل')}</button>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
    </main>
  );
}
