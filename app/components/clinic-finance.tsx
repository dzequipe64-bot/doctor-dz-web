'use client';

import { useFacilityLocale } from '@/lib/facility-i18n';
import { useCallback, useEffect, useState } from 'react';
import { formatDate } from '@/lib/facility';
import { card, input, primary, secondary, useClinicRequest } from './clinic-common';

type Payment = { id: string; amount_dzd: number; method: string; paid_at: string; canceled: boolean };
type InvoiceLine = { name: string; qty: number; unit_price: number };
type Invoice = {
  id: string; number: number; patient: string; file_number: number; doctor: string | null; lines: InvoiceLine[];
  note: string; total_dzd: number; paid_dzd: number; status: 'issued' | 'canceled'; created_at: string; payments: Payment[];
};
type Group = { name: string | null; count: number; billed: number };
type Finance = {
  has_access: boolean; can_manage: boolean; clinic: string; today_cash: number; today_by_method: Record<string, number>;
  price_items: { id: string; name: string; price_dzd: number; active: boolean }[];
  patients: { id: string; file_number: number; full_name: string }[];
  doctors: { member_id: string; name: string }[];
  invoices: Invoice[];
  report?: {
    billed: number; collected: number; outstanding: number; spent: number; by_doctor: Group[]; by_department: Group[];
    monthly: { month: string; collected: number; spent: number }[];
    expenses: { id: string; label: string; category: string; amount_dzd: number; spent_on: string; canceled: boolean }[];
  };
};

const methods: Record<string, string> = { cash: 'نقداً', ccp: 'CCP', card: 'بطاقة', other: 'أخرى' };
const lineInput = 'rounded-xl border border-slate-200 px-3 py-2 text-sm';
const link = 'text-sm font-bold text-brand-dark underline disabled:opacity-50';
const danger = 'text-sm font-bold text-rose-700 underline disabled:opacity-50';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(new Date());

function useMoney() {
  const { t } = useFacilityLocale();
  return (value: number) => `${value.toLocaleString('fr-DZ')} ${t('دج')}`;
}

