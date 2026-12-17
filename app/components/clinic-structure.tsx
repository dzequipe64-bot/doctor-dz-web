'use client';

import { useFacilityLocale } from '@/lib/facility-i18n';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { facilityRequest, type ClinicDepartment, type ClinicDoctor, type ClinicStructure } from '@/lib/facility';
import { Notice, SignInPrompt } from '../phase2-ui';

const card = 'rounded-[24px] border border-slate-100 bg-white p-6 shadow-sm';
const input = 'mt-1 w-full rounded-2xl border border-slate-200 px-4 py-3 font-normal';
const primary = 'focus-ring min-h-11 rounded-full bg-brand-dark px-6 font-bold text-white disabled:opacity-60';
const suggestions = ['الطب العام', 'أمراض القلب', 'طب الأطفال', 'أمراض النساء', 'طب العيون', 'الأمراض الجلدية', 'جراحة العظام', 'الطب الداخلي', 'الجراحة', 'الأنف والأذن والحنجرة'];
const weekdays = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

/** Loads the clinic structure and runs one save at a time. Permissions are enforced by the server. */
function useStructure() {
  const { t } = useFacilityLocale();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [data, setData] = useState<ClinicStructure | null>(null);

  const load = useCallback(async (current: User) => {
    const result = await facilityRequest<{ structure: ClinicStructure }>(current, { action: 'clinic-structure' });
    setData(result.structure);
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
      if (next) await load(next).catch((caught) => setError(caught instanceof Error ? caught.message : t('تعذر تحميل ملف العيادة.')));
      setLoading(false);
    });
  }, [load]);

  const save = async (payload: Record<string, unknown>) => {
    if (!user) return false;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await facilityRequest(user, payload);
      await load(user);
      setMessage(t('تم الحفظ.'));
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('تعذر حفظ التغييرات.'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const canWrite = Boolean(data?.can_manage && data.has_access);
  const status = (
    <>
      {loading && <p className="py-10 text-center text-slate-500">{t('جارٍ التحميل…')}</p>}
      {!loading && !user && <SignInPrompt message={t('سجّل الدخول بحساب العيادة لمتابعة الملف.')} />}
      {error && <Notice>{error}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}
      {data && data.can_manage && !data.has_access && <Notice>{t('التجربة أو الاشتراك غير ساريين، والبيانات أدناه للقراءة فقط وهي محفوظة بالكامل.')}</Notice>}
    </>
  );
  return { data, busy, canWrite, save, status };
}

const emptyDepartment = { id: '', name: '', description: '', working_hours: '', active: true };

export function ClinicDepartments() {
  const { t } = useFacilityLocale();
  const { data, busy, canWrite, save, status } = useStructure();
  const [form, setForm] = useState(emptyDepartment);
  const edit = (item: ClinicDepartment) => setForm({ id: item.id, name: item.name, description: item.description, working_hours: item.working_hours, active: item.status === 'active' });

  return (
    <main className="space-y-5">
      <h1 className="text-3xl font-black text-brand-deep">{t('الأقسام الطبية')}</h1>
      {status}
      {data && canWrite && (
        <form className={`${card} space-y-3`} onSubmit={async (event) => {
          event.preventDefault();
          if (await save({ action: 'clinic-save-department', ...form })) setForm(emptyDepartment);
        }}>
          <h2 className="text-lg font-black text-brand-deep">{t(form.id ? 'تعديل القسم' : 'إضافة قسم')}</h2>
          <label className="block text-sm font-bold text-slate-700">{t('اسم القسم')}
            <input required minLength={2} maxLength={100} list="department-suggestions" className={input} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <datalist id="department-suggestions">{suggestions.map((name) => <option key={name} value={t(name)} />)}</datalist>
          </label>
          <label className="block text-sm font-bold text-slate-700">{t('الوصف')}
            <textarea rows={2} maxLength={500} className={input} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </label>
          <label className="block text-sm font-bold text-slate-700">{t('ساعات العمل')}
            <input maxLength={300} className={input} value={form.working_hours} onChange={(e) => setForm({ ...form, working_hours: e.target.value })} />
          </label>
          <label className="flex items-center gap-2 text-sm font-bold text-slate-700">
            <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> {t('القسم نشط')}
          </label>
          <div className="flex gap-2">
            <button disabled={busy} className={primary}>{t('حفظ')}</button>
            {form.id && <button type="button" onClick={() => setForm(emptyDepartment)} className="focus-ring min-h-11 rounded-full border border-slate-200 px-5 font-bold text-slate-600">{t('إلغاء')}</button>}
          </div>
        </form>
      )}
      {data && (data.departments.length === 0 ? (
        <p className={`${card} text-sm text-slate-500`}>{t('لا توجد أقسام بعد.')}</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {data.departments.map((item) => (
            <li key={item.id} className={card}>
              <p className="text-lg font-black text-brand-deep">{item.name}</p>
              <p className="mt-1 text-sm text-slate-600">{item.description}</p>
              <p className="mt-1 text-sm text-slate-500">{item.working_hours}</p>
              <p className="mt-2 text-sm font-bold text-slate-700">{t('الأطباء')}: {item.doctor_count}{item.status === 'inactive' ? ` · ${t('غير نشط')}` : ''}</p>
              {canWrite && <button type="button" onClick={() => edit(item)} className="mt-3 text-sm font-bold text-brand-dark underline">{t('تعديل')}</button>}
            </li>
          ))}
        </ul>
      ))}
    </main>
  );
}

function DoctorCard({ doctor, departments, canWrite, busy, save }: {
  doctor: ClinicDoctor; departments: ClinicDepartment[]; canWrite: boolean; busy: boolean;
  save: (payload: Record<string, unknown>) => Promise<boolean>;
}) {
  const { t } = useFacilityLocale();
  const [department, setDepartment] = useState(doctor.department_id ?? '');
  const [specialty, setSpecialty] = useState(doctor.specialty);
  const [minutes, setMinutes] = useState(doctor.consultation_minutes);
  const [active, setActive] = useState(doctor.status === 'active');
  const [days, setDays] = useState(() => weekdays.map((_, weekday) => {
    const slot = doctor.schedule.find((item) => item.weekday === weekday);
    return { on: Boolean(slot), starts: slot?.starts ?? '08:00', ends: slot?.ends ?? '16:00' };
  }));
  const change = (index: number, patch: Partial<(typeof days)[number]>) =>
    setDays(days.map((day, i) => (i === index ? { ...day, ...patch } : day)));

  return (
    <li className={card}>
      <form onSubmit={(event) => {
        event.preventDefault();
        void save({
          action: 'clinic-save-doctor', member_id: doctor.member_id, department_id: department, specialty,
          consultation_minutes: minutes, active,
          schedule: days.flatMap((day, weekday) => (day.on ? [{ weekday, starts: day.starts, ends: day.ends }] : [])),
        });
      }}>
        <p className="text-lg font-black text-brand-deep">{doctor.name}</p>
        {doctor.email && <p className="text-sm text-slate-500" dir="ltr">{doctor.email}</p>}
        <fieldset disabled={!canWrite || busy} className="mt-3 space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block text-sm font-bold text-slate-700">{t('القسم')}
              <select className={input} value={department} onChange={(e) => setDepartment(e.target.value)}>
                <option value="">{t('بدون قسم')}</option>
                {departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <label className="block text-sm font-bold text-slate-700">{t('التخصص')}
              <input maxLength={100} className={input} value={specialty} onChange={(e) => setSpecialty(e.target.value)} />
            </label>
            <label className="block text-sm font-bold text-slate-700">{t('مدة الاستشارة (دقيقة)')}
              <select className={input} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                {[15, 20, 30, 45, 60].map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
          </div>
          <div>
            <p className="text-sm font-bold text-slate-700">{t('ساعات العمل')}</p>
            {days.map((day, index) => (
              <div key={weekdays[index]} className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                <label className="flex w-28 items-center gap-2 font-bold text-slate-600">
                  <input type="checkbox" checked={day.on} onChange={(e) => change(index, { on: e.target.checked })} /> {t(weekdays[index])}
                </label>
                {day.on && (
                  <>
                    <input type="time" required value={day.starts} onChange={(e) => change(index, { starts: e.target.value })} className="rounded-xl border border-slate-200 px-2 py-1" aria-label={`${t(weekdays[index])} ${t('من')}`} />
                    <input type="time" required value={day.ends} onChange={(e) => change(index, { ends: e.target.value })} className="rounded-xl border border-slate-200 px-2 py-1" aria-label={`${t(weekdays[index])} ${t('إلى')}`} />
                  </>
                )}
              </div>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm font-bold text-slate-700">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> {t('وصوله إلى العيادة مفعّل')}
          </label>
          {canWrite && <button className={primary}>{t('حفظ')}</button>}
        </fieldset>
      </form>
    </li>
  );
}

export function ClinicDoctors() {
  const { t } = useFacilityLocale();
  const { data, busy, canWrite, save, status } = useStructure();

  return (
    <main className="space-y-5">
      <h1 className="text-3xl font-black text-brand-deep">{t('الأطباء')}</h1>
      {status}
      {data && (
        <>
          <p className={`${card} text-sm leading-7 text-slate-600`}>
            {t('يُضاف الطبيب بدعوة يقبلها بحسابه الشخصي، فلا يُنشأ له حساب ثانٍ.')}{' '}
            <Link href="/clinic/team" className="font-bold text-brand-dark underline">{t('دعوة طبيب')}</Link>
          </p>
          {data.doctors.length === 0 ? (
            <p className={`${card} text-sm text-slate-500`}>{t('لم يقبل أي طبيب الدعوة بعد.')}</p>
          ) : (
            <ul className="space-y-4">
              {data.doctors.map((doctor) => (
                <DoctorCard key={doctor.member_id} doctor={doctor} departments={data.departments} canWrite={canWrite} busy={busy} save={save} />
              ))}
            </ul>
          )}
        </>
      )}
    </main>
  );
}
