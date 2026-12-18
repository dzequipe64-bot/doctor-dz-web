'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { requireSupabaseClient } from '@/lib/supabase';
import { useDoctorLocale } from '@/app/doctor/locale';
import { Notice } from '../phase2-ui';

const card = 'rounded-[24px] border border-slate-100 bg-white p-5 shadow-sm';
const field = 'mt-1 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 font-normal';
const primary = 'focus-ring min-h-11 rounded-full bg-brand-dark px-6 font-bold text-white disabled:opacity-60';
const secondary = 'focus-ring min-h-11 rounded-full border border-slate-200 bg-white px-5 font-bold text-slate-600 disabled:opacity-60';

type Pick3 = (ar: string, fr: string, en: string) => string;
function usePick(): Pick3 {
  const { locale } = useDoctorLocale();
  return (ar, fr, en) => (locale === 'ar' ? ar : locale === 'fr' ? fr : en);
}

function failure(error: { code?: string; message?: string }, pick: Pick3) {
  if (error.code === '42501') return pick('هذه العملية تتطلب حساب طبيب موثّق.', 'Cette action exige un compte médecin vérifié.', 'This action requires a verified doctor account.');
  if (error.code === 'P0002') return pick('العنصر غير موجود في ملفاتك.', 'Élément introuvable dans vos dossiers.', 'Item not found in your records.');
  if (error.code === '23P01') return pick('لديك موعد آخر في هذا الوقت.', 'Vous avez déjà un rendez-vous à cette heure.', 'You already have an appointment at this time.');
  if (error.code === '22023' || error.code === '23514' || error.code === '22007' || error.code === '22008') {
    return pick('إحدى القيم غير صالحة. تأكد من الاسم والتاريخ والوقت.', 'Une valeur est invalide. Vérifiez le nom, la date et l’heure.', 'A value is invalid. Check the name, date and time.');
  }
  return pick('تعذر تنفيذ العملية. حاول مجدداً.', 'Opération impossible. Réessayez.', 'The action failed. Try again.');
}

type PatientRow = { id: string; file_number: number; full_name: string; phone: string | null; birth_date: string | null };
type PatientFile = {
  id: string; file_number: number; full_name: string; birth_date: string | null; sex: string; phone: string; email: string;
  address: string; allergies: string; chronic_conditions: string; medical_history: string; notes: string;
  link_status: 'none' | 'pending' | 'active' | 'declined' | 'revoked';
  visits: { id: string; starts_at: string; status: string; reason: string }[];
};
const emptyForm = { full_name: '', birth_date: '', sex: '', phone: '', email: '', address: '', allergies: '', chronic_conditions: '', medical_history: '', notes: '' };

const statusText = (status: string, pick: Pick3) => ({
  scheduled: pick('محجوز', 'Planifié', 'Scheduled'), confirmed: pick('مؤكد', 'Confirmé', 'Confirmed'),
  arrived: pick('وصل المريض', 'Arrivé', 'Arrived'), completed: pick('منتهٍ', 'Terminé', 'Completed'),
  canceled: pick('ملغى', 'Annulé', 'Canceled'), no_show: pick('لم يحضر', 'Absent', 'No-show'),
} as Record<string, string>)[status] ?? status;