/** Spreadsheet export. A leading =, +, - or @ is quoted so a typed name can never run as a formula. */
function downloadCsv(name: string, rows: (string | number)[][]) {
  const cell = (value: string | number) => {
    const text = String(value);
    const safe = typeof value === 'string' && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const url = URL.createObjectURL(new Blob([`\uFEFF${rows.map((row) => row.map(cell).join(';')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

function useFinance() {
  const { t } = useFacilityLocale();
  const { user, busy, request, status } = useClinicRequest();
  const [data, setData] = useState<Finance | null>(null);
  const [month, setMonth] = useState(() => today().slice(0, 7));

  const load = useCallback(async () => {
    const result = await request<Finance>({ action: 'clinic-finance', month });
    if (result) setData(result);
  }, [request, month]);

  useEffect(() => { if (user) void load(); }, [user, load]);

  const act = async (operation: string, payload: Record<string, unknown>) => {
    const saved = await request<string>({ action: 'clinic-finance-action', operation, data: payload }, t('تم الحفظ.'));
    if (saved) await load();
    return saved;
  };
  const picker = (
    <label className="flex items-center gap-2 text-sm font-bold text-slate-700">{t('الشهر')}
      <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className={lineInput} />
    </label>
  );
  return { data, month, picker, busy, act, status };
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className={card}>
      <p className="text-sm text-slate-500">{label}</p>
      <p className="mt-2 text-2xl font-black text-brand-deep">{value}</p>
    </div>
  );
}

const emptyLine = { name: '', qty: '1', unit_price: '' };

export function ClinicInvoices() {
  const { t } = useFacilityLocale();
  const money = useMoney();
  const { data, month, picker, busy, act, status } = useFinance();
  const [draft, setDraft] = useState<{ patient_id: string; member_id: string; note: string; lines: typeof emptyLine[] } | null>(null);
  const [openId, setOpenId] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('cash');
  const [item, setItem] = useState({ id: '', name: '', price: '', active: true });
  const opened = data?.invoices.find((invoice) => invoice.id === openId) ?? null;
  const locked = busy || !data?.has_access;

  const create = async () => {
    if (!draft) return;
    const saved = await act('create_invoice', {
      ...draft, lines: draft.lines.map((line) => ({ name: line.name, qty: Number(line.qty), unit_price: Number(line.unit_price) })),
    });
    if (saved) { setDraft(null); setOpenId(saved); setAmount(''); }
  };

  const pay = async () => {
    if (!opened) return;
    if (await act('add_payment', { id: opened.id, amount: Number(amount), method })) setAmount('');
  };

  const saveItem = async () => {
    const saved = await act('save_item', { id: item.id, name: item.name, price_dzd: Number(item.price), active: item.active });
    if (saved) setItem({ id: '', name: '', price: '', active: true });
  };

  const setLine = (index: number, change: Partial<typeof emptyLine>) =>
    setDraft(draft && { ...draft, lines: draft.lines.map((line, i) => (i === index ? { ...line, ...change } : line)) });
  const draftTotal = draft?.lines.reduce((sum, line) => sum + (Number(line.qty) || 0) * (Number(line.unit_price) || 0), 0) ?? 0;

  const exportInvoices = () => data && downloadCsv(`invoices-${month}.csv`, [
    [t('رقم الفاتورة'), t('التاريخ'), t('المريض'), t('الطبيب'), t('المبلغ'), t('المدفوع'), t('المتبقي'), t('الحالة')],
    ...data.invoices.map((invoice) => [
      invoice.number, invoice.created_at.slice(0, 10), invoice.patient, invoice.doctor ?? '', invoice.total_dzd, invoice.paid_dzd,
      invoice.status === 'canceled' ? 0 : invoice.total_dzd - invoice.paid_dzd, t(invoice.status === 'canceled' ? 'ملغاة' : 'صادرة'),
    ]),
  ]);

  return (
    <main className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <h1 className="text-3xl font-black text-brand-deep">{t('الفواتير والمدفوعات')}</h1>
        <div className="flex flex-wrap items-center gap-3">
          {picker}
          {data && <button type="button" className={secondary} onClick={exportInvoices}>{t('تصدير CSV')}</button>}
          {data?.has_access && <button type="button" className={primary} onClick={() => { setOpenId(''); setDraft({ patient_id: '', member_id: '', note: '', lines: [{ ...emptyLine }] }); }}>{t('فاتورة جديدة')}</button>}
        </div>
      </div>
      <div className="print:hidden">{status}</div>

      {data && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 print:hidden">
          <Stat label={t('صندوق اليوم')} value={money(data.today_cash)} />
          {Object.entries(data.today_by_method).map(([key, value]) => <Stat key={key} label={t(methods[key] ?? key)} value={money(value)} />)}
        </div>
      )}

      {draft && data && (
        <form className={`${card} space-y-3 print:hidden`} onSubmit={(event) => { event.preventDefault(); void create(); }}>
          <h2 className="text-lg font-black text-brand-deep">{t('فاتورة جديدة')}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-bold text-slate-700">{t('المريض')}
              <select required className={input} value={draft.patient_id} onChange={(e) => setDraft({ ...draft, patient_id: e.target.value })}>
                <option value="">—</option>
                {data.patients.map((patient) => <option key={patient.id} value={patient.id}>{patient.file_number} · {patient.full_name}</option>)}
              </select>
            </label>
            <label className="block text-sm font-bold text-slate-700">{t('الطبيب')}
              <select className={input} value={draft.member_id} onChange={(e) => setDraft({ ...draft, member_id: e.target.value })}>
                <option value="">—</option>
                {data.doctors.map((doctor) => <option key={doctor.member_id} value={doctor.member_id}>{doctor.name}</option>)}
              </select>
            </label>
          </div>
          {draft.lines.map((line, index) => (
            <div key={index} className="grid gap-2 sm:grid-cols-[2fr_80px_140px_auto]">
              <input required maxLength={150} list="clinic-price-items" placeholder={t('الخدمة')} aria-label={t('الخدمة')} className={lineInput} value={line.name}
                onChange={(e) => {
                  const match = data.price_items.find((entry) => entry.active && entry.name === e.target.value);
                  setLine(index, { name: e.target.value, ...(match ? { unit_price: String(match.price_dzd) } : {}) });
                }} />
              <input required type="number" min={1} max={1000} step={1} aria-label={t('الكمية')} className={lineInput} value={line.qty} onChange={(e) => setLine(index, { qty: e.target.value })} />
              <input required type="number" min={0} max={100000000} step={1} placeholder={t('سعر الوحدة')} aria-label={t('سعر الوحدة')} className={lineInput} value={line.unit_price} onChange={(e) => setLine(index, { unit_price: e.target.value })} />
              {draft.lines.length > 1 && <button type="button" className={danger} onClick={() => setDraft({ ...draft, lines: draft.lines.filter((_, i) => i !== index) })}>{t('إزالة')}</button>}
            </div>
          ))}
          <datalist id="clinic-price-items">{data.price_items.filter((entry) => entry.active).map((entry) => <option key={entry.id} value={entry.name} />)}</datalist>
          <button type="button" className={link} disabled={draft.lines.length >= 30} onClick={() => setDraft({ ...draft, lines: [...draft.lines, { ...emptyLine }] })}>{t('إضافة سطر')}</button>
          <label className="block text-sm font-bold text-slate-700">{t('الملاحظات')}
            <input maxLength={500} className={input} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
          </label>
          <p className="text-lg font-black text-brand-deep">{t('المجموع')}: {money(draftTotal)}</p>
          <div className="flex flex-wrap gap-2">
            <button disabled={locked} className={primary}>{t('إصدار الفاتورة')}</button>
            <button type="button" className={secondary} onClick={() => setDraft(null)}>{t('إغلاق')}</button>
          </div>
        </form>
      )}

      {opened && data && (
        <section className={`${card} space-y-3 print:border-0 print:p-0 print:shadow-none`}>
          <h2 className="hidden text-2xl font-black print:block">{data.clinic}</h2>
          <h2 className="text-lg font-black text-brand-deep">{t('فاتورة رقم')} {opened.number} · {formatDate(opened.created_at)}</h2>
          <p className="text-sm">{t('المريض')}: {opened.file_number} · {opened.patient}{opened.doctor ? ` — ${t('الطبيب')}: ${opened.doctor}` : ''}</p>
          {opened.status === 'canceled' && <p className="font-black text-rose-700">{t('ملغاة')}</p>}
          <table className="w-full text-sm">
            <thead><tr className="border-b border-slate-200 text-slate-500">
              <th className="py-2 text-start">{t('الخدمة')}</th><th className="py-2 text-start">{t('الكمية')}</th>
              <th className="py-2 text-start">{t('سعر الوحدة')}</th><th className="py-2 text-start">{t('المبلغ')}</th>
            </tr></thead>
            <tbody>
              {opened.lines.map((line, index) => (
                <tr key={index} className="border-b border-slate-100">
                  <td className="py-2">{line.name}</td><td>{line.qty}</td><td>{money(line.unit_price)}</td><td>{money(line.qty * line.unit_price)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {opened.note && <p className="text-sm text-slate-500">{opened.note}</p>}
          <p className="font-black">{t('المجموع')}: {money(opened.total_dzd)} · {t('المدفوع')}: {money(opened.paid_dzd)}
            {opened.status === 'issued' && ` · ${t('المتبقي')}: ${money(opened.total_dzd - opened.paid_dzd)}`}</p>
          <ul className="space-y-1 text-sm">
            {opened.payments.map((payment) => (
              <li key={payment.id} className={`flex flex-wrap gap-3 ${payment.canceled ? 'text-slate-400 line-through print:hidden' : ''}`}>
                <span>{formatDate(payment.paid_at)} · {money(payment.amount_dzd)} · {t(methods[payment.method] ?? payment.method)}</span>
                {data.can_manage && !payment.canceled && opened.status === 'issued' && (
                  <button type="button" disabled={locked} className={`${danger} print:hidden`} onClick={() => window.confirm(t('إلغاء هذه الدفعة؟')) && void act('cancel_payment', { id: payment.id })}>{t('إلغاء الدفعة')}</button>
                )}
              </li>
            ))}
          </ul>
          {opened.status === 'issued' && opened.paid_dzd < opened.total_dzd && data.has_access && (
            <form className="flex flex-wrap items-end gap-2 print:hidden" onSubmit={(event) => { event.preventDefault(); void pay(); }}>
              <input required type="number" min={1} max={opened.total_dzd - opened.paid_dzd} step={1} placeholder={t('المبلغ')} aria-label={t('المبلغ')} className={lineInput} value={amount} onChange={(e) => setAmount(e.target.value)} />
              <select aria-label={t('طريقة الدفع')} className={lineInput} value={method} onChange={(e) => setMethod(e.target.value)}>
                {Object.entries(methods).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
              </select>
              <button disabled={locked} className={primary}>{t('تسجيل الدفعة')}</button>
            </form>
          )}
          <div className="flex flex-wrap gap-2 print:hidden">
            <button type="button" className={secondary} onClick={() => window.print()}>{t('طباعة الفاتورة')}</button>
            {data.can_manage && opened.status === 'issued' && opened.paid_dzd === 0 && (
              <button type="button" disabled={locked} className={secondary} onClick={() => window.confirm(t('إلغاء هذه الفاتورة؟')) && void act('cancel_invoice', { id: opened.id })}>{t('إلغاء الفاتورة')}</button>
            )}
            <button type="button" className={secondary} onClick={() => setOpenId('')}>{t('إغلاق')}</button>
          </div>
        </section>
      )}

      {data && (
        <section className={`${card} print:hidden`}>
          <p className="mb-2 text-xs text-slate-500">{t('فواتير الشهر المختار، وكل فاتورة أقدم لم تُسدَّد بالكامل.')}</p>
          {data.invoices.length === 0 ? (
            <p className="text-sm text-slate-500">{t('لا توجد فواتير.')}</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.invoices.map((invoice) => (
                <li key={invoice.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                  <span>
                    <span className="block font-bold text-slate-800">#{invoice.number} · {invoice.patient}</span>
                    <span className="block text-slate-500">{formatDate(invoice.created_at)} · {money(invoice.total_dzd)}</span>
                  </span>
                  <span className="ms-auto rounded-full bg-slate-100 px-3 py-1 text-xs font-bold">
                    {t(invoice.status === 'canceled' ? 'ملغاة' : invoice.paid_dzd >= invoice.total_dzd ? 'مدفوعة' : invoice.paid_dzd > 0 ? 'مدفوعة جزئياً' : 'غير مدفوعة')}
                  </span>
                  <button type="button" className={link} onClick={() => { setDraft(null); setOpenId(invoice.id); setAmount(''); }}>{t('فتح')}</button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {data && (
        <section className={`${card} space-y-3 print:hidden`}>
          <h2 className="text-lg font-black text-brand-deep">{t('قائمة الخدمات وأسعارها')}</h2>
          {data.can_manage && (
            <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); void saveItem(); }}>
              <input required minLength={2} maxLength={150} placeholder={t('الخدمة')} aria-label={t('الخدمة')} className={lineInput} value={item.name} onChange={(e) => setItem({ ...item, name: e.target.value })} />
              <input required type="number" min={0} max={100000000} step={1} placeholder={t('السعر')} aria-label={t('السعر')} className={lineInput} value={item.price} onChange={(e) => setItem({ ...item, price: e.target.value })} />
              {item.id && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={item.active} onChange={(e) => setItem({ ...item, active: e.target.checked })} />{t('مفعّلة')}</label>}
              <button disabled={locked} className={secondary}>{t(item.id ? 'حفظ' : 'إضافة')}</button>
            </form>
          )}
          <ul className="divide-y divide-slate-100 text-sm">
            {data.price_items.map((entry) => (
              <li key={entry.id} className={`flex items-center gap-3 py-2 ${entry.active ? '' : 'text-slate-400'}`}>
                <span className="font-bold">{entry.name}</span>
                <span className="ms-auto">{money(entry.price_dzd)}</span>
                {data.can_manage && <button type="button" className={link} onClick={() => setItem({ id: entry.id, name: entry.name, price: String(entry.price_dzd), active: entry.active })}>{t('تعديل')}</button>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

export function ClinicReports() {
  const { t } = useFacilityLocale();
  const money = useMoney();
  const { data, month, picker, busy, act, status } = useFinance();
  const [expense, setExpense] = useState({ label: '', category: '', amount: '', spent_on: today() });
  const report = data?.report;
  const locked = busy || !data?.has_access;
  const max = Math.max(1, ...(report?.monthly.flatMap((row) => [row.collected, row.spent]) ?? []));

  const addExpense = async () => {
    const saved = await act('add_expense', { ...expense, amount: Number(expense.amount) });
    if (saved) setExpense({ label: '', category: '', amount: '', spent_on: today() });
  };

  const exportReport = () => report && downloadCsv(`report-${month}.csv`, [
    [t('التقرير الشهري'), month],
    [t('المبلغ المفوتر'), report.billed], [t('المحصّل'), report.collected], [t('المصاريف'), report.spent],
    [t('الصافي'), report.collected - report.spent], [t('المتبقي على المرضى'), report.outstanding],
    [], [t('الطبيب'), t('عدد الفواتير'), t('المبلغ المفوتر')],
    ...report.by_doctor.map((row) => [row.name ?? t('غير محدد'), row.count, row.billed]),
    [], [t('القسم'), t('عدد الفواتير'), t('المبلغ المفوتر')],
    ...report.by_department.map((row) => [row.name ?? t('غير محدد'), row.count, row.billed]),
    [], [t('المصاريف'), t('الفئة'), t('المبلغ'), t('التاريخ')],
    ...report.expenses.filter((row) => !row.canceled).map((row) => [row.label, row.category, row.amount_dzd, row.spent_on]),
  ]);

  return (
    <main className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-black text-brand-deep">{t('التقارير والإحصائيات')} <span className="hidden print:inline">{month}</span></h1>
        <div className="flex flex-wrap items-center gap-3 print:hidden">
          {picker}
          {report && <button type="button" className={secondary} onClick={exportReport}>{t('تصدير CSV')}</button>}
          {report && <button type="button" className={secondary} onClick={() => window.print()}>{t('طباعة')}</button>}
        </div>
      </div>
      <div className="print:hidden">{status}</div>
      {data && !report && <p className={`${card} text-sm text-slate-500`}>{t('التقارير المالية متاحة لإدارة العيادة والمحاسب فقط.')}</p>}

      {report && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <Stat label={t('المبلغ المفوتر')} value={money(report.billed)} />
            <Stat label={t('المحصّل')} value={money(report.collected)} />
            <Stat label={t('المصاريف')} value={money(report.spent)} />
            <Stat label={t('الصافي')} value={money(report.collected - report.spent)} />
            <Stat label={t('المتبقي على المرضى')} value={money(report.outstanding)} />
          </div>

          <section className={card}>
            <h2 className="text-lg font-black text-brand-deep">{t('آخر 12 شهراً')}</h2>
            <ul className="mt-3 space-y-2 text-xs">
              {report.monthly.map((row) => (
                <li key={row.month} className="grid grid-cols-[64px_1fr] items-center gap-3">
                  <span className="text-slate-500">{row.month}</span>
                  <span className="space-y-1">
                    {([[row.collected, 'bg-[#1677ff]', 'المحصّل'], [row.spent, 'bg-rose-400', 'المصاريف']] as const).map(([value, color, label]) => (
                      <span key={label} className="flex items-center gap-2">
                        <span className={`h-2 rounded-full ${color}`} style={{ width: `${(value / max) * 70}%` }} />
                        <span>{t(label)} {money(value)}</span>
                      </span>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <div className="grid gap-5 lg:grid-cols-2">
            {([['حسب الطبيب', report.by_doctor], ['حسب القسم', report.by_department]] as const).map(([title, rows]) => (
              <section key={title} className={card}>
                <h2 className="text-lg font-black text-brand-deep">{t(title)}</h2>
                {rows.length === 0 ? <p className="mt-2 text-sm text-slate-500">{t('لا توجد فواتير.')}</p> : (
                  <ul className="mt-2 divide-y divide-slate-100 text-sm">
                    {rows.map((row) => (
                      <li key={row.name ?? '-'} className="flex gap-3 py-2">
                        <span className="font-bold">{row.name ?? t('غير محدد')}</span>
                        <span className="ms-auto">{row.count} · {money(row.billed)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>

          <section className={`${card} space-y-3`}>
            <h2 className="text-lg font-black text-brand-deep">{t('مصاريف الشهر')}</h2>
            {data?.has_access && (
              <form className="flex flex-wrap items-center gap-2 print:hidden" onSubmit={(event) => { event.preventDefault(); void addExpense(); }}>
                <input required minLength={2} maxLength={150} placeholder={t('البيان')} aria-label={t('البيان')} className={lineInput} value={expense.label} onChange={(e) => setExpense({ ...expense, label: e.target.value })} />
                <input maxLength={80} placeholder={t('الفئة')} aria-label={t('الفئة')} className={lineInput} value={expense.category} onChange={(e) => setExpense({ ...expense, category: e.target.value })} />
                <input required type="number" min={1} max={100000000} step={1} placeholder={t('المبلغ')} aria-label={t('المبلغ')} className={lineInput} value={expense.amount} onChange={(e) => setExpense({ ...expense, amount: e.target.value })} />
                <input required type="date" aria-label={t('التاريخ')} className={lineInput} value={expense.spent_on} onChange={(e) => setExpense({ ...expense, spent_on: e.target.value })} />
                <button disabled={locked} className={secondary}>{t('إضافة')}</button>
              </form>
            )}
            <ul className="divide-y divide-slate-100 text-sm">
              {report.expenses.map((row) => (
                <li key={row.id} className={`flex flex-wrap items-center gap-3 py-2 ${row.canceled ? 'text-slate-400 line-through print:hidden' : ''}`}>
                  <span className="font-bold">{row.label}</span>
                  <span className="text-slate-500">{row.category} · {formatDate(row.spent_on)}</span>
                  <span className="ms-auto">{money(row.amount_dzd)}</span>
                  {!row.canceled && <button type="button" disabled={locked} className={`${danger} print:hidden`} onClick={() => window.confirm(t('إلغاء هذا المصروف؟')) && void act('cancel_expense', { id: row.id })}>{t('إلغاء')}</button>}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </main>
  );
}
