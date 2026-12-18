'use client';

import { useFacilityLocale } from '@/lib/facility-i18n';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { facilityRequest, staffRoleLabels, type Roster, type RosterShift } from '@/lib/facility';
import { Notice, SignInPrompt } from '../phase2-ui';

const input = 'mt-1 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 font-normal';
const teal = 'focus-ring min-h-11 rounded-full bg-[#0f766e] px-6 font-bold text-white disabled:opacity-60';
const kinds: Record<string, { label: string; tone: string }> = {
  morning: { label: 'صباحية', tone: 'bg-amber-100 text-amber-800' },
  evening: { label: 'مسائية', tone: 'bg-sky-100 text-sky-800' },
  night: { label: 'ليلية', tone: 'bg-indigo-100 text-indigo-800' },
  oncall: { label: 'مناوبة 24 ساعة', tone: 'bg-rose-100 text-rose-800' },
};

const iso = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const addDays = (date: Date, days: number) => { const next = new Date(date); next.setDate(next.getDate() + days); return next; };

/** Weekly roster of hospital shifts and on-call duty. Managers assign staff; every staff member can read it. */
export function HospitalShifts() {
  const { t } = useFacilityLocale();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [week, setWeek] = useState(0);
  const [roster, setRoster] = useState<Roster | null>(null);
  const [form, setForm] = useState({ member_id: '', date: iso(new Date()), kind: 'morning', place: '', note: '' });

  const start = addDays(new Date(), week * 7);
  const days = Array.from({ length: 7 }, (_, index) => addDays(start, index));

  const load = useCallback(async (current: User, offset: number) => {
    try {
      const result = await facilityRequest<{ roster: Roster }>(current, { action: 'hospital-roster', from: iso(addDays(new Date(), offset * 7)), days: 7 });
      setRoster(result.roster);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('تعذر تنفيذ العملية.'));
    }
  }, []);

  useEffect(() => {
    const app = getFirebaseApp();
    if (!app) { setLoading(false); return; }
    return onAuthStateChanged(getAuth(app), async (next) => {
      setUser(next);
      if (next) await load(next, week);
      setLoading(false);
    });
  }, [load, week]);

  const act = async (payload: Record<string, unknown>, done: string) => {
    if (!user) return false;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await facilityRequest(user, payload);
      setMessage(done);
      await load(user, week);
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('تعذر تنفيذ العملية.'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    await act({ action: 'hospital-shift-save', ...form }, t('أُضيفت المناوبة.'));
  };

  const formatDay = (date: Date) => new Intl.DateTimeFormat('ar-DZ-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long' }).format(date);
  const shiftsOf = (date: Date): RosterShift[] => roster?.shifts.filter((item) => item.date === iso(date)) ?? [];

  return (
    <main className="space-y-4">
      <h1 className="text-3xl font-black text-[#053b37]">{t('المواعيد والمناوبات')}</h1>
      {loading && <p className="py-10 text-center text-slate-500">{t('جارٍ التحميل…')}</p>}
      {!loading && !user && <SignInPrompt message={t('سجّل الدخول بحساب المستشفى لمتابعة الملف.')} />}
      {error && <Notice>{error}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}

      {roster && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={week <= -4} onClick={() => { setWeek(week - 1); setRoster(null); }} className="focus-ring min-h-10 rounded-full border border-teal-200 px-5 text-sm font-bold text-[#0f766e] disabled:opacity-40">{t('الأسبوع السابق')}</button>
            <span className="text-sm font-bold text-slate-600">{formatDay(days[0])} ← {formatDay(days[6])}</span>
            <button type="button" disabled={week >= 12} onClick={() => { setWeek(week + 1); setRoster(null); }} className="focus-ring min-h-10 rounded-full border border-teal-200 px-5 text-sm font-bold text-[#0f766e] disabled:opacity-40">{t('الأسبوع التالي')}</button>
          </div>

          {roster.can_manage && (
            <form onSubmit={save} className="space-y-3 rounded-[24px] border border-teal-100 bg-white p-5 shadow-sm">
              <h2 className="text-lg font-black text-[#053b37]">{t('إضافة مناوبة')}</h2>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <label className="text-sm font-bold text-slate-700">{t('الموظف')}
                  <select required className={input} value={form.member_id} onChange={(e) => setForm({ ...form, member_id: e.target.value })}>
                    <option value="">{t('اختر الموظف')}</option>
                    {roster.members.map((item) => <option key={item.id} value={item.id}>{item.name} — {t(staffRoleLabels[item.role] ?? item.role)}</option>)}
                  </select></label>
                <label className="text-sm font-bold text-slate-700">{t('اليوم')}
                  <input required type="date" className={input} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></label>
                <label className="text-sm font-bold text-slate-700">{t('نوع المناوبة')}
                  <select className={input} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                    {Object.entries(kinds).map(([value, item]) => <option key={value} value={value}>{t(item.label)}</option>)}
                  </select></label>
                <label className="text-sm font-bold text-slate-700">{t('المكان أو المصلحة')}
                  <input maxLength={80} className={input} value={form.place} onChange={(e) => setForm({ ...form, place: e.target.value })} /></label>
                <label className="text-sm font-bold text-slate-700 lg:col-span-2">{t('ملاحظة')}
                  <input maxLength={300} className={input} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
              </div>
              {roster.members.length === 0 && <p className="text-sm text-slate-500">{t('لا يوجد موظفون فعّالون. ادعُ الطاقم من صفحة «الفريق».')}</p>}
              <button disabled={busy} className={teal}>{t('إضافة')}</button>
            </form>
          )}

          <div className="space-y-3">
            {days.map((date) => {
              const items = shiftsOf(date);
              return (
                <section key={iso(date)} className="rounded-[20px] border border-teal-100 bg-white p-4 shadow-sm">
                  <h3 className="font-black text-[#053b37]">{formatDay(date)}</h3>
                  {items.length === 0 ? <p className="mt-1 text-sm text-slate-400">{t('لا توجد مناوبات.')}</p> : (
                    <ul className="mt-2 flex flex-wrap gap-2">
                      {items.map((item) => (
                        <li key={item.id} className={`rounded-2xl px-3 py-2 text-xs font-bold ${kinds[item.kind].tone} ${item.member_id === roster.my_member_id ? 'ring-2 ring-[#0f766e]' : ''}`}>
                          <span className="block">{t(kinds[item.kind].label)} · {item.name}</span>
                          <span className="block font-normal">{t(staffRoleLabels[item.role] ?? item.role)}{item.place ? ` · ${item.place}` : ''}{item.note ? ` · ${item.note}` : ''}</span>
                          {roster.can_manage && (
                            <button type="button" disabled={busy} className="mt-1 font-bold underline"
                              onClick={() => void act({ action: 'hospital-shift-delete', id: item.id }, t('حُذفت المناوبة.'))}>{t('حذف')}</button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        </>
      )}
    </main>
  );
}
