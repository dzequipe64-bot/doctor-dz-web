'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { requireSupabaseClient } from '@/lib/supabase';
import { tx, useRadiologyWorkspace } from '../workspace';

type FinanceEntry = {
  id: string;
  entry_type: 'income' | 'expense';
  amount_minor: number;
  category: string;
  description: string;
  entry_date: string;
  order_id: string | null;
  voided_at: string | null;
  void_reason: string | null;
  created_at: string;
};

type FinanceSummary = {
  income_minor: number;
  expense_minor: number;
  net_minor: number;
  entry_count: number;
  entries: FinanceEntry[];
};

type CenterOrder = {
  id: string;
  patient_name: string;
  patient_code: string;
  body_region: string;
  status: string;
};

function localDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Algiers',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function addDays(dateKey: string, amount: number) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function formatMinor(amount: number, locale: 'fr' | 'ar') {
  return new Intl.NumberFormat(locale === 'fr' ? 'fr-DZ-u-nu-latn' : 'ar-DZ-u-nu-latn', {
    style: 'currency',
    currency: 'DZD',
    minimumFractionDigits: 2,
  }).format(amount / 100);
}

function formatDate(value: string, locale: 'fr' | 'ar') {
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-DZ-u-nu-latn' : 'ar-DZ-u-nu-latn', {
    dateStyle: 'medium',
  }).format(new Date(`${value}T12:00:00`));
}

