'use client';

import { useFacilityLocale } from '@/lib/facility-i18n';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { facilityRequest, formatDate, type EmergencyBoard, type EmergencyCase, type HospitalStructure } from '@/lib/facility';
import { Notice, SignInPrompt } from '../phase2-ui';

const input = 'mt-1 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 font-normal';
const teal = 'focus-ring min-h-11 rounded-full bg-[#0f766e] px-6 font-bold text-white disabled:opacity-60';
const ghost = 'focus-ring min-h-9 rounded-full border border-teal-200 px-4 text-sm font-bold text-[#0f766e] disabled:opacity-60';
const levels: Record<number, { label: string; tone: string }> = {
  1: { label: 'حرجة فوراً', tone: 'bg-red-100 text-red-800 border-red-300' },
  2: { label: 'طارئة جداً', tone: 'bg-orange-100 text-orange-800 border-orange-300' },
  3: { label: 'عاجلة', tone: 'bg-yellow-100 text-yellow-800 border-yellow-300' },
  4: { label: 'أقل استعجالاً', tone: 'bg-emerald-100 text-emerald-800 border-emerald-300' },
  5: { label: 'غير عاجلة', tone: 'bg-sky-100 text-sky-800 border-sky-300' },
};
const outcomes: Record<string, string> = { discharged: 'خرج بعد العلاج', admitted: 'تم استشفاؤه', referred: 'أُحيل إلى مؤسسة أخرى', left: 'غادر دون إكمال العلاج' };
const empty = { patient_name: '', age_years: '', sex: '', phone: '', complaint: '', triage_level: '3' };

