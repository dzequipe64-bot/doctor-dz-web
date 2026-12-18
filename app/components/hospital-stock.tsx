'use client';

import { useFacilityLocale } from '@/lib/facility-i18n';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { facilityRequest, type StockBoard, type StockItem, type StockMove } from '@/lib/facility';
import { Notice, SignInPrompt } from '../phase2-ui';

const input = 'mt-1 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 font-normal';
const teal = 'focus-ring min-h-11 rounded-full bg-[#0f766e] px-6 font-bold text-white disabled:opacity-60';
const ghost = 'focus-ring min-h-9 rounded-full border border-teal-200 px-4 text-sm font-bold text-[#0f766e] disabled:opacity-60';
const categories: Record<string, string> = { medicine: 'أدوية', supply: 'مستهلكات طبية', equipment: 'تجهيزات', other: 'أخرى' };
const moveLabels: Record<string, string> = { in: 'استلام', out: 'صرف', adjust: 'تسوية جرد' };
const empty = { name: '', category: 'medicine', unit: '', min_level: '0', expiry_date: '', location: '' };

const today = () => new Date().toISOString().slice(0, 10);
const plus60 = () => new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);

function Tile({ label, value, tone = 'text-[#053b37]' }: { label: string; value: number; tone?: string }) {
  return (
    <div className="rounded-[20px] border border-teal-100 bg-white p-4 shadow-sm">
      <p className={`text-3xl font-black ${tone}`}>{value}</p>
      <p className="text-sm text-slate-500">{label}</p>
    </div>
  );
}