function useRpc() {
  const pick = usePick();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const call = useCallback(async <T,>(name: string, args: Record<string, unknown>, done?: string): Promise<T | null> => {
    setBusy(true);
    setError('');
    if (done) setMessage('');
    try {
      const { data, error: rpcError } = await requireSupabaseClient().rpc(name, args as never);
      if (rpcError) {
        setError(failure(rpcError, pick));
        return null;
      }
      if (done) setMessage(done);
      return data as T;
    } catch {
      setError(pick('تعذر الاتصال بالخادم.', 'Connexion au serveur impossible.', 'Could not reach the server.'));
      return null;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, message, call, setMessage };
}

/** The doctor's own patient files: private, independent of any clinic or patient consent. */
export function DoctorOwnPatients() {
  const pick = usePick();
  const { busy, error, message, call } = useRpc();
  const [search, setSearch] = useState('');
  const [list, setList] = useState<{ total: number; patients: PatientRow[] } | null>(null);
  const [opened, setOpened] = useState<PatientFile | null>(null);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [code, setCode] = useState('');

  const load = useCallback(async (term: string) => {
    const result = await call<{ total: number; patients: PatientRow[] }>('get_my_own_patients', { p_search: term });
    if (result) setList(result);
  }, [call]);

  useEffect(() => { void load(''); }, [load]);

  const open = async (id: string) => {
    const file = await call<PatientFile>('get_my_own_patient', { p_id: id });
    if (file) { setOpened(file); setEditing(null); }
  };

  const link = async (action: 'request' | 'remove') => {
    if (!opened) return;
    if (action === 'remove' && !window.confirm(pick('إلغاء الربط بحساب المريض؟', 'Supprimer le lien avec le compte du patient ?', 'Remove the link with the patient account?'))) return;
    const result = await call<{ status: string }>('my_own_patient_link', { p_patient_id: opened.id, p_action: action, p_code: code },
      action === 'request' ? pick('أُرسل طلب الربط إلى المريض.', 'Demande envoyée au patient.', 'Request sent to the patient.') : pick('أُلغي الربط.', 'Lien supprimé.', 'Link removed.'));
    if (result) { setCode(''); await open(opened.id); }
  };

  const startEdit = (file: PatientFile | null) => {
    setEditing(file ? file.id : 'new');
    setForm(file ? {
      full_name: file.full_name, birth_date: file.birth_date ?? '', sex: file.sex, phone: file.phone, email: file.email, address: file.address,
      allergies: file.allergies, chronic_conditions: file.chronic_conditions, medical_history: file.medical_history, notes: file.notes,
    } : emptyForm);
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const id = await call<string>('save_my_own_patient', { p_id: editing === 'new' ? null : editing, p_data: form },
      pick('حُفظ ملف المريض.', 'Dossier enregistré.', 'Patient file saved.'));
    if (!id) return;
    setEditing(null);
    await load(search);
    await open(id);
  };

  const text = (key: keyof typeof emptyForm, ar: string, fr: string, en: string, props: Record<string, unknown> = {}, multiline = false) => (
    <label className="block text-sm font-bold text-slate-700">{pick(ar, fr, en)}
      {multiline
        ? <textarea rows={3} className={field} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} {...props} />
        : <input className={field} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} {...props} />}
    </label>
  );

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-2xl font-black text-brand-deep">{pick('مرضاي', 'Mes patients', 'My patients')}</h2>
        <button type="button" className={primary} onClick={() => { setOpened(null); startEdit(null); }}>{pick('مريض جديد', 'Nouveau patient', 'New patient')}</button>
      </div>
      <p className="text-sm leading-7 text-slate-600">{pick('ملفات خاصة بك وحدك، لا يراها أي حساب آخر.', 'Dossiers privés, visibles de vous seul.', 'Private files, visible only to you.')}</p>
      {error && <Notice>{error}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}

      {editing && (
        <form onSubmit={save} className={`${card} space-y-3`}>
          <h3 className="text-lg font-black text-brand-deep">{editing === 'new' ? pick('ملف مريض جديد', 'Nouveau dossier', 'New patient file') : pick('تعديل الملف', 'Modifier le dossier', 'Edit file')}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {text('full_name', 'الاسم الكامل', 'Nom complet', 'Full name', { required: true, minLength: 2, maxLength: 120 })}
            {text('birth_date', 'تاريخ الميلاد', 'Date de naissance', 'Birth date', { type: 'date', max: new Date().toISOString().slice(0, 10) })}
            <label className="block text-sm font-bold text-slate-700">{pick('الجنس', 'Sexe', 'Sex')}
              <select className={field} value={form.sex} onChange={(e) => setForm({ ...form, sex: e.target.value })}>
                <option value="">{pick('غير محدد', 'Non précisé', 'Not set')}</option>
                <option value="male">{pick('ذكر', 'Homme', 'Male')}</option>
                <option value="female">{pick('أنثى', 'Femme', 'Female')}</option>
              </select>
            </label>
            {text('phone', 'الهاتف', 'Téléphone', 'Phone', { dir: 'ltr', maxLength: 32 })}
            {text('email', 'البريد الإلكتروني', 'E-mail', 'Email', { dir: 'ltr', type: 'email', maxLength: 160 })}
            {text('address', 'العنوان', 'Adresse', 'Address', { maxLength: 300 })}
          </div>
          {text('allergies', 'الحساسية', 'Allergies', 'Allergies', { maxLength: 1000 }, true)}
          {text('chronic_conditions', 'الأمراض المزمنة', 'Maladies chroniques', 'Chronic conditions', { maxLength: 1000 }, true)}
          {text('medical_history', 'السوابق الطبية', 'Antécédents', 'Medical history', { maxLength: 3000 }, true)}
          {text('notes', 'ملاحظاتي', 'Mes notes', 'My notes', { maxLength: 2000 }, true)}
          <div className="flex flex-wrap gap-3">
            <button disabled={busy} className={primary}>{pick('حفظ', 'Enregistrer', 'Save')}</button>
            <button type="button" className={secondary} onClick={() => setEditing(null)}>{pick('إلغاء', 'Annuler', 'Cancel')}</button>
          </div>
        </form>
      )}

      {opened && !editing && (
        <article className={`${card} space-y-3`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-xl font-black text-brand-deep">{opened.full_name}</h3>
              <p className="text-sm text-slate-500">{pick('ملف رقم', 'Dossier n°', 'File no.')} {opened.file_number}{opened.birth_date ? ` · ${opened.birth_date}` : ''}{opened.phone ? ` · ${opened.phone}` : ''}</p>
            </div>
            <div className="flex gap-2">
              <button type="button" className={secondary} onClick={() => startEdit(opened)}>{pick('تعديل', 'Modifier', 'Edit')}</button>
              <button type="button" className={secondary} onClick={() => setOpened(null)}>{pick('إغلاق', 'Fermer', 'Close')}</button>
            </div>
          </div>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            {([['allergies', 'الحساسية', 'Allergies', 'Allergies'], ['chronic_conditions', 'الأمراض المزمنة', 'Maladies chroniques', 'Chronic conditions'],
              ['medical_history', 'السوابق الطبية', 'Antécédents', 'Medical history'], ['notes', 'ملاحظاتي', 'Mes notes', 'My notes']] as const).map(([key, ar, fr, en]) => (
              <div key={key} className="rounded-2xl bg-slate-50 p-3">
                <dt className="font-bold text-slate-500">{pick(ar, fr, en)}</dt>
                <dd className="mt-1 whitespace-pre-wrap leading-7 text-slate-800">{opened[key] || '—'}</dd>
              </div>
            ))}
          </dl>
          <div className="rounded-2xl border border-sky-100 bg-sky-50/60 p-4 text-sm">
            <p className="font-black text-brand-deep">{pick('ربط بحساب المريض', 'Lien avec le compte du patient', 'Patient account link')}</p>
            {opened.link_status === 'active' && <p className="mt-1 text-emerald-700">{pick('مرتبط: تصل المريض إشعارات مواعيده.', 'Lié : le patient reçoit les notifications de ses rendez-vous.', 'Linked: the patient receives appointment notifications.')}</p>}
            {opened.link_status === 'pending' && <p className="mt-1 text-amber-700">{pick('بانتظار موافقة المريض.', 'En attente de l’accord du patient.', 'Waiting for the patient to accept.')}</p>}
            {(opened.link_status === 'declined' || opened.link_status === 'revoked') && <p className="mt-1 text-rose-700">{pick('رفض المريض الربط أو سحبه.', 'Le patient a refusé ou retiré le lien.', 'The patient declined or withdrew the link.')}</p>}
            {(opened.link_status === 'active' || opened.link_status === 'pending') ? (
              <button type="button" disabled={busy} onClick={() => void link('remove')} className={`${secondary} mt-3`}>{pick('إلغاء الربط', 'Supprimer le lien', 'Remove link')}</button>
            ) : (
              <form className="mt-3 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void link('request'); }}>
                <input dir="ltr" required value={code} onChange={(e) => setCode(e.target.value)} placeholder="DZ-XXXXXXXXXXXX" className={`${field} mt-0 w-auto flex-1`} aria-label={pick('كود حساب المريض', 'Code du compte patient', 'Patient account code')} />
                <button disabled={busy} className={primary}>{pick('طلب الربط', 'Demander le lien', 'Request link')}</button>
              </form>
            )}
            <p className="mt-2 text-xs leading-6 text-slate-500">{pick('لا يرى المريض إلا أوقات مواعيده، ولا يصله ملفك ولا ملاحظاتك.', 'Le patient ne voit que les horaires ; ni le dossier ni vos notes.', 'The patient only sees appointment times, never the file or your notes.')}</p>
          </div>
          <h4 className="font-black text-brand-deep">{pick('آخر المواعيد', 'Derniers rendez-vous', 'Recent appointments')}</h4>
          {opened.visits.length === 0
            ? <p className="text-sm text-slate-500">{pick('لا توجد مواعيد بعد.', 'Aucun rendez-vous.', 'No appointments yet.')}</p>
            : <ul className="divide-y divide-slate-100 text-sm">
                {opened.visits.map((visit) => (
                  <li key={visit.id} className="flex items-center justify-between gap-3 py-2">
                    <span dir="ltr">{new Date(visit.starts_at).toLocaleString()}</span>
                    <span className="flex-1 truncate text-slate-500">{visit.reason}</span>
                    <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold">{statusText(visit.status, pick)}</span>
                  </li>
                ))}
              </ul>}
        </article>
      )}

      <div className={card}>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void load(search); }}>
          <input className={`${field} mt-0`} value={search} onChange={(e) => setSearch(e.target.value)} maxLength={120}
            placeholder={pick('ابحث بالاسم أو الهاتف', 'Rechercher par nom ou téléphone', 'Search by name or phone')} aria-label={pick('بحث', 'Recherche', 'Search')} />
          <button disabled={busy} className={secondary}>{pick('بحث', 'Chercher', 'Search')}</button>
        </form>
        {list && list.patients.length === 0 ? (
          <p className="mt-4 rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-500">
            {list.total === 0 ? pick('لا يوجد مرضى بعد. أضف مريضك الأول.', 'Aucun patient. Ajoutez votre premier patient.', 'No patients yet. Add your first patient.') : pick('لا نتائج مطابقة.', 'Aucun résultat.', 'No matches.')}
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100">
            {list?.patients.map((patient) => (
              <li key={patient.id}>
                <button type="button" onClick={() => void open(patient.id)} className="focus-ring flex w-full items-center justify-between gap-3 py-3 text-start">
                  <span className="font-bold text-slate-800">{patient.full_name}</span>
                  <span className="text-sm text-slate-500">#{patient.file_number}{patient.phone ? ` · ${patient.phone}` : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

type OwnAppointment = { id: string; patient_id: string; patient: string; file_number: number; starts_at: string; duration_minutes: number; reason: string; status: string };

const localDay = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const shiftDay = (day: string, by: number) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + by); return localDay(d); };

/** The doctor's own agenda: appointments the doctor writes for their own patients. */
export function DoctorOwnAppointments() {
  const pick = usePick();
  const { busy, error, message, call } = useRpc();
  const [day, setDay] = useState(() => localDay(new Date()));
  const [data, setData] = useState<{ patients: { id: string; file_number: number; full_name: string }[]; appointments: OwnAppointment[] } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState({ patient_id: '', date: day, time: '09:00', duration: '30', reason: '' });

  const load = useCallback(async (target: string) => {
    // The server works in whole days; the window is widened by one day each side and filtered locally.
    const result = await call<{ patients: { id: string; file_number: number; full_name: string }[]; appointments: OwnAppointment[] }>(
      'get_my_own_appointments', { p_from: shiftDay(target, -1), p_to: shiftDay(target, 1) });
    if (result) setData(result);
  }, [call]);

  useEffect(() => { void load(day); }, [day, load]);

  const dayList = useMemo(() => (data?.appointments ?? []).filter((item) => localDay(new Date(item.starts_at)) === day), [data, day]);

  const reset = () => { setEditing(null); setForm({ patient_id: '', date: day, time: '09:00', duration: '30', reason: '' }); };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!form.patient_id) return;
    const id = await call<string>('save_my_own_appointment', {
      p_id: editing, p_patient_id: form.patient_id, p_starts_at: new Date(`${form.date}T${form.time}`).toISOString(),
      p_duration: Number(form.duration), p_reason: form.reason,
    }, pick('حُفظ الموعد.', 'Rendez-vous enregistré.', 'Appointment saved.'));
    if (!id) return;
    reset();
    if (form.date !== day) setDay(form.date); else await load(day);
  };

  const setStatus = async (id: string, status: string) => {
    await call<null>('set_my_own_appointment_status', { p_id: id, p_status: status });
    await load(day);
  };

  const edit = (item: OwnAppointment) => {
    const start = new Date(item.starts_at);
    setEditing(item.id);
    setForm({ patient_id: item.patient_id, date: localDay(start), time: `${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`, duration: String(item.duration_minutes), reason: item.reason });
  };

  const actions: [string, string, string, string][] = [
    ['confirmed', 'تأكيد', 'Confirmer', 'Confirm'], ['arrived', 'وصل', 'Arrivé', 'Arrived'], ['completed', 'انتهى', 'Terminé', 'Done'],
    ['no_show', 'لم يحضر', 'Absent', 'No-show'], ['canceled', 'إلغاء', 'Annuler', 'Cancel'],
  ];

  return (
    <section className="space-y-4">
      <h2 className="text-2xl font-black text-brand-deep">{pick('مواعيدي الخاصة', 'Mes rendez-vous', 'My appointments')}</h2>
      {error && <Notice>{error}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}

      <form onSubmit={submit} className={`${card} space-y-3`}>
        <h3 className="font-black text-brand-deep">{editing ? pick('تعديل الموعد', 'Modifier le rendez-vous', 'Edit appointment') : pick('موعد جديد', 'Nouveau rendez-vous', 'New appointment')}</h3>
        {data && data.patients.length === 0 && (
          <Notice kind="info">{pick('أضف مريضاً أولاً من تبويب «مرضاي».', 'Ajoutez d’abord un patient dans « Mes patients ».', 'Add a patient first in “My patients”.')}</Notice>
        )}
        <div className="grid gap-3 sm:grid-cols-5">
          <label className="block text-sm font-bold text-slate-700 sm:col-span-2">{pick('المريض', 'Patient', 'Patient')}
            <select required className={field} value={form.patient_id} onChange={(e) => setForm({ ...form, patient_id: e.target.value })}>
              <option value="">—</option>
              {data?.patients.map((p) => <option key={p.id} value={p.id}>{p.full_name} (#{p.file_number})</option>)}
            </select>
          </label>
          <label className="block text-sm font-bold text-slate-700">{pick('التاريخ', 'Date', 'Date')}
            <input required type="date" className={field} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          </label>
          <label className="block text-sm font-bold text-slate-700">{pick('الساعة', 'Heure', 'Time')}
            <input required type="time" dir="ltr" className={field} value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} />
          </label>
          <label className="block text-sm font-bold text-slate-700">{pick('المدة (د)', 'Durée (min)', 'Minutes')}
            <select className={field} value={form.duration} onChange={(e) => setForm({ ...form, duration: e.target.value })}>
              {[15, 20, 30, 45, 60, 90].map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
        </div>
        <label className="block text-sm font-bold text-slate-700">{pick('سبب الزيارة', 'Motif', 'Reason')}
          <input className={field} maxLength={300} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
        </label>
        <div className="flex flex-wrap gap-3">
          <button disabled={busy || !form.patient_id} className={primary}>{pick('حفظ الموعد', 'Enregistrer', 'Save')}</button>
          {editing && <button type="button" className={secondary} onClick={reset}>{pick('إلغاء التعديل', 'Annuler', 'Cancel edit')}</button>}
        </div>
      </form>

      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button type="button" className={secondary} onClick={() => setDay(shiftDay(day, -1))} aria-label={pick('اليوم السابق', 'Jour précédent', 'Previous day')}>‹</button>
            <input type="date" className={`${field} mt-0 w-auto`} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label={pick('اليوم', 'Jour', 'Day')} />
            <button type="button" className={secondary} onClick={() => setDay(shiftDay(day, 1))} aria-label={pick('اليوم التالي', 'Jour suivant', 'Next day')}>›</button>
          </div>
          <button type="button" className={secondary} onClick={() => setDay(localDay(new Date()))}>{pick('اليوم', 'Aujourd’hui', 'Today')}</button>
        </div>
        {dayList.length === 0 ? (
          <p className="mt-4 rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-500">{pick('لا توجد مواعيد في هذا اليوم.', 'Aucun rendez-vous ce jour.', 'No appointments on this day.')}</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100">
            {dayList.map((item) => {
              const start = new Date(item.starts_at);
              return (
                <li key={item.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                  <span className="font-black text-brand-deep" dir="ltr">{String(start.getHours()).padStart(2, '0')}:{String(start.getMinutes()).padStart(2, '0')}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold text-slate-800">{item.patient} <span className="font-normal text-slate-400">#{item.file_number}</span></span>
                    <span className="block truncate text-slate-500">{item.reason || `${item.duration_minutes} ${pick('دقيقة', 'min', 'min')}`}</span>
                  </span>
                  <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold">{statusText(item.status, pick)}</span>
                  <span className="flex flex-wrap gap-1">
                    <button type="button" className="rounded-full border border-slate-200 px-3 py-1 text-xs font-bold text-brand-dark" onClick={() => edit(item)}>{pick('تعديل', 'Modifier', 'Edit')}</button>
                    {actions.filter(([status]) => status !== item.status).map(([status, ar, fr, en]) => (
                      <button key={status} type="button" disabled={busy} className="rounded-full border border-slate-200 px-3 py-1 text-xs font-bold text-slate-600 disabled:opacity-60" onClick={() => void setStatus(item.id, status)}>{pick(ar, fr, en)}</button>
                    ))}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
