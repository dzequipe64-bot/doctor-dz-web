'use client';

import { useFacilityLocale } from '@/lib/facility-i18n';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { facilityRequest, type HospitalAdmissions, type HospitalInvoice, type InvoiceBoard, type InvoiceDetail } from '@/lib/facility';
import { Notice, SignInPrompt } from '../phase2-ui';

const input = 'mt-1 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 font-normal';
const teal = 'focus-ring min-h-11 rounded-full bg-[#0f766e] px-6 font-bold text-white disabled:opacity-60';
const ghost = 'focus-ring min-h-9 rounded-full border border-teal-200 px-4 text-sm font-bold text-[#0f766e] disabled:opacity-60';
const methods: Record<string, string> = { cash: 'نقداً', card: 'بطاقة بنكية', ccp: 'حساب بريدي (CCP)', insurance: 'تأمين أو صندوق', other: 'أخرى' };
const blankLine = { description: '', quantity: '1', unit_price: '' };

const money = (value: number) => `${new Intl.NumberFormat('ar-DZ-u-nu-latn').format(value)} DA`;

function Tile({ label, value, tone = 'text-[#053b37]' }: { label: string; value: string | number; tone?: string }) {
  return (
    <div className="rounded-[20px] border border-teal-100 bg-white p-4 shadow-sm">
      <p className={`text-2xl font-black ${tone}`}>{value}</p>
      <p className="text-sm text-slate-500">{label}</p>
    </div>
  );
}

