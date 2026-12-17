'use client';

import { useFacilityLocale } from '@/lib/facility-i18n';
import { useCallback, useEffect, useState } from 'react';
import { formatDate } from '@/lib/facility';
import { card, input, primary, secondary, useClinicRequest } from './clinic-common';

type StockItem = {
  id: string; name: string; kind: string; unit: string; quantity: number; min_quantity: number;
  expiry_date: string | null; active: boolean; low: boolean; expiring: boolean;
};
type Equipment = {
  id: string; name: string; code: string; location: string; status: string; next_maintenance: string | null; due: boolean;
  events: { id: string; note: string; created_at: string }[];
};
type Inventory = {
  has_access: boolean; can_manage: boolean; can_dispense: boolean; items: StockItem[]; equipment: Equipment[];
  movements: { id: string; item: string; delta: number; note: string; by: string; created_at: string }[];
};

const statuses: Record<string, string> = { working: 'يعمل', maintenance: 'في الصيانة', broken: 'معطّل', retired: 'خارج الخدمة' };
const kinds: Record<string, string> = { consumable: 'مستهلكات طبية', material: 'مستلزمات' };
const lineInput = 'rounded-xl border border-slate-200 px-3 py-2 text-sm';
const link = 'text-sm font-bold text-brand-dark underline disabled:opacity-50';
const badge = 'rounded-full px-3 py-1 text-xs font-bold';
const emptyItem = { id: '', name: '', kind: 'consumable', unit: '', quantity: '', min_quantity: '', expiry_date: '', active: true };
const emptyEquipment = { id: '', name: '', code: '', location: '', status: 'working', next_maintenance: '' };

