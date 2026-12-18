'use client';

import { useFacilityLocale } from '@/lib/facility-i18n';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { bedStatusLabels, facilityRequest, wardKindLabels, type HospitalStructure } from '@/lib/facility';
import { Notice, SignInPrompt } from '../phase2-ui';

const input = 'mt-1 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 font-normal';
const teal = 'focus-ring min-h-11 rounded-full bg-[#0f766e] px-6 font-bold text-white disabled:opacity-60';
const ghost = 'focus-ring min-h-9 rounded-full border border-teal-200 px-4 text-sm font-bold text-[#0f766e] disabled:opacity-60';
const chip: Record<string, string> = {
  available: 'bg-emerald-100 text-emerald-800 border-emerald-200', occupied: 'bg-rose-100 text-rose-800 border-rose-200',
  cleaning: 'bg-amber-100 text-amber-800 border-amber-200', maintenance: 'bg-slate-200 text-slate-700 border-slate-300',
  out_of_service: 'bg-slate-100 text-slate-500 border-slate-200',
};

function Summary({ summary }: { summary: HospitalStructure['summary'] }) {
  const { t } = useFacilityLocale();
  const items: [string, number, string][] = [
    ['إجمالي الأسرّة', summary.beds, 'text-[#053b37]'], ['شاغرة', summary.available, 'text-emerald-700'], ['مشغولة', summary.occupied, 'text-rose-700'],
    ['قيد التنظيف', summary.cleaning, 'text-amber-700'], ['غير متاحة', summary.unavailable, 'text-slate-600'],
  ];
  return (
    <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-5">
      {items.map(([label, value, tone]) => (
        <div key={label} className="rounded-[20px] border border-teal-100 bg-white p-4 shadow-sm">
          <p className={`text-3xl font-black ${tone}`}>{value}</p>
          <p className="text-sm text-slate-500">{t(label)}</p>
        </div>
      ))}
    </div>
  );
}

