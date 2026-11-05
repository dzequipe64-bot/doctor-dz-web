'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Notice, PageFrame, SignInPrompt, useVerifiedProfile } from '@/app/phase2-ui';
import { invokeFirebaseFunction } from '@/lib/supabase';

type Pharmacy = { user_id: string; full_name: string; wilaya: string | null };
type Product = { id: string; pharmacy_id: string; name: string; category: string; stock_quantity: number; price_dzd: number };
type CartLine = { inventory_id: string; quantity: number };
type OrderLine = { id: string; name_snapshot: string; quantity: number; unit_price_dzd: number };
type Order = {
  id: string;
  pharmacy_name: string;
  status: string;
  delivery_method: 'pickup' | 'delivery';
  total_dzd: number;
  created_at: string;
  items: OrderLine[];
};
type Catalog = { pharmacies: Pharmacy[]; inventory: Product[]; orders: Order[] };

const statusNames: Record<string, string> = {
  pending: 'بانتظار تأكيد الصيدلية',
  accepted: 'قيد التحضير',
  ready: 'جاهز للاستلام',
  out_for_delivery: 'خرج للتوصيل',
  completed: 'مكتمل',
  canceled: 'ملغى',
};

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
        // Keep the original function error when its response is not JSON.
      }
    }
    throw new Error(detail);
  }
  if (data?.error) throw new Error(String(data.error));
  return data;
}

