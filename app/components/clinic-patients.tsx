'use client';

import { useFacilityLocale } from '@/lib/facility-i18n';
import { useCallback, useEffect, useState } from 'react';
import { appointmentStatusLabels, formatDate, type ClinicPatient, type ClinicPatientList } from '@/lib/facility';
import { card, input, primary, secondary, useClinicRequest } from './clinic-common';

type Link = { status: 'none' | 'pending' | 'active' | 'declined' | 'revoked' | 'removed' };
const linkLabels: Record<Link['status'], string> = {
  none: 'غير مرتبط', pending: 'بانتظار موافقة المريض', active: 'مرتبط: يرى المريض مواعيده ويتلقى الإشعارات',
  declined: 'رفض المريض الربط', revoked: 'ألغى المريض الربط', removed: 'أُلغي الربط',
};
const empty = { full_name: '', birth_date: '', sex: '', phone: '', email: '', address: '', allergies: '', chronic_conditions: '', medical_history: '' };
type Form = typeof empty;
const identity: { key: keyof Form; label: string; type?: string }[] = [
  { key: 'full_name', label: 'الاسم الكامل' }, { key: 'birth_date', label: 'تاريخ الميلاد', type: 'date' },
  { key: 'phone', label: 'الهاتف', type: 'tel' }, { key: 'email', label: 'البريد الإلكتروني', type: 'email' },
  { key: 'address', label: 'العنوان' },
];
const medicalFields: { key: keyof Form; label: string }[] = [
  { key: 'allergies', label: 'الحساسية' }, { key: 'chronic_conditions', label: 'الأمراض المزمنة' }, { key: 'medical_history', label: 'السوابق الطبية' },
];