/** Hospital structure. mode "structure" edits wards and rooms; mode "board" shows and updates bed status. */
export function HospitalBeds({ mode }: { mode: 'structure' | 'board' }) {
  const { t } = useFacilityLocale();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [data, setData] = useState<HospitalStructure | null>(null);
  const [ward, setWard] = useState({ name: '', kind: 'general', description: '' });
  const [room, setRoom] = useState<Record<string, { name: string; floor: string }>>({});
  const [count, setCount] = useState<Record<string, string>>({});

  const load = useCallback(async (current: User) => {
    try {
      const result = await facilityRequest<{ structure: HospitalStructure }>(current, { action: 'hospital-structure' });
      setData(result.structure);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('تعذر تنفيذ العملية.'));
    }
  }, []);

  useEffect(() => {
    const app = getFirebaseApp();
    if (!app) { setLoading(false); return; }
    return onAuthStateChanged(getAuth(app), async (next) => {
      setUser(next);
      if (next) await load(next);
      setLoading(false);
    });
  }, [load]);

  const act = async (payload: Record<string, unknown>, done: string) => {
    if (!user) return false;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await facilityRequest(user, payload);
      setMessage(done);
      await load(user);
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('تعذر تنفيذ العملية.'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const addWard = async (event: FormEvent) => {
    event.preventDefault();
    if (await act({ action: 'hospital-save-ward', ...ward, active: true }, t('أُضيف الجناح.'))) setWard({ name: '', kind: 'general', description: '' });
  };

  const addRoom = async (wardId: string) => {
    const form = room[wardId];
    if (!form?.name?.trim()) return;
    if (await act({ action: 'hospital-save-room', ward_id: wardId, name: form.name, floor: form.floor ?? '', active: true }, t('أُضيفت الغرفة.'))) {
      setRoom({ ...room, [wardId]: { name: '', floor: '' } });
    }
  };

  const addBeds = async (roomId: string) => {
    const amount = Number(count[roomId] || 1);
    if (await act({ action: 'hospital-add-beds', room_id: roomId, count: amount }, t('أُضيفت الأسرّة.'))) setCount({ ...count, [roomId]: '' });
  };

  const title = mode === 'structure' ? 'المصالح والأجنحة' : 'الأسرّة والغرف';
  return (
    <main className="space-y-4">
      <h1 className="text-3xl font-black text-[#053b37]">{t(title)}</h1>
      {loading && <p className="py-10 text-center text-slate-500">{t('جارٍ التحميل…')}</p>}
      {!loading && !user && <SignInPrompt message={t('سجّل الدخول بحساب المستشفى لمتابعة الملف.')} />}
      {error && <Notice>{error}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}

      {data && (
        <>
          <Summary summary={data.summary} />
          {mode === 'structure' && data.can_manage && (
            <form onSubmit={addWard} className="space-y-3 rounded-[24px] border border-teal-100 bg-white p-5 shadow-sm">
              <h2 className="text-lg font-black text-[#053b37]">{t('إضافة جناح أو مصلحة')}</h2>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="text-sm font-bold text-slate-700 sm:col-span-1">{t('اسم الجناح')}
                  <input required minLength={2} maxLength={100} className={input} value={ward.name} onChange={(e) => setWard({ ...ward, name: e.target.value })} /></label>
                <label className="text-sm font-bold text-slate-700">{t('النوع')}
                  <select className={input} value={ward.kind} onChange={(e) => setWard({ ...ward, kind: e.target.value })}>
                    {Object.entries(wardKindLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
                  </select></label>
                <label className="text-sm font-bold text-slate-700">{t('وصف مختصر')}
                  <input maxLength={500} className={input} value={ward.description} onChange={(e) => setWard({ ...ward, description: e.target.value })} /></label>
              </div>
              <button disabled={busy} className={teal}>{t('إضافة')}</button>
            </form>
          )}

          {data.wards.length === 0 && (
            <p className="rounded-[24px] border border-dashed border-teal-200 bg-white p-8 text-center text-sm leading-7 text-slate-500">
              {t(data.can_manage ? 'لا توجد أجنحة بعد. أضف الجناح الأول من «المصالح والأجنحة».' : 'لا توجد أجنحة بعد.')}
            </p>
          )}

          {data.wards.map((item) => (
            <section key={item.id} className={`rounded-[24px] border border-teal-100 bg-white p-5 shadow-sm ${item.status === 'inactive' ? 'opacity-60' : ''}`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-xl font-black text-[#053b37]">{item.name}</h2>
                  <p className="text-sm text-slate-500">{t(wardKindLabels[item.kind] ?? item.kind)}{item.description ? ` · ${item.description}` : ''}</p>
                </div>
                {mode === 'structure' && data.can_manage && (
                  <button type="button" disabled={busy} className={ghost}
                    onClick={() => void act({ action: 'hospital-save-ward', id: item.id, name: item.name, kind: item.kind, description: item.description, active: item.status !== 'active' },
                      t(item.status === 'active' ? 'عُطّل الجناح.' : 'فُعّل الجناح.'))}>
                    {t(item.status === 'active' ? 'تعطيل الجناح' : 'تفعيل الجناح')}
                  </button>
                )}
              </div>

              <div className="mt-4 grid gap-4 lg:grid-cols-2">
                {item.rooms.map((roomItem) => (
                  <div key={roomItem.id} className={`rounded-2xl border border-slate-100 bg-teal-50/40 p-4 ${roomItem.status === 'inactive' ? 'opacity-60' : ''}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-black text-slate-800">{roomItem.name}{roomItem.floor ? <span className="font-normal text-slate-500"> · {t('الطابق')} {roomItem.floor}</span> : null}</p>
                      {mode === 'structure' && data.can_manage && (
                        <button type="button" disabled={busy} className={ghost}
                          onClick={() => void act({ action: 'hospital-save-room', id: roomItem.id, ward_id: item.id, name: roomItem.name, floor: roomItem.floor, active: roomItem.status !== 'active' },
                            t(roomItem.status === 'active' ? 'عُطّلت الغرفة.' : 'فُعّلت الغرفة.'))}>
                          {t(roomItem.status === 'active' ? 'تعطيل' : 'تفعيل')}
                        </button>
                      )}
                    </div>
                    <ul className="mt-3 flex flex-wrap gap-2">
                      {roomItem.beds.length === 0 && <li className="text-sm text-slate-500">{t('لا توجد أسرّة في هذه الغرفة.')}</li>}
                      {roomItem.beds.map((bed) => (
                        <li key={bed.id} className={`rounded-2xl border px-3 py-2 text-xs font-bold ${chip[bed.status]}`}>
                          <span className="block">{bed.label}</span>
                          {mode === 'board' && data.can_update_status ? (
                            <select aria-label={`${bed.label}`} disabled={busy} value={bed.status}
                              onChange={(e) => void act({ action: 'hospital-bed-status', bed_id: bed.id, status: e.target.value }, t('تحدّثت حالة السرير.'))}
                              className="mt-1 rounded-lg border border-white/60 bg-white/70 px-1 py-0.5 text-xs">
                              {Object.entries(bedStatusLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
                            </select>
                          ) : <span className="block font-normal">{t(bedStatusLabels[bed.status])}</span>}
                        </li>
                      ))}
                    </ul>
                    {mode === 'structure' && data.can_manage && (
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <input type="number" min={1} max={50} inputMode="numeric" value={count[roomItem.id] ?? ''} placeholder={t('العدد')}
                          onChange={(e) => setCount({ ...count, [roomItem.id]: e.target.value })} aria-label={t('عدد الأسرّة')}
                          className="w-24 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm" />
                        <button type="button" disabled={busy} className={ghost} onClick={() => void addBeds(roomItem.id)}>{t('إضافة أسرّة')}</button>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {mode === 'structure' && data.can_manage && (
                <div className="mt-4 flex flex-wrap items-end gap-2">
                  <label className="text-sm font-bold text-slate-700">{t('اسم الغرفة')}
                    <input maxLength={60} className={input} value={room[item.id]?.name ?? ''} onChange={(e) => setRoom({ ...room, [item.id]: { name: e.target.value, floor: room[item.id]?.floor ?? '' } })} /></label>
                  <label className="text-sm font-bold text-slate-700">{t('الطابق')}
                    <input maxLength={30} className={`${input} w-28`} value={room[item.id]?.floor ?? ''} onChange={(e) => setRoom({ ...room, [item.id]: { name: room[item.id]?.name ?? '', floor: e.target.value } })} /></label>
                  <button type="button" disabled={busy} className={teal} onClick={() => void addRoom(item.id)}>{t('إضافة غرفة')}</button>
                </div>
              )}
            </section>
          ))}
        </>
      )}
    </main>
  );
}
