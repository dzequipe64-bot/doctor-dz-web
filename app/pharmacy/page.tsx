'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Notice, PageFrame, SignInPrompt, useVerifiedProfile } from '@/app/phase2-ui';
import { invokeFirebaseFunction } from '@/lib/supabase';

type InventoryItem = {
  id: string;
  name: string;
  category: string;
  stock_quantity: number;
  price_dzd: number;
  active: boolean;
  updated_at: string;
};
type OrderLine = { id: string; name_snapshot: string; quantity: number; unit_price_dzd: number };
type Order = {
  id: string;
  patient_name: string;
  status: string;
  delivery_method: 'pickup' | 'delivery';
  delivery_address: string | null;
  delivery_contact_phone: string | null;
  total_dzd: number;
  created_at: string;
  items: OrderLine[];
};
type Activity = { id: string; event_type: string; quantity_delta: number; note: string; item_name: string; created_at: string };
type Dashboard = {
  counts: { active_inventory: number; active_orders: number; low_stock: number };
  inventory: InventoryItem[];
  orders: Order[];
  activity: Activity[];
};
type InventoryDraft = { id?: string; name: string; category: string; stock_quantity: string; price_dzd: string; active: boolean };

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : 'تعذر إتمام العملية. حاول مجدداً.';
}