export function ClinicPatients() {
  const { t } = useFacilityLocale();
  const { user, busy, request, status } = useClinicRequest();
  const [list, setList] = useState<ClinicPatientList | null>(null);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<ClinicPatient | 'new' | null>(null);
  const [form, setForm] = useState<Form>(empty);
  const [link, setLink] = useState<Link | null>(null);
  const [code, setCode] = useState('');

  const load = useCallback(async (term: string) => {
    const result = await request<ClinicPatientList>({ action: 'clinic-patients', search: term });
    if (result) setList(result);
  }, [request]);

  useEffect(() => { if (user) void load(''); }, [user, load]);

  const changeLink = async (patientId: string, operation: 'status' | 'request' | 'remove') => {
    const result = await request<Link>(
      { action: 'clinic-patient-link', patient_id: patientId, operation, code },
      operation === 'status' ? undefined : t('تم الحفظ.'),
    );
    if (result) setLink(result);
  };

  const show = async (id: string) => {
    const patient = await request<ClinicPatient>({ action: 'clinic-patient', patient_id: id });
    if (!patient) return;
    setOpen(patient);
    setLink(null);
    setCode('');
    if (list?.front_desk) void changeLink(id, 'status');
    setForm({
      full_name: patient.full_name, birth_date: patient.birth_date ?? '', sex: patient.sex, phone: patient.phone,
      email: patient.email, address: patient.address, allergies: patient.medical?.allergies ?? '',
      chronic_conditions: patient.medical?.chronic_conditions ?? '', medical_history: patient.medical?.medical_history ?? '',
    });
  };

  const save = async () => {
    const id = await request<string>({ action: 'clinic-save-patient', patient_id: open === 'new' ? '' : open?.id, data: form }, t('تم الحفظ.'));
    if (!id) return;
    setOpen(null);
    await load(search);
  };

  const patient = open && open !== 'new' ? open : null;
  const canIdentity = Boolean(list?.has_access && list.front_desk);
  const canMedical = Boolean(list?.has_access && list.medical_edit && patient);

  return (
    <main className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-black text-brand-deep">{t('المرضى')}{list ? ` (${list.total})` : ''}</h1>
        {canIdentity && <button type="button" className={primary} onClick={() => { setForm(empty); setOpen('new'); }}>{t('مريض جديد')}</button>}
      </div>
      {status}
      {list && !list.has_access && <p className={`${card} text-sm text-amber-800`}>{t('التجربة أو الاشتراك غير ساريين، والبيانات أدناه للقراءة فقط وهي محفوظة بالكامل.')}</p>}

      {open && (
        <form className={`${card} space-y-4`} onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <h2 className="text-lg font-black text-brand-deep">{patient ? `${t('الملف رقم')} ${patient.file_number}` : t('مريض جديد')}</h2>
          <fieldset disabled={!canIdentity || busy} className="grid gap-3 sm:grid-cols-2">
            {identity.map(({ key, label, type }) => (
              <label key={key} className="block text-sm font-bold text-slate-700">{t(label)}
                <input type={type ?? 'text'} required={key === 'full_name'} minLength={key === 'full_name' ? 3 : undefined} className={input} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
              </label>
            ))}
            <label className="block text-sm font-bold text-slate-700">{t('الجنس')}
              <select className={input} value={form.sex} onChange={(e) => setForm({ ...form, sex: e.target.value })}>
                <option value="">—</option><option value="male">{t('ذكر')}</option><option value="female">{t('أنثى')}</option>
              </select>
            </label>
          </fieldset>
          {patient && link && (
            <div className="space-y-2 rounded-2xl border border-sky-100 bg-sky-50/50 p-4 text-sm">
              <h3 className="font-black text-brand-deep">{t('حساب المريض في Doctor DZ')}</h3>
              <p className="text-slate-700">{t(linkLabels[link.status])}</p>
              {link.status === 'pending' || link.status === 'active' ? (
                <button type="button" disabled={busy} className={secondary} onClick={() => void changeLink(patient.id, 'remove')}>{t('إلغاء الربط')}</button>
              ) : list?.has_access && (
                <div className="flex flex-wrap items-end gap-2">
                  <label className="block grow font-bold text-slate-700">{t('كود حساب المريض')}
                    <input dir="ltr" placeholder="DZ-XXXXXXXXXXXX" className={input} value={code} onChange={(e) => setCode(e.target.value)} />
                  </label>
                  <button type="button" disabled={busy || code.trim().length < 15} className={primary} onClick={() => void changeLink(patient.id, 'request')}>{t('طلب الربط')}</button>
                </div>
              )}
            </div>
          )}
          {patient?.medical && (
            <fieldset disabled={!canMedical || busy} className="space-y-3 rounded-2xl border border-rose-100 bg-rose-50/40 p-4">
              <legend className="px-2 text-sm font-black text-rose-800">{t('الملف الطبي')}</legend>
              {medicalFields.map(({ key, label }) => (
                <label key={key} className="block text-sm font-bold text-slate-700">{t(label)}
                  <textarea rows={2} className={input} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
                </label>
              ))}
            </fieldset>
          )}
          {patient && patient.visits.length > 0 && (
            <div>
              <h3 className="text-sm font-black text-brand-deep">{t('سجل المواعيد')}</h3>
              <ul className="mt-2 divide-y divide-slate-100 text-sm">
                {patient.visits.map((visit) => (
                  <li key={visit.starts_at + visit.doctor} className="flex flex-wrap justify-between gap-2 py-2">
                    <span>{formatDate(visit.starts_at)} · {visit.doctor}</span>
                    <span className="text-slate-500">{t(appointmentStatusLabels[visit.status] ?? visit.status)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex gap-2">
            {(canIdentity || canMedical) && <button disabled={busy} className={primary}>{t('حفظ')}</button>}
            <button type="button" className={secondary} onClick={() => setOpen(null)}>{t('إغلاق')}</button>
          </div>
        </form>
      )}

      {list && (
        <section className={card}>
          <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void load(search); }}>
            <input className="w-full rounded-2xl border border-slate-200 px-4 py-3" placeholder={t('ابحث بالاسم أو الهاتف أو رقم الملف')} aria-label={t('ابحث بالاسم أو الهاتف أو رقم الملف')} value={search} onChange={(e) => setSearch(e.target.value)} />
            <button disabled={busy} className={primary}>{t('بحث')}</button>
          </form>
          {list.patients.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">{t('لا يوجد مرضى مطابقون.')}</p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100">
              {list.patients.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                  <span className="rounded-full bg-brand-light px-3 py-1 font-black text-brand-dark">{row.file_number}</span>
                  <span className="font-bold text-slate-800">{row.full_name}</span>
                  <span className="text-slate-500" dir="ltr">{row.phone}</span>
                  {list.admin_details && <button type="button" disabled={busy} onClick={() => void show(row.id)} className="ms-auto font-bold text-brand-dark underline">{t('فتح الملف')}</button>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </main>
  );
}