export default function PharmacyOrderPage() {
  const auth = useVerifiedProfile('patient');
  const [catalog, setCatalog] = useState<Catalog>({ pharmacies: [], inventory: [], orders: [] });
  const [selectedPharmacy, setSelectedPharmacy] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [deliveryMethod, setDeliveryMethod] = useState<'pickup' | 'delivery'>('pickup');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadCatalog = useCallback(async (pharmacyId: string) => {
    if (!auth.user || !auth.profile) return;
    setLoading(true);
    setError('');
    try {
      const data = await callPharmacy(auth.user, { action: 'catalog', pharmacy_id: pharmacyId || undefined }) as Catalog;
      setCatalog(data);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setLoading(false);
    }
  }, [auth.user, auth.profile]);

  useEffect(() => { void loadCatalog(''); }, [loadCatalog]);

  const cartTotal = useMemo(() => cart.reduce((total, line) => {
    const product = catalog.inventory.find((item) => item.id === line.inventory_id);
    return total + (product?.price_dzd ?? 0) * line.quantity;
  }, 0), [cart, catalog.inventory]);

  function choosePharmacy(pharmacyId: string) {
    setSelectedPharmacy(pharmacyId);
    setCart([]);
    setNotice('');
    void loadCatalog(pharmacyId);
  }

  function addProduct(product: Product) {
    setCart((current) => {
      const existing = current.find((line) => line.inventory_id === product.id);
      if (existing) {
        if (existing.quantity >= product.stock_quantity) return current;
        return current.map((line) => line.inventory_id === product.id ? { ...line, quantity: line.quantity + 1 } : line);
      }
      return [...current, { inventory_id: product.id, quantity: 1 }];
    });
  }

  function setQuantity(product: Product, quantity: number) {
    if (quantity <= 0) {
      setCart((current) => current.filter((line) => line.inventory_id !== product.id));
      return;
    }
    setCart((current) => current.map((line) => line.inventory_id === product.id
      ? { ...line, quantity: Math.min(quantity, product.stock_quantity) }
      : line));
  }

  async function submitOrder(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth.user || !selectedPharmacy || cart.length === 0) return;
    setBusy('order');
    setError('');
    setNotice('');
    try {
      await callPharmacy(auth.user, {
        action: 'create-order',
        pharmacy_id: selectedPharmacy,
        items: cart,
        delivery_method: deliveryMethod,
        delivery_address: deliveryMethod === 'delivery' ? address.trim() : null,
        delivery_contact_phone: deliveryMethod === 'delivery' ? phone.trim() : null,
      });
      setCart([]);
      setAddress('');
      setPhone('');
      setNotice('تم إرسال الطلب إلى الصيدلية وحجز الكميات المطلوبة من مخزونها.');
      await loadCatalog(selectedPharmacy);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy('');
    }
  }

  async function cancelOrder(order: Order) {
    if (!auth.user || !window.confirm('إلغاء هذا الطلب؟ لا يمكن إلغاء الطلب بعد بدء تحضيره.')) return;
    setBusy(order.id);
    setError('');
    setNotice('');
    try {
      await callPharmacy(auth.user, { action: 'update-order', order_id: order.id, status: 'canceled' });
      setNotice('أُلغي الطلب وأُعيدت كميته إلى مخزون الصيدلية.');
      await loadCatalog(selectedPharmacy);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy('');
    }
  }

  const chosen = catalog.pharmacies.find((pharmacy) => pharmacy.user_id === selectedPharmacy);

  return (
    <PageFrame active="patient" navActive="patient-order">
      <header className="mb-8 border-b border-sky-100 pb-7">
        <p className="text-sm font-extrabold tracking-wide text-sky-700">خدمة الصيدليات · طلب مباشر من مخزون منشور</p>
        <h1 className="mt-2 text-3xl font-black text-brand-deep sm:text-4xl">طلب من صيدلية</h1>
        <p className="mt-2 max-w-3xl leading-7 text-slate-600">اختر صيدلية منشورة، أضف الأصناف المتاحة، ثم تابع حالة الطلب من هنا. لا يُرسل التطبيق دفعة ولا يحجز خدمة توصيل.</p>
      </header>

      {auth.loading && <Notice kind="info">جارٍ التحقق من حساب المريض…</Notice>}
      {!auth.loading && !auth.user && auth.error && <Notice>{auth.error}</Notice>}
      {!auth.loading && !auth.user && !auth.error && <SignInPrompt message="سجّل الدخول بحساب مريض معتمد لعرض الصيدليات وإنشاء طلب." />}
      {!auth.loading && auth.user && auth.error && <Notice>{auth.error}</Notice>}

      {auth.profile && <>
        {(error || notice) && <div className="mb-5"><Notice kind={error ? 'error' : 'success'}>{error || notice}</Notice></div>}
        <div className="grid items-start gap-6 lg:grid-cols-[0.85fr_1.15fr]">
          <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-6">
            <p className="text-xs font-bold text-sky-700">دليل الصيدليات المشاركة</p>
            <h2 className="mt-1 text-xl font-black text-brand-deep">اختر صيدلية</h2>
            {loading && catalog.pharmacies.length === 0 ? <p className="py-6 text-sm text-slate-500">جارٍ تحميل القائمة…</p> : catalog.pharmacies.length ? (
              <div className="mt-4 space-y-3">{catalog.pharmacies.map((pharmacy) => <button key={pharmacy.user_id} type="button" onClick={() => choosePharmacy(pharmacy.user_id)} className={`focus-ring w-full rounded-2xl border p-4 text-right transition ${selectedPharmacy === pharmacy.user_id ? 'border-sky-400 bg-sky-50 shadow-sm' : 'border-slate-200 bg-white hover:border-sky-200 hover:bg-sky-50/40'}`}>
                <span className="block font-black text-brand-deep">{pharmacy.full_name}</span>
                <span className="mt-1 block text-sm text-slate-600">{pharmacy.wilaya || 'الولاية غير محددة'}</span>
              </button>)}</div>
            ) : loading ? null : <div className="mt-4 rounded-2xl border border-dashed border-sky-200 bg-sky-50/50 p-5 text-center"><p className="font-bold text-brand-deep">لا توجد صيدليات منشورة للطلب حالياً</p><p className="mt-2 text-sm leading-6 text-slate-600">يعرض هذا المسار الصيدليات المعتمدة التي اختارت الظهور في الدليل فقط.</p></div>}
            {chosen && <div className="mt-4 rounded-xl bg-sky-50 px-4 py-3 text-sm text-slate-700"><b>المختارة:</b> {chosen.full_name}</div>}
          </section>

          <div className="space-y-6">
            {selectedPharmacy && <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold text-sky-700">قائمة الصيدلية الفعلية</p><h2 className="mt-1 text-xl font-black text-brand-deep">الأصناف المتاحة</h2></div><button type="button" onClick={() => void loadCatalog(selectedPharmacy)} disabled={loading} className="focus-ring rounded-full border border-sky-200 px-4 py-2 text-sm font-bold text-brand-dark disabled:opacity-50">{loading ? 'جارٍ التحديث…' : 'تحديث المخزون'}</button></div>
              <p className="mt-2 text-sm leading-6 text-slate-600">تعرض القائمة الكمية والسعر اللذين أدخلتهما الصيدلية؛ تؤكد الصيدلية التوفر والمتطلبات النظامية قبل التسليم.</p>
              {loading ? <p className="py-6 text-sm text-slate-500">جارٍ تحميل الأصناف…</p> : catalog.inventory.length === 0 ? <div className="mt-4 rounded-xl bg-slate-50 p-5 text-sm leading-6 text-slate-600">لا توجد أصناف نشطة ومتاحة في هذه الصيدلية حالياً.</div> : (
                <div className="mt-4 space-y-3">{catalog.inventory.map((product) => {
                  const quantity = cart.find((line) => line.inventory_id === product.id)?.quantity ?? 0;
                  return <article key={product.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-100 p-4">
                    <div className="min-w-[170px] flex-1"><h3 className="font-black text-brand-deep">{product.name}</h3><p className="mt-1 text-xs text-slate-500">{product.category || 'دون تصنيف'} · المتاح {product.stock_quantity}</p></div>
                    <strong className="text-sm text-brand-dark">{money(product.price_dzd)}</strong>
                    {quantity ? <div className="flex items-center gap-2"><button type="button" aria-label={`تقليل كمية ${product.name}`} onClick={() => setQuantity(product, quantity - 1)} className="focus-ring h-9 w-9 rounded-full border border-sky-200 font-bold text-brand-dark">−</button><span className="min-w-6 text-center font-black">{quantity}</span><button type="button" aria-label={`زيادة كمية ${product.name}`} disabled={quantity >= product.stock_quantity} onClick={() => addProduct(product)} className="focus-ring h-9 w-9 rounded-full border border-sky-200 font-bold text-brand-dark disabled:opacity-40">＋</button></div> : <button type="button" onClick={() => addProduct(product)} className="focus-ring rounded-full bg-brand-dark px-4 py-2 text-sm font-bold text-white hover:bg-brand-deep">إضافة</button>}
                  </article>;
                })}</div>
              )}
            </section>}

            {selectedPharmacy && <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-6">
              <h2 className="text-xl font-black text-brand-deep">مراجعة الطلب</h2>
              {!cart.length ? <p className="mt-3 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">أضف صنفاً من القائمة لتكوين طلبك.</p> : <>
                <ul className="mt-3 divide-y divide-slate-100">{cart.map((line) => {
                  const product = catalog.inventory.find((item) => item.id === line.inventory_id);
                  if (!product) return null;
                  return <li key={line.inventory_id} className="flex justify-between gap-3 py-3 text-sm"><span>{product.name} · {line.quantity}</span><span className="font-bold">{money(product.price_dzd * line.quantity)}</span></li>;
                })}</ul>
                <p className="mt-3 flex justify-between border-t border-slate-100 pt-4 text-sm"><span className="font-bold text-slate-600">مجموع الأصناف المسجل</span><strong className="text-brand-deep">{money(cartTotal)}</strong></p>
                <form onSubmit={submitOrder} className="mt-4 space-y-4">
                  <label className="block"><span className="mb-2 block text-sm font-extrabold text-slate-700">طريقة الاستلام</span><select value={deliveryMethod} onChange={(event) => setDeliveryMethod(event.target.value as 'pickup' | 'delivery')} className="focus-ring w-full rounded-[14px] border border-slate-200 bg-white px-4 py-3"><option value="pickup">الاستلام من الصيدلية</option><option value="delivery">طلب توصيل — التنسيق خارج التطبيق</option></select></label>
                  {deliveryMethod === 'delivery' && <>
                    <label className="block"><span className="mb-2 block text-sm font-extrabold text-slate-700">عنوان التوصيل</span><textarea required minLength={8} maxLength={500} value={address} onChange={(event) => setAddress(event.target.value)} rows={3} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3" /></label>
                    <label className="block"><span className="mb-2 block text-sm font-extrabold text-slate-700">رقم اتصال للتنسيق</span><input required minLength={6} maxLength={32} type="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3" /></label>
                  </>}
                  <p className="rounded-xl bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-950">طلبك لا يُعد وصفة طبية ولا إثبات دفع. تراجع الصيدلية الطلب والمتطلبات قبل التجهيز؛ لا يوفر التطبيق خدمة توصيل أو دفع إلكتروني.</p>
                  <button disabled={busy !== '' || cart.length === 0} className="focus-ring w-full rounded-full bg-brand-dark px-5 py-3 font-black text-white hover:bg-brand-deep disabled:opacity-50">{busy === 'order' ? 'جارٍ إرسال الطلب…' : 'إرسال الطلب للصيدلية'}</button>
                </form>
              </>}
            </section>}
          </div>
        </div>

        <section className="mt-7 rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold text-sky-700">حسابك فقط</p><h2 className="mt-1 text-xl font-black text-brand-deep">طلباتي الأخيرة</h2></div><button type="button" disabled={loading} onClick={() => void loadCatalog(selectedPharmacy)} className="focus-ring rounded-full border border-sky-200 px-4 py-2 text-sm font-bold text-brand-dark disabled:opacity-50">{loading ? 'جارٍ التحديث…' : 'تحديث الطلبات'}</button></div>
          {loading && catalog.orders.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">جارٍ تحميل الطلبات…</p> : catalog.orders.length === 0 ? <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">لا توجد طلبات بعد.</p> : <div className="mt-4 grid gap-4 md:grid-cols-2">{catalog.orders.map((order) => <article key={order.id} className="rounded-2xl border border-slate-200 p-4">
            <div className="flex flex-wrap justify-between gap-2"><div><h3 className="font-black text-brand-deep">{order.pharmacy_name}</h3><p className="mt-1 text-xs text-slate-500">{formatTime(order.created_at)} · {order.delivery_method === 'delivery' ? 'توصيل' : 'استلام'}</p></div><span className={`h-fit rounded-full px-3 py-1 text-xs font-bold ${order.status === 'canceled' ? 'bg-slate-100 text-slate-600' : order.status === 'completed' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>{statusNames[order.status] ?? order.status}</span></div>
            <ul className="mt-3 space-y-2 border-y border-slate-100 py-3 text-sm text-slate-700">{order.items.map((item) => <li key={item.id} className="flex justify-between gap-3"><span>{item.name_snapshot} × {item.quantity}</span><span>{money(item.unit_price_dzd * item.quantity)}</span></li>)}</ul>
            <p className="mt-3 flex justify-between text-sm"><span className="text-slate-600">المجموع</span><b className="text-brand-deep">{money(order.total_dzd)}</b></p>
            {order.status === 'pending' && <button type="button" disabled={busy !== ''} onClick={() => void cancelOrder(order)} className="focus-ring mt-3 rounded-full border border-rose-200 px-4 py-2 text-sm font-bold text-rose-800 hover:bg-rose-50 disabled:opacity-50">{busy === order.id ? 'جارٍ الإلغاء…' : 'إلغاء الطلب'}</button>}
          </article>)}</div>}
        </section>
      </>}
    </PageFrame>
  );
}