/** Hospital invoices: issue with lines, record payments by hand, cancel an unpaid invoice. */
export function HospitalInvoices() {
  const { t } = useFacilityLocale();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [view, setView] = useState<'open' | 'paid' | 'canceled'>('open');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<InvoiceBoard | null>(null);
  const [admitted, setAdmitted] = useState<{ id: string; name: string }[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ patient_name: '', admission_id: '', note: '' });
  const [lines, setLines] = useState([{ ...blankLine }]);
  const [open, setOpen] = useState('');
  const [detail, setDetail] = useState<InvoiceDetail | null>(null);
  const [pay, setPay] = useState({ amount: '', method: 'cash', note: '' });

  const load = useCallback(async (current: User, status: string, term: string) => {
    try {
      const result = await facilityRequest<{ invoices: InvoiceBoard }>(current, { action: 'hospital-invoice-list', status, search: term });
      setData(result.invoices);
      const adm = await facilityRequest<{ admissions: HospitalAdmissions }>(current, { action: 'hospital-admissions', status: 'admitted' }).catch(() => null);
      setAdmitted((adm?.admissions.items ?? []).map((item) => ({ id: item.id, name: item.patient_name })));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('تعذر تنفيذ العملية.'));
    }
  }, []);

  useEffect(() => {
    const app = getFirebaseApp();
    if (!app) { setLoading(false); return; }
    return onAuthStateChanged(getAuth(app), async (next) => {
      setUser(next);
      if (next) await load(next, view, '');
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
      await load(user, view, search);
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('تعذر تنفيذ العملية.'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const total = lines.reduce((sum, line) => sum + (Number(line.quantity) || 0) * (Number(line.unit_price) || 0), 0);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (await act({ action: 'hospital-invoice-create', ...form, lines }, t('صدرت الفاتورة.'))) {
      setForm({ patient_name: '', admission_id: '', note: '' });
      setLines([{ ...blankLine }]);
      setShowForm(false);
    }
  };

  const toggle = async (item: HospitalInvoice) => {
    if (open === item.id) { setOpen(''); return; }
    setOpen(item.id);
    setDetail(null);
    setPay({ amount: '', method: 'cash', note: '' });
    if (user) {
      const result = await facilityRequest<{ detail: InvoiceDetail }>(user, { action: 'hospital-invoice-get', id: item.id }).catch(() => null);
      setDetail(result?.detail ?? null);
    }
  };

  const submitPay = async (item: HospitalInvoice) => {
    if (await act({ action: 'hospital-invoice-pay', id: item.id, ...pay }, t('سُجّلت الدفعة.')) && user) {
      setPay({ amount: '', method: 'cash', note: '' });
      const result = await facilityRequest<{ detail: InvoiceDetail }>(user, { action: 'hospital-invoice-get', id: item.id }).catch(() => null);
      setDetail(result?.detail ?? null);
    }
  };

  const setLine = (index: number, patch: Partial<typeof blankLine>) => setLines(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)));

  return (
    <main className="space-y-4">
      <h1 className="text-3xl font-black text-[#053b37]">{t('الفواتير')}</h1>
      {loading && <p className="py-10 text-center text-slate-500">{t('جارٍ التحميل…')}</p>}
      {!loading && !user && <SignInPrompt message={t('سجّل الدخول بحساب المستشفى لمتابعة الملف.')} />}
      {error && <Notice>{error}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}

      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Tile label={t('فواتير مفتوحة')} value={data.summary.open} />
            <Tile label={t('المتبقي للتحصيل')} value={money(data.summary.outstanding)} tone="text-amber-700" />
            <Tile label={t('المحصّل هذا الشهر')} value={money(data.summary.collected_month)} tone="text-emerald-700" />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {([['open', 'مفتوحة'], ['paid', 'مسددة'], ['canceled', 'ملغاة']] as const).map(([key, label]) => (
              <button key={key} type="button" onClick={() => { setView(key); setData(null); }}
                className={`focus-ring min-h-10 rounded-full px-5 text-sm font-bold ${view === key ? 'bg-[#0f766e] text-white' : 'border border-teal-200 text-[#0f766e]'}`}>{t(label)}</button>
            ))}
            <input type="search" maxLength={60} placeholder={t('اسم المريض أو رقم الفاتورة')} aria-label={t('اسم المريض أو رقم الفاتورة')} value={search}
              onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && user) void load(user, view, search); }}
              className="min-w-48 flex-1 rounded-2xl border border-slate-200 bg-white px-4 py-2 text-sm" />
            <button type="button" className={teal} onClick={() => setShowForm(!showForm)}>{t(showForm ? 'إغلاق' : 'فاتورة جديدة')}</button>
          </div>

          {showForm && (
            <form onSubmit={create} className="space-y-3 rounded-[24px] border border-teal-100 bg-white p-5 shadow-sm">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm font-bold text-slate-700">{t('مريض مقيم')}
                  <select className={input} value={form.admission_id} onChange={(e) => setForm({ ...form, admission_id: e.target.value })}>
                    <option value="">{t('مريض آخر (أكتب الاسم)')}</option>{admitted.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select></label>
                {!form.admission_id && (
                  <label className="text-sm font-bold text-slate-700">{t('اسم المريض')}
                    <input required minLength={2} maxLength={120} className={input} value={form.patient_name} onChange={(e) => setForm({ ...form, patient_name: e.target.value })} /></label>
                )}
              </div>
              <div className="space-y-2">
                {lines.map((line, index) => (
                  <div key={index} className="grid gap-2 sm:grid-cols-[1fr_6rem_9rem_auto]">
                    <input required minLength={2} maxLength={200} placeholder={t('البند (خدمة، دواء، إقامة…)')} aria-label={t('البند')} className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm"
                      value={line.description} onChange={(e) => setLine(index, { description: e.target.value })} />
                    <input required type="number" min={1} max={10000} inputMode="numeric" aria-label={t('الكمية')} className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm"
                      value={line.quantity} onChange={(e) => setLine(index, { quantity: e.target.value })} />
                    <input required type="number" min={1} max={100000000} inputMode="numeric" placeholder={t('السعر (DA)')} aria-label={t('السعر (DA)')} className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm"
                      value={line.unit_price} onChange={(e) => setLine(index, { unit_price: e.target.value })} />
                    {lines.length > 1 && <button type="button" className={ghost} onClick={() => setLines(lines.filter((_, i) => i !== index))}>{t('حذف')}</button>}
                  </div>
                ))}
                {lines.length < 50 && <button type="button" className={ghost} onClick={() => setLines([...lines, { ...blankLine }])}>{t('إضافة بند')}</button>}
              </div>
              <label className="block text-sm font-bold text-slate-700">{t('ملاحظة')}
                <input maxLength={500} className={input} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
              <p className="text-lg font-black text-[#053b37]">{t('الإجمالي')}: {money(total)}</p>
              <button disabled={busy || total <= 0} className={teal}>{t('إصدار الفاتورة')}</button>
            </form>
          )}

          {data.items.length === 0 && <p className="rounded-[24px] border border-dashed border-teal-200 bg-white p-8 text-center text-sm text-slate-500">{t('لا توجد فواتير.')}</p>}

          {data.items.map((item) => (
            <article key={item.id} className="rounded-[24px] border border-teal-100 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-black text-[#053b37]">#{String(item.number).padStart(6, '0')} · {item.patient_name}</h2>
                  <p className="text-sm text-slate-500">{new Date(item.created_at).toLocaleDateString('ar-DZ-u-nu-latn')}{item.note ? ` · ${item.note}` : ''}</p>
                </div>
                <div className="text-end">
                  <p className="text-xl font-black text-[#0f766e]">{money(item.total)}</p>
                  <p className="text-xs text-slate-500">{t('مدفوع')} {money(item.paid)} · {t('متبقٍ')} {money(item.total - item.paid)}</p>
                </div>
              </div>
              <button type="button" className={`${ghost} mt-3`} onClick={() => void toggle(item)}>{t(open === item.id ? 'إخفاء التفاصيل' : 'التفاصيل والدفعات')}</button>
              {open === item.id && detail && (
                <div className="mt-4 space-y-4 rounded-2xl bg-teal-50/50 p-4 text-sm">
                  <ul className="space-y-1">
                    {detail.lines.map((line, i) => (
                      <li key={i} className="flex justify-between gap-2"><span>{line.description} × {line.quantity}</span><span>{money(line.quantity * line.unit_price)}</span></li>
                    ))}
                  </ul>
                  {detail.payments.length > 0 && (
                    <ul className="space-y-1 border-t border-teal-100 pt-2">
                      {detail.payments.map((payment, i) => (
                        <li key={i} className="flex justify-between gap-2 text-emerald-800">
                          <span>{t(methods[payment.method])}{payment.note ? ` · ${payment.note}` : ''} · {new Date(payment.created_at).toLocaleDateString('ar-DZ-u-nu-latn')}</span><span>{money(payment.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {item.status === 'open' && (
                    <div className="space-y-2 border-t border-teal-100 pt-3">
                      <div className="flex flex-wrap items-end gap-2">
                        <label className="font-bold text-slate-700">{t('المبلغ (DA)')}
                          <input type="number" min={1} inputMode="numeric" className={`${input} w-36`} value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></label>
                        <label className="font-bold text-slate-700">{t('الطريقة')}
                          <select className={input} value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>
                            {Object.entries(methods).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
                          </select></label>
                        <label className="min-w-40 flex-1 font-bold text-slate-700">{t('ملاحظة')}
                          <input maxLength={300} className={input} value={pay.note} onChange={(e) => setPay({ ...pay, note: e.target.value })} /></label>
                        <button type="button" disabled={busy || !pay.amount} className={teal} onClick={() => void submitPay(item)}>{t('تسجيل دفعة')}</button>
                        <button type="button" className={ghost} onClick={() => setPay({ ...pay, amount: String(item.total - item.paid) })}>{t('المتبقي كاملاً')}</button>
                      </div>
                      {item.paid === 0 && (
                        <button type="button" disabled={busy} className={ghost} onClick={() => void act({ action: 'hospital-invoice-cancel', id: item.id }, t('أُلغيت الفاتورة.'))}>{t('إلغاء الفاتورة')}</button>
                      )}
                    </div>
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