/** Emergency department queue: register, triage, start care, and close with an outcome or admit to a bed. */
export function HospitalEmergency() {
  const { t } = useFacilityLocale();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [view, setView] = useState<'active' | 'closed'>('active');
  const [data, setData] = useState<EmergencyBoard | null>(null);
  const [beds, setBeds] = useState<{ id: string; label: string }[]>([]);
  const [form, setForm] = useState(empty);
  const [showForm, setShowForm] = useState(false);
  const [doctor, setDoctor] = useState<Record<string, string>>({});
  const [bed, setBed] = useState<Record<string, string>>({});
  const [note, setNote] = useState<Record<string, string>>({});

  const load = useCallback(async (current: User, mode: 'active' | 'closed') => {
    try {
      const list = await facilityRequest<{ emergency: EmergencyBoard }>(current, { action: 'hospital-er-list', view: mode });
      setData(list.emergency);
      const structure = await facilityRequest<{ structure: HospitalStructure }>(current, { action: 'hospital-structure' }).catch(() => null);
      setBeds((structure?.structure.wards ?? []).filter((ward) => ward.status === 'active').flatMap((ward) => ward.rooms.filter((room) => room.status === 'active')
        .flatMap((room) => room.beds.filter((item) => item.status === 'available').map((item) => ({ id: item.id, label: `${ward.name} / ${room.name} / ${item.label}` })))));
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

  const register = async (event: FormEvent) => {
    event.preventDefault();
    if (await act({ action: 'hospital-er-register', ...form }, t('سُجّلت الحالة في الاستعجالات.'))) {
      setForm(empty);
      setShowForm(false);
    }
  };

  const bedOptions = useMemo(() => beds.map((item) => <option key={item.id} value={item.id}>{item.label}</option>), [beds]);

  return (
    <main className="space-y-4">
      <h1 className="text-3xl font-black text-[#053b37]">{t('الاستعجالات')}</h1>
      {loading && <p className="py-10 text-center text-slate-500">{t('جارٍ التحميل…')}</p>}
      {!loading && !user && <SignInPrompt message={t('سجّل الدخول بحساب المستشفى لمتابعة الملف.')} />}
      {error && <Notice>{error}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}

      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-[20px] border border-teal-100 bg-white p-4 shadow-sm"><p className="text-3xl font-black text-amber-700">{data.waiting}</p><p className="text-sm text-slate-500">{t('في الانتظار')}</p></div>
            <div className="rounded-[20px] border border-teal-100 bg-white p-4 shadow-sm"><p className="text-3xl font-black text-[#0f766e]">{data.in_care}</p><p className="text-sm text-slate-500">{t('قيد العلاج')}</p></div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(['active', 'closed'] as const).map((key) => (
              <button key={key} type="button" onClick={() => { setView(key); setData(null); }}
                className={`focus-ring min-h-10 rounded-full px-5 text-sm font-bold ${view === key ? 'bg-[#0f766e] text-white' : 'border border-teal-200 text-[#0f766e]'}`}>
                {t(key === 'active' ? 'قائمة الانتظار' : 'الحالات المغلقة')}
              </button>
            ))}
            {view === 'active' && <button type="button" className={`${teal} ms-auto`} onClick={() => setShowForm(!showForm)}>{t(showForm ? 'إغلاق' : 'تسجيل حالة جديدة')}</button>}
          </div>

          {showForm && (
            <form onSubmit={register} className="space-y-3 rounded-[24px] border border-teal-100 bg-white p-5 shadow-sm">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm font-bold text-slate-700">{t('اسم المريض')}
                  <input required minLength={2} maxLength={120} className={input} value={form.patient_name} onChange={(e) => setForm({ ...form, patient_name: e.target.value })} /></label>
                <label className="text-sm font-bold text-slate-700">{t('العمر (سنوات)')}
                  <input type="number" min={0} max={130} inputMode="numeric" className={input} value={form.age_years} onChange={(e) => setForm({ ...form, age_years: e.target.value })} /></label>
                <label className="text-sm font-bold text-slate-700">{t('الجنس')}
                  <select className={input} value={form.sex} onChange={(e) => setForm({ ...form, sex: e.target.value })}>
                    <option value="">{t('غير محدد')}</option><option value="male">{t('ذكر')}</option><option value="female">{t('أنثى')}</option>
                  </select></label>
                <label className="text-sm font-bold text-slate-700">{t('الهاتف')}
                  <input maxLength={32} inputMode="tel" className={input} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
                <label className="text-sm font-bold text-slate-700 sm:col-span-2">{t('الشكوى')}
                  <input maxLength={500} className={input} value={form.complaint} onChange={(e) => setForm({ ...form, complaint: e.target.value })} /></label>
                <label className="text-sm font-bold text-slate-700">{t('درجة الفرز')}
                  <select className={input} value={form.triage_level} onChange={(e) => setForm({ ...form, triage_level: e.target.value })}>
                    {Object.entries(levels).map(([value, item]) => <option key={value} value={value}>{value} - {t(item.label)}</option>)}
                  </select></label>
              </div>
              <button disabled={busy} className={teal}>{t('تسجيل')}</button>
            </form>
          )}

          {data.items.length === 0 && (
            <p className="rounded-[24px] border border-dashed border-teal-200 bg-white p-8 text-center text-sm text-slate-500">
              {t(view === 'active' ? 'لا توجد حالات في الاستعجالات الآن.' : 'لا توجد حالات مغلقة.')}
            </p>
          )}

          {data.items.map((item: EmergencyCase) => (
            <article key={item.id} className={`rounded-[24px] border bg-white p-5 shadow-sm ${view === 'active' ? levels[item.triage_level].tone.split(' ')[2] : 'border-teal-100'}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-black text-[#053b37]">{item.patient_name}</h2>
                  <p className="text-sm text-slate-500">
                    {item.age_years !== null ? `${item.age_years} ${t('سنة')} · ` : ''}{item.sex ? `${t(item.sex === 'male' ? 'ذكر' : 'أنثى')} · ` : ''}{item.phone}
                  </p>
                </div>
                <span className={`rounded-full border px-3 py-1 text-xs font-bold ${levels[item.triage_level].tone}`}>{item.triage_level} - {t(levels[item.triage_level].label)}</span>
              </div>
              <dl className="mt-3 grid gap-2 text-sm text-slate-700 sm:grid-cols-2">
                {item.complaint && <div className="sm:col-span-2"><dt className="font-bold">{t('الشكوى')}</dt><dd>{item.complaint}</dd></div>}
                <div><dt className="font-bold">{t('وقت الوصول')}</dt><dd>{formatDate(item.arrived_at)}</dd></div>
                {item.assigned_doctor && <div><dt className="font-bold">{t('الطبيب')}</dt><dd>{item.assigned_doctor}</dd></div>}
                {item.outcome && <div><dt className="font-bold">{t('النتيجة')}</dt><dd>{t(outcomes[item.outcome] ?? item.outcome)}</dd></div>}
                {item.note && <div className="sm:col-span-2"><dt className="font-bold">{t('ملاحظة')}</dt><dd>{item.note}</dd></div>}
              </dl>

              {view === 'active' && (
                <div className="mt-4 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <select aria-label={t('درجة الفرز')} className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm" value={item.triage_level} disabled={busy}
                      onChange={(e) => void act({ action: 'hospital-er-update', id: item.id, operation: 'triage', level: Number(e.target.value) }, t('حُدّثت درجة الفرز.'))}>
                      {Object.entries(levels).map(([value, level]) => <option key={value} value={value}>{value} - {t(level.label)}</option>)}
                    </select>
                    {item.status === 'waiting' && (
                      <>
                        <input maxLength={120} placeholder={t('الطبيب المعالج')} aria-label={t('الطبيب المعالج')} value={doctor[item.id] ?? ''}
                          onChange={(e) => setDoctor({ ...doctor, [item.id]: e.target.value })} className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm" />
                        <button type="button" disabled={busy} className={ghost}
                          onClick={() => void act({ action: 'hospital-er-update', id: item.id, operation: 'start', value: doctor[item.id] ?? '' }, t('بدأ العلاج.'))}>{t('بدء العلاج')}</button>
                      </>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input maxLength={1000} placeholder={t('ملاحظة الإغلاق')} aria-label={t('ملاحظة الإغلاق')} value={note[item.id] ?? ''}
                      onChange={(e) => setNote({ ...note, [item.id]: e.target.value })} className="min-w-48 flex-1 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm" />
                    {(['discharged', 'referred', 'left'] as const).map((key) => (
                      <button key={key} type="button" disabled={busy} className={ghost}
                        onClick={() => void act({ action: 'hospital-er-update', id: item.id, operation: 'close', value: key, note: note[item.id] ?? '' }, t('أُغلقت الحالة.'))}>{t(outcomes[key])}</button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select aria-label={t('السرير')} className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm" value={bed[item.id] ?? ''}
                      onChange={(e) => setBed({ ...bed, [item.id]: e.target.value })}>
                      <option value="">{t('بدون سرير حالياً')}</option>{bedOptions}
                    </select>
                    <button type="button" disabled={busy} className={teal}
                      onClick={() => void act({ action: 'hospital-er-admit', id: item.id, bed_id: bed[item.id] ?? '' }, t('حُوّلت الحالة إلى استشفاء.'))}>{t('استشفاء المريض')}</button>
                  </div>
                </div>
              )}
            </article>
          ))}
        </>
      )}
    </main>
  );
}