/** Hospital stock and internal pharmacy: items, receive / dispense / count, and low-stock and expiry alerts. */
export function HospitalStock() {
  const { t } = useFacilityLocale();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<StockBoard | null>(null);
  const [form, setForm] = useState(empty);
  const [editing, setEditing] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [open, setOpen] = useState('');
  const [move, setMove] = useState({ kind: 'out', quantity: '', reason: '', expiry_date: '' });
  const [history, setHistory] = useState<StockMove[]>([]);

  const load = useCallback(async (current: User, term: string) => {
    try {
      const result = await facilityRequest<{ stock: StockBoard }>(current, { action: 'hospital-stock-list', search: term });
      setData(result.stock);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('تعذر تنفيذ العملية.'));
    }
  }, []);

  useEffect(() => {
    const app = getFirebaseApp();
    if (!app) { setLoading(false); return; }
    return onAuthStateChanged(getAuth(app), async (next) => {
      setUser(next);
      if (next) await load(next, '');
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
      await load(user, search);
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('تعذر تنفيذ العملية.'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const openItem = async (item: StockItem) => {
    if (open === item.id) { setOpen(''); return; }
    setOpen(item.id);
    setMove({ kind: data?.can_dispense && !data.can_manage_items ? 'out' : 'out', quantity: '', reason: '', expiry_date: '' });
    setHistory([]);
    if (user) {
      const result = await facilityRequest<{ moves: StockMove[] }>(user, { action: 'hospital-stock-history', item_id: item.id }).catch(() => null);
      setHistory(result?.moves ?? []);
    }
  };

  const saveItem = async (event: FormEvent) => {
    event.preventDefault();
    if (await act({ action: 'hospital-stock-save', id: editing || undefined, ...form, active: true }, t(editing ? 'حُدّث الصنف.' : 'أُضيف الصنف.'))) {
      setForm(empty); setEditing(''); setShowForm(false);
    }
  };

  const submitMove = async (item: StockItem) => {
    if (await act({ action: 'hospital-stock-move', item_id: item.id, ...move }, t('سُجّلت الحركة.')) && user) {
      setMove({ ...move, quantity: '', reason: '' });
      const result = await facilityRequest<{ moves: StockMove[] }>(user, { action: 'hospital-stock-history', item_id: item.id }).catch(() => null);
      setHistory(result?.moves ?? []);
    }
  };

  const tag = (item: StockItem) => {
    const tags: [string, string][] = [];
    if (item.quantity === 0) tags.push(['نفد', 'bg-red-100 text-red-800']);
    else if (item.min_level > 0 && item.quantity <= item.min_level) tags.push(['مخزون منخفض', 'bg-amber-100 text-amber-800']);
    if (item.expiry_date && item.quantity > 0) {
      if (item.expiry_date < today()) tags.push(['منتهي الصلاحية', 'bg-red-100 text-red-800']);
      else if (item.expiry_date <= plus60()) tags.push(['قريب الانتهاء', 'bg-orange-100 text-orange-800']);
    }
    return tags;
  };

  return (
    <main className="space-y-4">
      <h1 className="text-3xl font-black text-[#053b37]">{t('المخزون والصيدلية')}</h1>
      {loading && <p className="py-10 text-center text-slate-500">{t('جارٍ التحميل…')}</p>}
      {!loading && !user && <SignInPrompt message={t('سجّل الدخول بحساب المستشفى لمتابعة الملف.')} />}
      {error && <Notice>{error}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}

      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <Tile label={t('الأصناف')} value={data.summary.items} />
            <Tile label={t('مخزون منخفض')} value={data.summary.low} tone="text-amber-700" />
            <Tile label={t('نفد')} value={data.summary.out} tone="text-red-700" />
            <Tile label={t('قريب الانتهاء')} value={data.summary.expiring} tone="text-orange-700" />
            <Tile label={t('منتهي الصلاحية')} value={data.summary.expired} tone="text-red-700" />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input type="search" maxLength={60} placeholder={t('ابحث عن صنف')} aria-label={t('ابحث عن صنف')} value={search}
              onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && user) void load(user, search); }}
              className="min-w-48 flex-1 rounded-2xl border border-slate-200 bg-white px-4 py-3" />
            <button type="button" className={ghost} onClick={() => user && void load(user, search)}>{t('بحث')}</button>
            {data.can_manage_items && <button type="button" className={teal} onClick={() => { setShowForm(!showForm); setEditing(''); setForm(empty); }}>{t(showForm ? 'إغلاق' : 'إضافة صنف')}</button>}
          </div>

          {showForm && data.can_manage_items && (
            <form onSubmit={saveItem} className="space-y-3 rounded-[24px] border border-teal-100 bg-white p-5 shadow-sm">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <label className="text-sm font-bold text-slate-700">{t('اسم الصنف')}
                  <input required minLength={2} maxLength={120} className={input} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
                <label className="text-sm font-bold text-slate-700">{t('الفئة')}
                  <select className={input} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                    {Object.entries(categories).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
                  </select></label>
                <label className="text-sm font-bold text-slate-700">{t('الوحدة (علبة، قارورة…)')}
                  <input maxLength={30} className={input} value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} /></label>
                <label className="text-sm font-bold text-slate-700">{t('حد التنبيه')}
                  <input type="number" min={0} inputMode="numeric" className={input} value={form.min_level} onChange={(e) => setForm({ ...form, min_level: e.target.value })} /></label>
                <label className="text-sm font-bold text-slate-700">{t('تاريخ الانتهاء')}
                  <input type="date" className={input} value={form.expiry_date} onChange={(e) => setForm({ ...form, expiry_date: e.target.value })} /></label>
                <label className="text-sm font-bold text-slate-700">{t('مكان التخزين')}
                  <input maxLength={80} className={input} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></label>
              </div>
              <button disabled={busy} className={teal}>{t('حفظ')}</button>
            </form>
          )}

          {data.items.length === 0 && <p className="rounded-[24px] border border-dashed border-teal-200 bg-white p-8 text-center text-sm text-slate-500">{t('لا توجد أصناف.')}</p>}

          {data.items.map((item) => (
            <article key={item.id} className={`rounded-[24px] border border-teal-100 bg-white p-5 shadow-sm ${item.status === 'inactive' ? 'opacity-60' : ''}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-black text-[#053b37]">{item.name}</h2>
                  <p className="text-sm text-slate-500">{t(categories[item.category])}{item.location ? ` · ${item.location}` : ''}{item.expiry_date ? ` · ${t('ينتهي')} ${item.expiry_date}` : ''}</p>
                  <div className="mt-1 flex flex-wrap gap-1">{tag(item).map(([label, tone]) => <span key={label} className={`rounded-full px-2 py-0.5 text-xs font-bold ${tone}`}>{t(label)}</span>)}</div>
                </div>
                <div className="text-end">
                  <p className="text-3xl font-black text-[#0f766e]">{item.quantity}</p>
                  <p className="text-xs text-slate-500">{item.unit}{item.min_level > 0 ? ` · ${t('الحد')} ${item.min_level}` : ''}</p>
                </div>
              </div>
              {item.status === 'active' && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {(data.can_dispense || data.can_manage_items) && <button type="button" className={ghost} onClick={() => void openItem(item)}>{t(open === item.id ? 'إخفاء' : 'الحركات')}</button>}
                  {data.can_manage_items && <button type="button" className={ghost} onClick={() => { setEditing(item.id); setShowForm(true); setForm({ name: item.name, category: item.category, unit: item.unit, min_level: String(item.min_level), expiry_date: item.expiry_date ?? '', location: item.location }); }}>{t('تعديل')}</button>}
                  {data.can_manage_items && <button type="button" disabled={busy} className={ghost}
                    onClick={() => void act({ action: 'hospital-stock-save', id: item.id, name: item.name, category: item.category, unit: item.unit, min_level: item.min_level, expiry_date: item.expiry_date ?? '', location: item.location, active: false }, t('عُطّل الصنف.'))}>{t('تعطيل')}</button>}
                </div>
              )}
              {open === item.id && (
                <div className="mt-4 space-y-3 rounded-2xl bg-teal-50/50 p-4">
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="text-sm font-bold text-slate-700">{t('الحركة')}
                      <select className={input} value={move.kind} onChange={(e) => setMove({ ...move, kind: e.target.value })}>
                        {data.can_dispense && <option value="out">{t(moveLabels.out)}</option>}
                        {data.can_manage_items && <option value="in">{t(moveLabels.in)}</option>}
                        {data.can_manage_items && <option value="adjust">{t(moveLabels.adjust)}</option>}
                      </select></label>
                    <label className="text-sm font-bold text-slate-700">{t(move.kind === 'adjust' ? 'الكمية بعد الجرد' : 'الكمية')}
                      <input type="number" min={0} inputMode="numeric" className={`${input} w-32`} value={move.quantity} onChange={(e) => setMove({ ...move, quantity: e.target.value })} /></label>
                    {move.kind === 'in' && <label className="text-sm font-bold text-slate-700">{t('تاريخ الانتهاء')}
                      <input type="date" className={input} value={move.expiry_date} onChange={(e) => setMove({ ...move, expiry_date: e.target.value })} /></label>}
                    <label className="min-w-40 flex-1 text-sm font-bold text-slate-700">{t('السبب أو الجهة')}
                      <input maxLength={300} className={input} value={move.reason} onChange={(e) => setMove({ ...move, reason: e.target.value })} /></label>
                    <button type="button" disabled={busy || move.quantity === ''} className={teal} onClick={() => void submitMove(item)}>{t('تسجيل')}</button>
                  </div>
                  {history.length > 0 && (
                    <ul className="space-y-1 text-sm text-slate-700">
                      {history.map((entry) => (
                        <li key={entry.created_at + entry.balance_after} className="flex flex-wrap justify-between gap-2 border-t border-teal-100 pt-1">
                          <span>{t(moveLabels[entry.kind])} {entry.delta > 0 ? '+' : ''}{entry.delta}{entry.reason ? ` · ${entry.reason}` : ''}</span>
                          <span className="text-slate-500">{t('الرصيد')} {entry.balance_after} · {new Date(entry.created_at).toLocaleDateString('ar-DZ-u-nu-latn')}</span>
                        </li>
                      ))}
                    </ul>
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