export default function RadiologyFinancePage() {
  const workspace = useRadiologyWorkspace();
  const { locale } = workspace;
  const today = useMemo(() => localDateKey(), []);
  const [startDate, setStartDate] = useState(() => addDays(localDateKey(), -29));
  const [endDate, setEndDate] = useState(() => localDateKey());
  const [summary, setSummary] = useState<FinanceSummary | null>(null);
  const [orders, setOrders] = useState<CenterOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [entryType, setEntryType] = useState<'income' | 'expense'>('income');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [entryDate, setEntryDate] = useState(today);
  const [orderId, setOrderId] = useState('');

  async function loadFinance() {
    setLoading(true);
    setError('');
    try {
      const supabase = requireSupabaseClient();
      const [summaryResult, ordersResult] = await Promise.allSettled([
        supabase.rpc('get_radiology_finance_summary', {
          p_start_date: startDate,
          p_end_date: endDate,
        }),
        supabase.rpc('get_radiology_center_orders'),
      ]);

      if (summaryResult.status === 'rejected') {
        setSummary(null);
        setError(summaryResult.reason instanceof Error
          ? summaryResult.reason.message
          : tx(locale, 'Impossible de charger la comptabilité.', 'تعذر تحميل المحاسبة.'));
      } else if (summaryResult.value.error) {
        setSummary(null);
        setError(summaryResult.value.error.message);
      } else {
        const data = summaryResult.value.data as Partial<FinanceSummary> | null;
        setSummary({
          income_minor: Number(data?.income_minor ?? 0),
          expense_minor: Number(data?.expense_minor ?? 0),
          net_minor: Number(data?.net_minor ?? 0),
          entry_count: Number(data?.entry_count ?? 0),
          entries: Array.isArray(data?.entries) ? data.entries : [],
        });
      }

      if (ordersResult.status === 'fulfilled' && !ordersResult.value.error) {
        setOrders(Array.isArray(ordersResult.value.data)
          ? ordersResult.value.data as CenterOrder[]
          : []);
      } else {
        setOrders([]);
      }
    } catch (caught) {
      setSummary(null);
      setError(caught instanceof Error
        ? caught.message
        : tx(locale, 'Impossible de charger la comptabilité.', 'تعذر تحميل المحاسبة.'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (workspace.profile) void loadFinance();
  }, [workspace.profile]);

  function validateRange() {
    if (!startDate || !endDate || endDate < startDate) return false;
    const start = new Date(`${startDate}T12:00:00Z`);
    const end = new Date(`${endDate}T12:00:00Z`);
    return (end.getTime() - start.getTime()) / 86400000 <= 365;
  }

  async function submitEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const amountMinor = Math.round(Number(amount.replace(',', '.')) * 100);
      if (!Number.isFinite(amountMinor) || amountMinor < 1 || amountMinor > 100000000) {
        throw new Error(tx(locale, 'Le montant doit être compris entre 0,01 et 1 000 000 DZD.', 'يجب أن يكون المبلغ بين 0.01 و1,000,000 دج.'));
      }
      const { error: requestError } = await requireSupabaseClient().rpc(
        'create_radiology_finance_entry',
        {
          p_entry_type: entryType,
          p_amount_minor: amountMinor,
          p_category: category.trim(),
          p_description: description.trim(),
          p_entry_date: entryDate,
          p_order_id: orderId || null,
        },
      );
      if (requestError) throw new Error(requestError.message);
      setAmount('');
      setCategory('');
      setDescription('');
      setOrderId('');
      setEntryDate(today);
      setMessage(tx(locale, 'Écriture comptable enregistrée.', 'تم تسجيل القيد المحاسبي.'));
      await loadFinance();
    } catch (caught) {
      setError(caught instanceof Error
        ? caught.message
        : tx(locale, 'Impossible d’enregistrer l’écriture.', 'تعذر تسجيل القيد.'));
    } finally {
      setSaving(false);
    }
  }

  async function voidEntry(entry: FinanceEntry) {
    const reason = window.prompt(tx(locale, 'Motif d’annulation de cette écriture', 'سبب إبطال هذا القيد'));
    if (!reason?.trim()) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const { error: requestError } = await requireSupabaseClient().rpc(
        'void_radiology_finance_entry',
        { p_entry_id: entry.id, p_reason: reason.trim() },
      );
      if (requestError) throw new Error(requestError.message);
      setMessage(tx(locale, 'Écriture annulée sans suppression.', 'تم إبطال القيد دون حذف.'));
      await loadFinance();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : tx(locale, 'Annulation impossible.', 'تعذر الإبطال.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div dir={locale === 'ar' ? 'rtl' : 'ltr'} lang={locale} className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-sky-800">
            {tx(locale, 'Comptabilité manuelle du centre', 'محاسبة المركز اليدوية')}
          </p>
          <h1 className="mt-2 text-3xl font-black tracking-tight text-brand-deep">
            {tx(locale, 'Finances', 'المالية')}
          </h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
            {tx(
              locale,
              'Ces registres sont des écritures comptables saisies par le centre. Ils ne prouvent ni paiement Chargily, ni paiement Firebase, ni paiement patient.',
              'هذه السجلات هي قيود محاسبية يدخلها المركز يدويًا. ولا تثبت دفع Chargily أو Firebase أو دفعات المرضى.',
            )}
          </p>
        </div>
        <div className="grid gap-2 sm:flex">
          <label className="grid gap-1 text-xs font-bold text-slate-600">
            {tx(locale, 'Du', 'من')}
            <input type="date" value={startDate} max={endDate} onChange={(event) => setStartDate(event.target.value)} className="focus-ring min-h-10 rounded-xl border border-slate-200 bg-white px-3" />
          </label>
          <label className="grid gap-1 text-xs font-bold text-slate-600">
            {tx(locale, 'Au', 'إلى')}
            <input type="date" value={endDate} min={startDate} max={today} onChange={(event) => setEndDate(event.target.value)} className="focus-ring min-h-10 rounded-xl border border-slate-200 bg-white px-3" />
          </label>
          <button type="button" disabled={loading || !validateRange()} onClick={() => void loadFinance()} className="focus-ring mt-auto min-h-10 rounded-xl bg-brand-dark px-4 text-xs font-extrabold text-white disabled:opacity-50">
            {tx(locale, 'Afficher', 'عرض')}
          </button>
        </div>
      </header>

      {(error || message) && (
        <div role={error ? 'alert' : 'status'} className={`rounded-2xl border p-4 text-sm font-semibold ${error ? 'border-rose-200 bg-rose-50 text-rose-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>
          <p>{error || message}</p>
          {error && <button type="button" onClick={() => void loadFinance()} className="focus-ring mt-3 min-h-9 rounded-lg border border-rose-300 bg-white px-3 text-xs font-bold">{tx(locale, 'Réessayer', 'إعادة المحاولة')}</button>}
        </div>
      )}

      <section className="grid gap-3 md:grid-cols-3" aria-label={tx(locale, 'Synthèse comptable', 'ملخص المحاسبة')}>
        {loading || !summary ? (
          <article className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-5 text-sm font-semibold text-slate-500 md:col-span-3">
            {loading
              ? tx(locale, 'Chargement des totaux…', 'جارٍ تحميل الإجماليات…')
              : tx(locale, 'Synthèse indisponible. Réessayez.', 'الإجماليات غير متاحة. أعد المحاولة.')}
          </article>
        ) : [
          { key: 'income', label: tx(locale, 'Recettes manuelles', 'الإيرادات اليدوية'), value: summary.income_minor, tone: 'border-emerald-200 bg-emerald-50/70 text-emerald-900' },
          { key: 'expense', label: tx(locale, 'Dépenses manuelles', 'المصروفات اليدوية'), value: summary.expense_minor, tone: 'border-rose-200 bg-rose-50/70 text-rose-900' },
          { key: 'net', label: tx(locale, 'Solde calculé', 'الرصيد المحسوب'), value: summary.net_minor, tone: 'border-sky-200 bg-sky-50/70 text-brand-deep' },
        ].map((card) => (
          <article key={card.key} className={`rounded-2xl border p-5 ${card.tone}`}>
            <p className="text-xs font-extrabold uppercase tracking-[0.12em]">{card.label}</p>
            <p className="mt-3 text-2xl font-black" dir="ltr">{formatMinor(card.value, locale)}</p>
          </article>
        ))}
      </section>

      <div className="grid gap-5 xl:grid-cols-[340px_minmax(0,1fr)]">
        <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_4px_18px_rgba(16,54,84,0.035)]">
          <h2 className="text-lg font-extrabold text-brand-deep">{tx(locale, 'Nouvelle écriture', 'قيد جديد')}</h2>
          <form onSubmit={submitEntry} className="mt-4 grid gap-3">
            <fieldset>
              <legend className="mb-2 text-sm font-bold text-slate-700">{tx(locale, 'Type', 'النوع')}</legend>
              <div className="grid grid-cols-2 gap-2">
                {(['income', 'expense'] as const).map((type) => (
                  <button key={type} type="button" aria-pressed={entryType === type} onClick={() => setEntryType(type)} className={`focus-ring min-h-11 rounded-xl border text-sm font-extrabold ${entryType === type ? 'border-brand-deep bg-brand-deep text-white' : 'border-slate-200 bg-white text-slate-700'}`}>
                    {type === 'income' ? tx(locale, 'Recette', 'إيراد') : tx(locale, 'Dépense', 'مصروف')}
                  </button>
                ))}
              </div>
            </fieldset>
            <label className="grid gap-2 text-sm font-bold text-slate-700">
              {tx(locale, 'Montant (DZD)', 'المبلغ (دج)')}
              <input required inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" dir="ltr" className="focus-ring min-h-11 rounded-xl border border-slate-200 px-3" />
            </label>
            <label className="grid gap-2 text-sm font-bold text-slate-700">
              {tx(locale, 'Catégorie', 'الفئة')}
              <input required maxLength={80} value={category} onChange={(event) => setCategory(event.target.value)} placeholder={tx(locale, 'Ex. Fournitures', 'مثال: مستلزمات')} className="focus-ring min-h-11 rounded-xl border border-slate-200 px-3" />
            </label>
            <label className="grid gap-2 text-sm font-bold text-slate-700">
              {tx(locale, 'Description', 'الوصف')}
              <textarea required maxLength={1500} rows={3} value={description} onChange={(event) => setDescription(event.target.value)} className="focus-ring resize-y rounded-xl border border-slate-200 px-3 py-2" />
            </label>
            <label className="grid gap-2 text-sm font-bold text-slate-700">
              {tx(locale, 'Date', 'التاريخ')}
              <input required type="date" value={entryDate} max={today} onChange={(event) => setEntryDate(event.target.value)} className="focus-ring min-h-11 rounded-xl border border-slate-200 px-3" />
            </label>
            <label className="grid gap-2 text-sm font-bold text-slate-700">
              {tx(locale, 'Demande liée (optionnel)', 'الطلب المرتبط (اختياري)')}
              <select value={orderId} onChange={(event) => setOrderId(event.target.value)} className="focus-ring min-h-11 rounded-xl border border-slate-200 px-3">
                <option value="">— {tx(locale, 'Aucune demande', 'لا يوجد طلب')} —</option>
                {orders.map((order) => (
                  <option key={order.id} value={order.id}>
                    {order.patient_code} · {order.patient_name} · {order.body_region}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" disabled={saving} className="focus-ring min-h-11 rounded-xl bg-brand-dark px-4 text-sm font-extrabold text-white disabled:opacity-50">
              {saving ? tx(locale, 'Enregistrement…', 'جارٍ الحفظ…') : tx(locale, 'Enregistrer l’écriture', 'حفظ القيد')}
            </button>
          </form>
        </section>

        <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_4px_18px_rgba(16,54,84,0.035)]">
          <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
            <div>
              <h2 className="text-lg font-extrabold text-brand-deep">{tx(locale, 'Écritures', 'القيود')}</h2>
              <p className="mt-1 text-xs text-slate-500">
                {summary ? `${summary.entry_count} ` : '— '}
                {tx(locale, 'enregistrées dans le solde', 'مؤشرات ضمن الرصيد')}
              </p>
            </div>
          </div>
          {loading ? (
            <p role="status" className="p-7 text-sm text-slate-500">{tx(locale, 'Chargement…', 'جارٍ التحميل…')}</p>
          ) : !summary ? (
            <div className="m-5 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
              <p className="font-bold text-slate-700">{tx(locale, 'Synthèse indisponible', 'الإجماليات غير متاحة')}</p>
            </div>
          ) : summary.entries.length === 0 ? (
            <div className="m-5 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
              <p className="font-bold text-slate-700">{tx(locale, 'Aucune écriture comptable', 'لا توجد قيود محاسبية')}</p>
              <p className="mt-1 text-sm text-slate-500">{tx(locale, 'Saisissez une recette ou une dépense manuelle pour commencer.', 'أدخل إيرادًا أو مصروفًا يدويًا للبدء.')}</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-sm">
                <thead className="bg-slate-50 text-[11px] uppercase tracking-[0.08em] text-slate-500">
                  <tr>
                    <th className="px-5 py-3 text-start">{tx(locale, 'Date', 'التاريخ')}</th>
                    <th className="px-5 py-3 text-start">{tx(locale, 'Type', 'النوع')}</th>
                    <th className="px-5 py-3 text-start">{tx(locale, 'Catégorie', 'الفئة')}</th>
                    <th className="px-5 py-3 text-start">{tx(locale, 'Description', 'الوصف')}</th>
                    <th className="px-5 py-3 text-end">{tx(locale, 'Montant', 'المبلغ')}</th>
                    <th className="px-5 py-3 text-end">{tx(locale, 'Action', 'الإجراء')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summary.entries.map((entry) => (
                    <tr key={entry.id} className={entry.voided_at ? 'bg-slate-50/70 text-slate-400' : ''}>
                      <td className="whitespace-nowrap px-5 py-4">{formatDate(entry.entry_date, locale)}</td>
                      <td className="px-5 py-4">
                        <span className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${entry.voided_at ? 'bg-slate-100 text-slate-600' : entry.entry_type === 'income' ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>
                          {entry.voided_at
                            ? tx(locale, 'Annulée', 'ملغى')
                            : entry.entry_type === 'income'
                              ? tx(locale, 'Recette', 'إيراد')
                              : tx(locale, 'Dépense', 'مصروف')}
                        </span>
                      </td>
                      <td className="px-5 py-4 font-bold">{entry.category}</td>
                      <td className="max-w-[280px] px-5 py-4">
                        <p className="line-clamp-2">{entry.description}</p>
                        {entry.voided_at && entry.void_reason && <p className="mt-1 text-xs">{tx(locale, 'Motif', 'السبب')}: {entry.void_reason}</p>}
                      </td>
                      <td className="whitespace-nowrap px-5 py-4 text-end font-black" dir="ltr">{formatMinor(entry.amount_minor, locale)}</td>
                      <td className="px-5 py-4 text-end">
                        {!entry.voided_at && (
                          <button type="button" disabled={saving} onClick={() => void voidEntry(entry)} className="focus-ring min-h-9 rounded-lg border border-rose-200 px-3 text-xs font-extrabold text-rose-800 disabled:opacity-50">
                            {tx(locale, 'Annuler', 'إبطال')}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