export function ClinicInventory() {
  const { t } = useFacilityLocale();
  const { user, busy, request, status } = useClinicRequest();
  const [data, setData] = useState<Inventory | null>(null);
  const [tab, setTab] = useState<'stock' | 'equipment'>('stock');
  const [item, setItem] = useState<typeof emptyItem | null>(null);
  const [device, setDevice] = useState<typeof emptyEquipment | null>(null);
  const [move, setMove] = useState<{ id: string; quantity: string; note: string } | null>(null);
  const [event, setEvent] = useState<{ id: string; note: string } | null>(null);

  const load = useCallback(async () => {
    const result = await request<Inventory>({ action: 'clinic-inventory' });
    if (result) setData(result);
  }, [request]);

  useEffect(() => { if (user) void load(); }, [user, load]);

  const act = async (operation: string, payload: Record<string, unknown>) => {
    const saved = await request<string>({ action: 'clinic-inventory-action', operation, data: payload }, t('تم الحفظ.'));
    if (saved) await load();
    return saved;
  };
  const locked = busy || !data?.has_access;
  const low = data?.items.filter((entry) => entry.low).length ?? 0;
  const expiring = data?.items.filter((entry) => entry.expiring).length ?? 0;
  const due = data?.equipment.filter((entry) => entry.due).length ?? 0;

  const record = async (direction: 1 | -1) => {
    if (!move) return;
    const quantity = Number(move.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) return;
    if (await act('move', { id: move.id, delta: direction * quantity, note: move.note })) setMove(null);
  };

  return (
    <main className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-black text-brand-deep">{t('المعدات والمخزون')}</h1>
        <div className="flex gap-2">
          {(['stock', 'equipment'] as const).map((key) => (
            <button key={key} type="button" aria-pressed={tab === key} className={tab === key ? primary : secondary} onClick={() => setTab(key)}>
              {t(key === 'stock' ? 'المخزون' : 'الأجهزة')}
            </button>
          ))}
        </div>
      </div>
      {status}

      {data && (low > 0 || expiring > 0 || due > 0) && (
        <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-900">
          {t('مخزون منخفض')}: {low} · {t('صلاحية تنتهي خلال 30 يوماً')}: {expiring} · {t('صيانة مستحقة')}: {due}
        </p>
      )}

      {data && tab === 'stock' && (
        <>
          <section className={`${card} space-y-3`}>
            {data.can_manage && data.has_access && <button type="button" className={primary} onClick={() => setItem(emptyItem)}>{t('مادة جديدة')}</button>}
            {item && (
              <form className="grid gap-3 rounded-2xl bg-slate-50 p-4 sm:grid-cols-3" onSubmit={async (e) => {
                e.preventDefault();
                if (await act('save_item', item)) setItem(null);
              }}>
                <label className="text-sm font-bold">{t('الاسم')}<input required minLength={2} maxLength={150} className={input} value={item.name} onChange={(e) => setItem({ ...item, name: e.target.value })} /></label>
                <label className="text-sm font-bold">{t('النوع')}
                  <select className={input} value={item.kind} onChange={(e) => setItem({ ...item, kind: e.target.value })}>
                    {Object.entries(kinds).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
                  </select>
                </label>
                <label className="text-sm font-bold">{t('الوحدة')}<input maxLength={30} className={input} value={item.unit} onChange={(e) => setItem({ ...item, unit: e.target.value })} /></label>
                {!item.id && <label className="text-sm font-bold">{t('الكمية الأولية')}<input type="number" min={0} max={1000000} step={1} className={input} value={item.quantity} onChange={(e) => setItem({ ...item, quantity: e.target.value })} /></label>}
                <label className="text-sm font-bold">{t('حد التنبيه')}<input type="number" min={0} max={1000000} step={1} className={input} value={item.min_quantity} onChange={(e) => setItem({ ...item, min_quantity: e.target.value })} /></label>
                <label className="text-sm font-bold">{t('تاريخ انتهاء الصلاحية')}<input type="date" className={input} value={item.expiry_date} onChange={(e) => setItem({ ...item, expiry_date: e.target.value })} /></label>
                {item.id && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={item.active} onChange={(e) => setItem({ ...item, active: e.target.checked })} />{t('مفعّلة')}</label>}
                <div className="flex gap-2 sm:col-span-3">
                  <button disabled={locked} className={primary}>{t('حفظ')}</button>
                  <button type="button" className={secondary} onClick={() => setItem(null)}>{t('إغلاق')}</button>
                </div>
              </form>
            )}
            {data.items.length === 0 ? <p className="text-sm text-slate-500">{t('لا توجد مواد بعد.')}</p> : (
              <ul className="divide-y divide-slate-100">
                {data.items.map((entry) => (
                  <li key={entry.id} className={`space-y-2 py-3 text-sm ${entry.active ? '' : 'opacity-50'}`}>
                    <div className="flex flex-wrap items-center gap-3">
                      <span>
                        <span className="block font-bold text-slate-800">{entry.name}</span>
                        <span className="block text-slate-500">{t(kinds[entry.kind] ?? entry.kind)}{entry.expiry_date ? ` · ${t('تنتهي')} ${formatDate(entry.expiry_date)}` : ''}</span>
                      </span>
                      <span className="ms-auto text-lg font-black">{entry.quantity} {entry.unit}</span>
                      {entry.low && <span className={`${badge} bg-rose-100 text-rose-800`}>{t('مخزون منخفض')}</span>}
                      {entry.expiring && <span className={`${badge} bg-amber-100 text-amber-900`}>{t('قرب انتهاء الصلاحية')}</span>}
                      {data.can_dispense && data.has_access && <button type="button" className={link} onClick={() => setMove({ id: entry.id, quantity: '', note: '' })}>{t('حركة')}</button>}
                      {data.can_manage && <button type="button" className={link} onClick={() => setItem({
                        id: entry.id, name: entry.name, kind: entry.kind, unit: entry.unit, quantity: '',
                        min_quantity: String(entry.min_quantity), expiry_date: entry.expiry_date ?? '', active: entry.active,
                      })}>{t('تعديل')}</button>}
                    </div>
                    {move?.id === entry.id && (
                      <div className="flex flex-wrap items-center gap-2">
                        <input type="number" min={1} step={1} placeholder={t('الكمية')} aria-label={t('الكمية')} className={lineInput} value={move.quantity} onChange={(e) => setMove({ ...move, quantity: e.target.value })} />
                        <input maxLength={300} placeholder={t('الملاحظات')} aria-label={t('الملاحظات')} className={lineInput} value={move.note} onChange={(e) => setMove({ ...move, note: e.target.value })} />
                        {data.can_manage && <button type="button" disabled={locked} className={secondary} onClick={() => void record(1)}>{t('إدخال')}</button>}
                        <button type="button" disabled={locked} className={secondary} onClick={() => void record(-1)}>{t('إخراج')}</button>
                        <button type="button" className={link} onClick={() => setMove(null)}>{t('إغلاق')}</button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className={card}>
            <h2 className="text-lg font-black text-brand-deep">{t('سجل الحركات')}</h2>
            <ul className="mt-2 divide-y divide-slate-100 text-sm">
              {data.movements.map((row) => (
                <li key={row.id} className="flex flex-wrap gap-3 py-2">
                  <span className={`font-black ${row.delta > 0 ? 'text-emerald-700' : 'text-rose-700'}`} dir="ltr">{row.delta > 0 ? '+' : ''}{row.delta}</span>
                  <span className="font-bold">{row.item}</span>
                  <span className="text-slate-500">{[row.note, row.by].filter(Boolean).join(' · ')}</span>
                  <span className="ms-auto text-slate-500">{formatDate(row.created_at)}</span>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}

      {data && tab === 'equipment' && (
        <section className={`${card} space-y-3`}>
          {data.can_manage && data.has_access && <button type="button" className={primary} onClick={() => setDevice(emptyEquipment)}>{t('جهاز جديد')}</button>}
          {device && (
            <form className="grid gap-3 rounded-2xl bg-slate-50 p-4 sm:grid-cols-3" onSubmit={async (e) => {
              e.preventDefault();
              if (await act('save_equipment', device)) setDevice(null);
            }}>
              <label className="text-sm font-bold">{t('الاسم')}<input required minLength={2} maxLength={150} className={input} value={device.name} onChange={(e) => setDevice({ ...device, name: e.target.value })} /></label>
              <label className="text-sm font-bold">{t('رقم التعريف')}<input maxLength={60} className={input} value={device.code} onChange={(e) => setDevice({ ...device, code: e.target.value })} /></label>
              <label className="text-sm font-bold">{t('الموقع داخل العيادة')}<input maxLength={120} className={input} value={device.location} onChange={(e) => setDevice({ ...device, location: e.target.value })} /></label>
              <label className="text-sm font-bold">{t('الحالة')}
                <select className={input} value={device.status} onChange={(e) => setDevice({ ...device, status: e.target.value })}>
                  {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
                </select>
              </label>
              <label className="text-sm font-bold">{t('الصيانة القادمة')}<input type="date" className={input} value={device.next_maintenance} onChange={(e) => setDevice({ ...device, next_maintenance: e.target.value })} /></label>
              <div className="flex gap-2 sm:col-span-3">
                <button disabled={locked} className={primary}>{t('حفظ')}</button>
                <button type="button" className={secondary} onClick={() => setDevice(null)}>{t('إغلاق')}</button>
              </div>
            </form>
          )}
          {data.equipment.length === 0 ? <p className="text-sm text-slate-500">{t('لا توجد أجهزة بعد.')}</p> : (
            <ul className="divide-y divide-slate-100">
              {data.equipment.map((entry) => (
                <li key={entry.id} className="space-y-2 py-3 text-sm">
                  <div className="flex flex-wrap items-center gap-3">
                    <span>
                      <span className="block font-bold text-slate-800">{entry.name}{entry.code ? ` · ${entry.code}` : ''}</span>
                      <span className="block text-slate-500">{entry.location}{entry.next_maintenance ? ` · ${t('الصيانة القادمة')}: ${formatDate(entry.next_maintenance)}` : ''}</span>
                    </span>
                    <span className={`ms-auto ${badge} bg-slate-100`}>{t(statuses[entry.status] ?? entry.status)}</span>
                    {entry.due && <span className={`${badge} bg-amber-100 text-amber-900`}>{t('صيانة مستحقة')}</span>}
                    {data.can_manage && data.has_access && <button type="button" className={link} onClick={() => setEvent({ id: entry.id, note: '' })}>{t('تسجيل تدخل')}</button>}
                    {data.can_manage && <button type="button" className={link} onClick={() => setDevice({
                      id: entry.id, name: entry.name, code: entry.code, location: entry.location, status: entry.status,
                      next_maintenance: entry.next_maintenance ?? '',
                    })}>{t('تعديل')}</button>}
                  </div>
                  {event?.id === entry.id && (
                    <form className="flex flex-wrap items-center gap-2" onSubmit={async (e) => {
                      e.preventDefault();
                      if (await act('add_event', event)) setEvent(null);
                    }}>
                      <input required minLength={2} maxLength={500} placeholder={t('وصف التدخل')} aria-label={t('وصف التدخل')} className={`${lineInput} flex-1`} value={event.note} onChange={(e) => setEvent({ ...event, note: e.target.value })} />
                      <button disabled={locked} className={secondary}>{t('حفظ')}</button>
                      <button type="button" className={link} onClick={() => setEvent(null)}>{t('إغلاق')}</button>
                    </form>
                  )}
                  {entry.events.length > 0 && (
                    <ul className="space-y-1 ps-4 text-xs text-slate-500">
                      {entry.events.map((row) => <li key={row.id}>{formatDate(row.created_at)} · {row.note}</li>)}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </main>
  );
}