function money(value: number) {
  return `${new Intl.NumberFormat('ar-DZ').format(value)} دج`;
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat('ar-DZ', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

async function callPharmacy(user: NonNullable<ReturnType<typeof useVerifiedProfile>['user']>, body: Record<string, unknown>) {
  const { data, error } = await invokeFirebaseFunction(user, 'pharmacy-operations', { body });
  if (error) {
    let detail = error.message;
    if (error.context instanceof Response) {
      try {
        const payload = await error.context.json() as { error?: string };
        detail = payload.error ?? detail;
      } catch {
        // Preserve the original invocation error for non-JSON responses.
      }
    }
    throw new Error(detail);
  }
  if (data?.error) throw new Error(String(data.error));
  return data;
}

const statusNames: Record<string, string> = {
  pending: 'بانتظار التأكيد',
  accepted: 'قيد التحضير',
  ready: 'جاهز للاستلام',
  out_for_delivery: 'خرج للتوصيل',
  completed: 'مكتمل',
  canceled: 'ملغى',
};

const emptyDraft: InventoryDraft = { name: '', category: '', stock_quantity: '0', price_dzd: '', active: true };

export default function PharmacyPage() {
  const auth = useVerifiedProfile('pharmacy');
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [draft, setDraft] = useState<InventoryDraft>(emptyDraft);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadDashboard = useCallback(async () => {
    if (!auth.user || !auth.profile) return;
    setLoading(true);
    setError('');
    try {
      const data = await callPharmacy(auth.user, { action: 'dashboard' });
      setDashboard(data as Dashboard);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setLoading(false);
    }
  }, [auth.user, auth.profile]);

  useEffect(() => { void loadDashboard(); }, [loadDashboard]);

  async function saveInventory(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth.user) return;
    setBusy('inventory');
    setError('');
    setNotice('');
    const form = new FormData(event.currentTarget);
    const body = {
      action: 'save-inventory',
      inventory_id: draft.id,
      name: String(form.get('name') ?? '').trim(),
      category: String(form.get('category') ?? '').trim(),
      stock_quantity: Number(form.get('stock_quantity')),
      price_dzd: Number(form.get('price_dzd')),
      active: form.get('active') === 'on',
    };
    try {
      await callPharmacy(auth.user, body);
      setDraft(emptyDraft);
      setNotice(draft.id ? 'تم تحديث الصنف وتسجيل حركة المخزون.' : 'تمت إضافة الصنف إلى مخزون صيدليتك.');
      await loadDashboard();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy('');
    }
  }

  async function updateOrder(order: Order, status: string) {
    if (!auth.user) return;
    const actionText = status === 'canceled' ? 'إلغاء الطلب وإعادة الكمية إلى المخزون؟' : `تغيير حالة الطلب إلى «${statusNames[status]}»؟`;
    if (!window.confirm(actionText)) return;
    setBusy(order.id);
    setError('');
    setNotice('');
    try {
      await callPharmacy(auth.user, { action: 'update-order', order_id: order.id, status });
      setNotice('تم تحديث حالة الطلب وتسجيل الإجراء.');
      await loadDashboard();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy('');
    }
  }

  const inventory = dashboard?.inventory ?? [];
  const orders = dashboard?.orders ?? [];
  return (
    <PageFrame active="pharmacy">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-5 border-b border-sky-100 pb-7">
        <div>
          <p className="text-sm font-extrabold tracking-wide text-sky-700">تشغيل الصيدلية · الطلبات والمخزون</p>
          <h1 className="mt-2 text-3xl font-black text-brand-deep sm:text-4xl">مساحة الصيدلية</h1>
          <p className="mt-2 max-w-2xl leading-7 text-slate-600">أدر قائمة الأصناف وتابع الطلبات الفعلية المرتبطة بحساب صيدليتك فقط.</p>
        </div>
        <Link href="/pharmacy/order" className="focus-ring rounded-full border border-sky-200 bg-white px-5 py-3 text-sm font-bold text-brand-dark hover:bg-sky-50">عرض مسار طلب المريض</Link>
      </header>

      {auth.loading && <Notice kind="info">جارٍ التحقق من الحساب الصيدلي…</Notice>}
      {!auth.loading && !auth.user && auth.error && <Notice>{auth.error}</Notice>}
      {!auth.loading && !auth.user && !auth.error && <SignInPrompt message="يجب تسجيل الدخول بحساب صيدلية معتمد للوصول إلى لوحة التشغيل." />}
      {!auth.loading && auth.user && auth.error && <Notice>{auth.error}</Notice>}

      {auth.profile && <>
        <section className="mb-6 grid gap-4 sm:grid-cols-3" aria-label="ملخص بيانات التشغيل">
          <article className="rounded-2xl border border-sky-100 bg-white p-5 shadow-sm">
            <p className="text-sm font-bold text-slate-600">أصناف نشطة</p>
            <p className="mt-2 text-3xl font-black text-brand-deep">{loading ? '—' : dashboard?.counts.active_inventory ?? 0}</p>
            <p className="mt-1 text-xs text-slate-500">من سجلات مخزون حسابك</p>
          </article>
          <article className="rounded-2xl border border-sky-100 bg-white p-5 shadow-sm">
            <p className="text-sm font-bold text-slate-600">طلبات قيد الإجراء</p>
            <p className="mt-2 text-3xl font-black text-brand-deep">{loading ? '—' : dashboard?.counts.active_orders ?? 0}</p>
            <p className="mt-1 text-xs text-slate-500">لا تُعرض بيانات صيدليات أخرى</p>
          </article>
          <article className="rounded-2xl border border-sky-100 bg-white p-5 shadow-sm">
            <p className="text-sm font-bold text-slate-600">مخزون منخفض</p>
            <p className="mt-2 text-3xl font-black text-brand-deep">{loading ? '—' : dashboard?.counts.low_stock ?? 0}</p>
            <p className="mt-1 text-xs text-slate-500">أصناف بكمية ٥ أو أقل</p>
          </article>
        </section>

        {(error || notice) && <div className="mb-5"><Notice kind={error ? 'error' : 'success'}>{error || notice}</Notice></div>}

        <div className="grid items-start gap-6 xl:grid-cols-[0.82fr_1.18fr]">
          <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div><p className="text-xs font-bold text-sky-700">إدارة يدوية</p><h2 className="mt-1 text-xl font-black text-brand-deep">{draft.id ? 'تعديل صنف المخزون' : 'إضافة صنف للمخزون'}</h2></div>
              {draft.id && <button type="button" onClick={() => setDraft(emptyDraft)} className="text-sm font-bold text-slate-500 hover:text-brand-dark">إلغاء التعديل</button>}
            </div>
            <p className="mt-2 text-sm leading-6 text-slate-600">السعر والمخزون اللذان تدخلهما هنا هما المعروضان للمريض. راجع الكمية الفعلية قبل التحديث.</p>
            <form key={draft.id ?? 'new'} onSubmit={saveInventory} className="mt-5 space-y-4">
              <label className="block"><span className="mb-2 block text-sm font-extrabold text-slate-700">اسم الصنف</span><input name="name" required minLength={2} maxLength={160} defaultValue={draft.name} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3" /></label>
              <label className="block"><span className="mb-2 block text-sm font-extrabold text-slate-700">التصنيف <span className="font-normal text-slate-500">(اختياري)</span></span><input name="category" maxLength={80} defaultValue={draft.category} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3" /></label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block"><span className="mb-2 block text-sm font-extrabold text-slate-700">الكمية المتاحة</span><input name="stock_quantity" type="number" min={0} max={100000} step={1} required defaultValue={draft.stock_quantity} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3" /></label>
                <label className="block"><span className="mb-2 block text-sm font-extrabold text-slate-700">السعر (دج)</span><input name="price_dzd" type="number" min={1} max={100000000} step={1} required defaultValue={draft.price_dzd} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3" /></label>
              </div>
              <label className="flex items-center gap-3 rounded-xl bg-sky-50/70 px-4 py-3 text-sm font-bold text-brand-dark"><input name="active" type="checkbox" defaultChecked={draft.active} className="h-4 w-4 accent-sky-600" />عرض الصنف للطلب عند توفره</label>
              <button disabled={busy !== ''} className="focus-ring w-full rounded-full bg-brand-dark px-5 py-3 font-black text-white hover:bg-brand-deep disabled:opacity-50">{busy === 'inventory' ? 'جارٍ الحفظ…' : draft.id ? 'حفظ تحديث الصنف' : 'إضافة إلى المخزون'}</button>
            </form>
          </section>

          <div className="space-y-6">
            <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold text-sky-700">الطلبات الحقيقية فقط</p><h2 className="mt-1 text-xl font-black text-brand-deep">طلبات المرضى</h2></div><button type="button" onClick={() => void loadDashboard()} disabled={loading} className="focus-ring rounded-full border border-sky-200 px-4 py-2 text-sm font-bold text-brand-dark disabled:opacity-50">{loading ? 'جارٍ التحديث…' : 'تحديث القائمة'}</button></div>
              {loading ? <p className="py-8 text-center text-sm text-slate-500">جارٍ تحميل الطلبات والمخزون…</p> : orders.length === 0 ? (
                <div className="mt-5 rounded-2xl border border-dashed border-sky-200 bg-sky-50/50 px-5 py-8 text-center"><h3 className="font-black text-brand-deep">لا توجد طلبات بعد</h3><p className="mt-2 text-sm leading-6 text-slate-600">ستظهر هنا الطلبات التي يرسلها المرضى إلى صيدليتك بعد اعتمادها ونشرها في الدليل.</p></div>
              ) : <div className="mt-5 space-y-4">{orders.map((order) => {
                const nextActions: { status: string; label: string }[] = order.status === 'pending'
                  ? [{ status: 'accepted', label: 'قبول الطلب' }, { status: 'canceled', label: 'إلغاء' }]
                  : order.status === 'accepted'
                    ? [{ status: 'ready', label: 'تجهيز الطلب' }, { status: 'canceled', label: 'إلغاء' }]
                    : order.status === 'ready'
                      ? order.delivery_method === 'delivery'
                        ? [{ status: 'out_for_delivery', label: 'بدء التوصيل' }, { status: 'canceled', label: 'إلغاء' }]
                        : [{ status: 'completed', label: 'تأكيد التسليم' }, { status: 'canceled', label: 'إلغاء' }]
                      : order.status === 'out_for_delivery' ? [{ status: 'completed', label: 'تأكيد التسليم' }] : [];
                return <article key={order.id} className="rounded-2xl border border-slate-200 p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div><p className="font-black text-brand-deep">{order.patient_name}</p><p className="mt-1 text-xs text-slate-500">{formatTime(order.created_at)} · {order.delivery_method === 'delivery' ? 'توصيل' : 'استلام من الصيدلية'}</p></div>
                    <span className={`rounded-full px-3 py-1 text-xs font-bold ${order.status === 'canceled' ? 'bg-slate-100 text-slate-600' : order.status === 'completed' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>{statusNames[order.status] ?? order.status}</span>
                  </div>
                  <ul className="mt-4 space-y-2 border-y border-slate-100 py-3 text-sm text-slate-700">{order.items.map((item) => <li key={item.id} className="flex justify-between gap-3"><span>{item.name_snapshot} <bdi dir="ltr">× {item.quantity}</bdi></span><span className="shrink-0">{money(item.unit_price_dzd * item.quantity)}</span></li>)}</ul>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm"><span className="font-bold text-slate-600">المجموع المسجل</span><strong className="text-brand-deep">{money(order.total_dzd)}</strong></div>
                  {order.delivery_method === 'delivery' && <div className="mt-3 rounded-xl bg-sky-50/70 p-3 text-sm leading-6 text-slate-700"><p><b>العنوان:</b> {order.delivery_address}</p><p><b>رقم الاتصال:</b> <bdi dir="ltr">{order.delivery_contact_phone}</bdi></p></div>}
                  {nextActions.length > 0 && <div className="mt-4 flex flex-wrap gap-2">{nextActions.map((action) => <button key={action.status} type="button" disabled={busy !== ''} onClick={() => void updateOrder(order, action.status)} className={`focus-ring rounded-full px-4 py-2 text-sm font-bold disabled:opacity-50 ${action.status === 'canceled' ? 'border border-rose-200 text-rose-800 hover:bg-rose-50' : 'bg-brand-dark text-white hover:bg-brand-deep'}`}>{busy === order.id ? 'جارٍ التحديث…' : action.label}</button>)}</div>}
                </article>;
              })}</div>}
              <p className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-950">لا يرسل التطبيق أموالاً ولا يتصل بمزوّد توصيل؛ تأكيد الدفع والتوصيل يتم خارج المنصة بين المريض والصيدلية.</p>
            </section>

            <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-6">
              <h2 className="text-xl font-black text-brand-deep">مخزون الصيدلية</h2>
              {loading ? <p className="py-6 text-sm text-slate-500">جارٍ التحميل…</p> : inventory.length === 0 ? <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm leading-6 text-slate-600">لم تُضف أصنافاً بعد. أضف سجلات مخزونك الفعلية لتظهر للمرضى؛ لا توجد عناصر تجريبية.</p> : (
                <div className="mt-4 space-y-3">{inventory.map((item) => <article key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-100 p-4">
                  <div className="min-w-[180px] flex-1"><div className="flex flex-wrap items-center gap-2"><h3 className="font-black text-brand-deep">{item.name}</h3>{!item.active && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600">غير معروض</span>}</div><p className="mt-1 text-xs text-slate-500">{item.category || 'دون تصنيف'} · تحديث {formatTime(item.updated_at)}</p></div>
                  <div className="text-sm"><p className="font-black text-brand-dark">{money(item.price_dzd)}</p><p className={`mt-1 ${item.stock_quantity <= 5 ? 'font-bold text-amber-800' : 'text-slate-500'}`}>المتاح: {item.stock_quantity}</p></div>
                  <button type="button" onClick={() => setDraft({ id: item.id, name: item.name, category: item.category, stock_quantity: String(item.stock_quantity), price_dzd: String(item.price_dzd), active: item.active })} className="focus-ring rounded-full border border-sky-200 px-4 py-2 text-sm font-bold text-brand-dark hover:bg-sky-50">تعديل</button>
                </article>)}</div>
              )}
            </section>

            <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-6">
              <h2 className="text-xl font-black text-brand-deep">آخر حركات المخزون</h2>
              {loading ? <p className="py-5 text-sm text-slate-500">جارٍ تحميل النشاط…</p> : dashboard?.activity.length ? <ul className="mt-4 divide-y divide-slate-100">{dashboard.activity.map((event) => <li key={event.id} className="flex flex-wrap justify-between gap-2 py-3 text-sm"><span className="font-bold text-slate-700">{event.item_name} · {event.note || (event.quantity_delta > 0 ? 'زيادة كمية' : 'تغيير مخزون')}</span><span className="text-slate-500"><bdi dir="ltr">{event.quantity_delta > 0 ? '+' : ''}{event.quantity_delta}</bdi> · {formatTime(event.created_at)}</span></li>)}</ul> : <p className="mt-4 text-sm leading-6 text-slate-600">سيظهر النشاط بعد إضافة الأصناف أو تعديل المخزون أو تخصيص طلب.</p>}
            </section>
          </div>
        </div>
      </>}
    </PageFrame>
  );
}
