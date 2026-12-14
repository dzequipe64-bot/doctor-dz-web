'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Notice, PageFrame, SignInPrompt, useVerifiedProfile } from '@/app/phase2-ui';
import { invokeFirebaseFunction } from '@/lib/supabase';

type InventoryItem = {
  id: string;
  name: string;
  category: string;
  dci: string;
  active_ingredient: string;
  concentration: string;
  dosage_form: string;
  package_size: string;
  manufacturer: string;
  barcode: string;
  legal_category: string;
  stock_quantity: number;
  price_dzd: number;
  purchase_price_dzd: number;
  minimum_stock: number;
  maximum_stock: number;
  storage_location: string;
  active: boolean;
  archived_at: string | null;
  updated_at: string;
};

type PharmacyProfile = {
  full_name: string;
  email: string | null;
  phone: string | null;
  wilaya: string | null;
  municipality: string | null;
  pharmacy_address: string | null;
  latitude: number | null;
  longitude: number | null;
  pharmacy_responsible_name: string | null;
  pharmacy_license_number: string | null;
  pharmacy_license_type: string | null;
  pharmacy_working_hours: string | null;
  pharmacy_on_call_hours: string | null;
  directory_visible: boolean;
};

type Dashboard = {
  counts: { active_inventory: number; low_stock: number };
  inventory: InventoryItem[];
  profile: PharmacyProfile;
};

function formatTime(value: string) {
  return new Intl.DateTimeFormat('ar-DZ-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

async function callPharmacy(user: NonNullable<ReturnType<typeof useVerifiedProfile>['user']>, body: Record<string, unknown>) {
  const { data, error } = await invokeFirebaseFunction(user, 'pharmacy-operations', { body });
  if (error) {
    const status = typeof error.context === 'object' && error.context !== null && 'status' in error.context
      ? Number(error.context.status)
      : 0;
    if (error.context instanceof Response) {
      try {
        const payload = await error.context.json() as { error?: string };
        if (payload.error) throw new Error(payload.error);
      } catch (caught) {
        if (caught instanceof Error) throw caught;
      }
    }
    if (status === 401) throw new Error('انتهت جلسة الصيدلية أو تعذر التحقق منها. سجّل الدخول مجدداً.');
    if (status === 403) throw new Error('حساب الصيدلية غير معتمد لهذه العملية.');
    if (status === 404) throw new Error('خدمة الصيدلية غير منشورة حالياً. يلزم نشر pharmacy-operations على Supabase.');
    if (status >= 500) throw new Error('خدمة الصيدلية متاحة جزئياً وتعذر إكمال الطلب الآن. حاول مرة أخرى.');
    throw new Error(error.message === 'Failed to send a request to the Edge Function'
      ? 'تعذر الاتصال بخدمة الصيدلية. تحقق من الاتصال ثم أعد تحميل الصفحة.'
      : error.message);
  }
  if (data?.error) throw new Error(String(data.error));
  return data;
}

export default function PharmacyPage() {
  const auth = useVerifiedProfile('pharmacy');
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<InventoryItem | null>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'catalog' | 'profile'>('overview');

  const loadDashboard = useCallback(async () => {
    if (!auth.user || !auth.profile) return;
    setLoading(true);
    setError('');
    try {
      const data = await callPharmacy(auth.user, { action: 'dashboard' }) as Dashboard;
      setDashboard(data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحميل لوحة الصيدلية.');
    } finally {
      setLoading(false);
    }
  }, [auth.user, auth.profile]);

  useEffect(() => { void loadDashboard(); }, [loadDashboard]);

  async function saveProduct(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth.user) return;
    setBusy('product');
    setError('');
    setNotice('');
    const form = new FormData(event.currentTarget);
    try {
      await callPharmacy(auth.user, {
        action: 'save-product',
        inventory_id: editing?.id ?? null,
        name: String(form.get('name') ?? ''),
        category: String(form.get('category') ?? ''),
        dci: String(form.get('dci') ?? ''),
        active_ingredient: String(form.get('active_ingredient') ?? ''),
        concentration: String(form.get('concentration') ?? ''),
        dosage_form: String(form.get('dosage_form') ?? ''),
        package_size: String(form.get('package_size') ?? ''),
        manufacturer: String(form.get('manufacturer') ?? ''),
        barcode: String(form.get('barcode') ?? ''),
        purchase_price_dzd: editing?.purchase_price_dzd ?? 0,
        sale_price_dzd: editing?.price_dzd ?? 1,
        minimum_stock: Number(form.get('minimum_stock')),
        maximum_stock: Number(form.get('maximum_stock')),
        storage_location: String(form.get('storage_location') ?? ''),
        legal_category: String(form.get('legal_category') ?? ''),
        active: form.get('active') === 'on',
      });
      setEditing(null);
      setNotice(editing ? 'تم تحديث بيانات الدواء.' : 'تمت إضافة الدواء إلى الكتالوج العام.');
      await loadDashboard();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر حفظ الدواء.');
    } finally {
      setBusy('');
    }
  }

  async function archiveProduct(item: InventoryItem) {
    if (!auth.user || !window.confirm(`أرشفة «${item.name}» دون حذف سجله؟`)) return;
    setBusy(item.id);
    setError('');
    setNotice('');
    try {
      await callPharmacy(auth.user, { action: 'archive-product', inventory_id: item.id });
      setNotice('تمت أرشفة الدواء وإزالته من البحث العام.');
      await loadDashboard();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر أرشفة الدواء.');
    } finally {
      setBusy('');
    }
  }

  async function updateAvailability(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth.user) return;
    const form = new FormData(event.currentTarget);
    const inventoryId = String(form.get('inventory_id') ?? '');
    setBusy(`quantity-${inventoryId}`);
    setError('');
    setNotice('');
    try {
      await callPharmacy(auth.user, {
        action: 'update-availability',
        inventory_id: inventoryId,
        quantity: Number(form.get('physical_quantity')),
      });
      setNotice('تم تحديث كمية التوفر.');
      await loadDashboard();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحديث كمية التوفر.');
    } finally {
      setBusy('');
    }
  }

  async function saveProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth.user) return;
    setBusy('profile');
    setError('');
    setNotice('');
    const form = new FormData(event.currentTarget);
    try {
      await callPharmacy(auth.user, {
        action: 'save-profile',
        full_name: String(form.get('full_name') ?? ''),
        responsible_name: String(form.get('responsible_name') ?? ''),
        phone: String(form.get('phone') ?? ''),
        email: String(form.get('email') ?? ''),
        wilaya: String(form.get('wilaya') ?? ''),
        municipality: String(form.get('municipality') ?? ''),
        address: String(form.get('address') ?? ''),
        latitude: form.get('latitude') ? Number(form.get('latitude')) : null,
        longitude: form.get('longitude') ? Number(form.get('longitude')) : null,
        license_number: String(form.get('license_number') ?? ''),
        license_type: String(form.get('license_type') ?? ''),
        working_hours: String(form.get('working_hours') ?? ''),
        on_call_hours: String(form.get('on_call_hours') ?? ''),
        directory_visible: form.get('directory_visible') === 'on',
      });
      setNotice('تم حفظ الملف العام وإعدادات الظهور.');
      await loadDashboard();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر حفظ الملف العام.');
    } finally {
      setBusy('');
    }
  }

  const inventory = dashboard?.inventory ?? [];
  const activeInventory = inventory.filter((item) => item.active && item.archived_at === null);

  return (
    <PageFrame active="pharmacy">
      <div className="pharmacy-page-frame">
        <header className="pharmacy-workspace-header">
          <div>
            <p className="pharmacy-workspace-eyebrow">إدارة الأدوية ومعلومات الصيدلية</p>
            <h1>مساحة الصيدلية</h1>
            <p>حدّث الأدوية المتاحة للبحث العام وبيانات صيدليتك في الدليل.</p>
          </div>
          <Link href="/pharmacy/order" className="pharmacy-patient-route">البحث العام عن الأدوية</Link>
        </header>

        {auth.loading && <Notice kind="info">جارٍ التحقق من الحساب الصيدلي…</Notice>}
        {!auth.loading && !auth.user && !auth.error && <SignInPrompt message="سجّل الدخول بحساب صيدلية معتمد لإدارة الأدوية والملف العام." />}
        {!auth.loading && auth.user && auth.error && <Notice>{auth.error}</Notice>}

        {auth.profile && <div className="pharmacy-dashboard-shell">
          <div className="pharmacy-workspace-main">
            {(error || notice) && <div className="mb-4"><Notice kind={error ? 'error' : 'success'}>{error || notice}</Notice></div>}

            <nav className="pharmacy-tab-bar" aria-label="أقسام مساحة الصيدلية">
              {([
                ['overview', 'نظرة عامة'],
                ['catalog', 'الأدوية والتوفر'],
                ['profile', 'الملف العام'],
              ] as const).map(([tab, label]) => (
                <button key={tab} type="button" role="tab" aria-selected={activeTab === tab} className={activeTab === tab ? 'is-active' : ''} onClick={() => setActiveTab(tab)}>
                  {label}
                </button>
              ))}
            </nav>

            {activeTab === 'overview' && <>
              <section className="pharmacy-summary-grid">
                <article className="pharmacy-kpi pharmacy-kpi--mint"><p className="text-sm font-bold text-slate-600">أدوية منشورة</p><p className="mt-2 text-3xl font-black text-brand-deep">{loading ? '—' : dashboard?.counts.active_inventory ?? 0}</p><p className="mt-1 text-xs text-slate-500">تظهر في البحث العام</p></article>
                <article className="pharmacy-kpi pharmacy-kpi--lavender"><p className="text-sm font-bold text-slate-600">تحتاج تحديث التوفر</p><p className="mt-2 text-3xl font-black text-brand-deep">{loading ? '—' : dashboard?.counts.low_stock ?? 0}</p><p className="mt-1 text-xs text-slate-500">كمية عند الحد الأدنى أو أقل</p></article>
                <article className="pharmacy-kpi pharmacy-kpi--sky"><p className="text-sm font-bold text-slate-600">الظهور في دليل الصيدليات</p><p className="mt-2 text-xl font-black text-brand-deep">{dashboard?.profile.directory_visible ? 'مفعّل' : 'غير مفعّل'}</p><p className="mt-1 text-xs text-slate-500">يمكن تعديل هذا الخيار في الملف العام</p></article>
              </section>
              <section className="pharmacy-overview-actions" aria-label="إجراءات سريعة">
                <div><p>إدارة التوفر</p><strong>أضف الأدوية وحدّث توفرها للمرضى</strong></div>
                <button type="button" onClick={() => { setEditing(null); setActiveTab('catalog'); }}>إضافة دواء</button>
                <button type="button" onClick={() => setActiveTab('profile')}>تحديث بيانات الدليل</button>
                <Link href="/pharmacy/order">فتح البحث العام</Link>
              </section>
            </>}

            {activeTab === 'catalog' && <>
              <section id="pharmacy-products" className="pharmacy-inventory-form">
                <div className="flex items-start justify-between gap-3">
                  <div><p className="text-xs font-bold text-sky-700">كتالوج الأدوية</p><h2 className="mt-1 text-xl font-black text-brand-deep">{editing ? 'تعديل بيانات الدواء' : 'إضافة دواء'}</h2></div>
                  {editing && <button type="button" onClick={() => setEditing(null)} className="text-xs font-bold text-slate-500">إلغاء</button>}
                </div>
                <form key={editing?.id ?? 'new'} onSubmit={saveProduct} className="mt-4 space-y-3">
                  <label className="block"><span className="pharmacy-field-label">الاسم التجاري</span><input name="name" required defaultValue={editing?.name ?? ''} /></label>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block"><span className="pharmacy-field-label">DCI / الاسم العلمي</span><input name="dci" defaultValue={editing?.dci ?? ''} /></label>
                    <label className="block"><span className="pharmacy-field-label">المادة الفعالة</span><input name="active_ingredient" defaultValue={editing?.active_ingredient ?? ''} /></label>
                    <label className="block"><span className="pharmacy-field-label">التركيز</span><input name="concentration" defaultValue={editing?.concentration ?? ''} /></label>
                    <label className="block"><span className="pharmacy-field-label">الشكل الصيدلاني</span><input name="dosage_form" defaultValue={editing?.dosage_form ?? ''} /></label>
                    <label className="block"><span className="pharmacy-field-label">العبوة</span><input name="package_size" defaultValue={editing?.package_size ?? ''} /></label>
                    <label className="block"><span className="pharmacy-field-label">الشركة المصنعة</span><input name="manufacturer" defaultValue={editing?.manufacturer ?? ''} /></label>
                    <label className="block"><span className="pharmacy-field-label">الباركود</span><input name="barcode" defaultValue={editing?.barcode ?? ''} /></label>
                    <label className="block"><span className="pharmacy-field-label">التصنيف القانوني</span><input name="legal_category" defaultValue={editing?.legal_category ?? ''} /></label>
                    <label className="block"><span className="pharmacy-field-label">الفئة</span><input name="category" defaultValue={editing?.category ?? ''} /></label>
                    <label className="block"><span className="pharmacy-field-label">مكان التخزين</span><input name="storage_location" defaultValue={editing?.storage_location ?? ''} /></label>
                    <label className="block"><span className="pharmacy-field-label">الحد الأدنى للتوفر</span><input name="minimum_stock" type="number" min="0" max="100000" required defaultValue={editing?.minimum_stock ?? 5} /></label>
                    <label className="block"><span className="pharmacy-field-label">الحد الأقصى</span><input name="maximum_stock" type="number" min="0" max="100000" required defaultValue={editing?.maximum_stock ?? 100} /></label>
                  </div>
                  <label className="flex items-center gap-3 rounded-xl bg-sky-50 px-4 py-3 text-sm font-bold"><input name="active" type="checkbox" defaultChecked={editing ? editing.active : true} />نشر الدواء في البحث العام</label>
                  <button disabled={busy !== ''} className="focus-ring w-full rounded-full bg-brand-dark px-5 py-3 font-black text-white disabled:opacity-50">{busy === 'product' ? 'جارٍ الحفظ…' : editing ? 'حفظ التعديل' : 'إضافة الدواء'}</button>
                </form>
              </section>

              <section className="pharmacy-inventory-panel mt-3">
                <h2 className="text-xl font-black text-brand-deep">الأدوية المنشورة والتوفر</h2>
                {!activeInventory.length ? <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">لا توجد أدوية منشورة بعد.</p> : (
                  <div className="mt-4 space-y-3">{activeInventory.map((item) => <article key={item.id} className="rounded-xl border border-slate-100 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-[180px] flex-1"><h3 className="font-black text-brand-deep">{item.name}</h3><p className="mt-1 text-xs text-slate-500">{item.dci || item.category || 'بدون تصنيف'} · تحديث {formatTime(item.updated_at)}</p></div>
                      <p className={item.stock_quantity <= item.minimum_stock ? 'text-sm font-bold text-amber-800' : 'text-sm text-slate-600'}>حالة التوفر: {item.stock_quantity > 0 ? 'متوفر' : 'غير متوفر'}</p>
                      <div className="flex gap-2"><button type="button" onClick={() => setEditing(item)} className="rounded-full border border-sky-200 px-3 py-2 text-xs font-bold">تعديل</button><button type="button" onClick={() => void archiveProduct(item)} disabled={busy !== ''} className="rounded-full border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600">أرشفة</button></div>
                    </div>
                    <form onSubmit={updateAvailability} className="mt-3 flex flex-wrap items-end gap-3 border-t border-slate-100 pt-3">
                      <input type="hidden" name="inventory_id" value={item.id} />
                      <label className="block"><span className="pharmacy-field-label">الكمية المتاحة</span><input name="physical_quantity" type="number" min="0" max="100000" required defaultValue={item.stock_quantity} /></label>
                      <button disabled={busy !== ''} className="rounded-full border border-sky-200 px-4 py-2 text-sm font-bold text-brand-dark disabled:opacity-50">{busy === `quantity-${item.id}` ? 'جارٍ التحديث…' : 'تحديث التوفر'}</button>
                    </form>
                  </article>)}</div>
                )}
              </section>
            </>}

            {activeTab === 'profile' && <section id="pharmacy-profile" className="pharmacy-orders-panel">
              <h2 className="text-xl font-black text-brand-deep">معلومات الصيدلية والدليل</h2>
              <p className="mt-2 text-sm leading-6 text-slate-600">تُستخدم هذه البيانات في دليل الصيدليات والبحث العام عن الأدوية.</p>
              <form onSubmit={saveProfile} className="mt-4 grid gap-3 sm:grid-cols-2">
                <label className="block"><span className="pharmacy-field-label">اسم الصيدلية</span><input name="full_name" required defaultValue={dashboard?.profile.full_name ?? auth.profile.full_name} /></label>
                <label className="block"><span className="pharmacy-field-label">الصيدلي المسؤول</span><input name="responsible_name" defaultValue={dashboard?.profile.pharmacy_responsible_name ?? ''} /></label>
                <label className="block"><span className="pharmacy-field-label">الهاتف</span><input name="phone" defaultValue={dashboard?.profile.phone ?? ''} /></label>
                <label className="block"><span className="pharmacy-field-label">البريد الإلكتروني</span><input name="email" type="email" defaultValue={dashboard?.profile.email ?? ''} /></label>
                <label className="block"><span className="pharmacy-field-label">الولاية</span><input name="wilaya" defaultValue={dashboard?.profile.wilaya ?? ''} /></label>
                <label className="block"><span className="pharmacy-field-label">البلدية</span><input name="municipality" defaultValue={dashboard?.profile.municipality ?? ''} /></label>
                <label className="sm:col-span-2 block"><span className="pharmacy-field-label">العنوان الدقيق</span><input name="address" required defaultValue={dashboard?.profile.pharmacy_address ?? ''} /></label>
                <label className="block"><span className="pharmacy-field-label">خط العرض GPS</span><input name="latitude" type="number" step="any" defaultValue={dashboard?.profile.latitude ?? ''} /></label>
                <label className="block"><span className="pharmacy-field-label">خط الطول GPS</span><input name="longitude" type="number" step="any" defaultValue={dashboard?.profile.longitude ?? ''} /></label>
                <label className="block"><span className="pharmacy-field-label">رقم الترخيص</span><input name="license_number" defaultValue={dashboard?.profile.pharmacy_license_number ?? ''} /></label>
                <label className="block"><span className="pharmacy-field-label">نوع الترخيص</span><input name="license_type" defaultValue={dashboard?.profile.pharmacy_license_type ?? ''} /></label>
                <label className="block"><span className="pharmacy-field-label">أوقات العمل</span><input name="working_hours" defaultValue={dashboard?.profile.pharmacy_working_hours ?? ''} /></label>
                <label className="block"><span className="pharmacy-field-label">أوقات المناوبة</span><input name="on_call_hours" defaultValue={dashboard?.profile.pharmacy_on_call_hours ?? ''} /></label>
                <label className="sm:col-span-2 flex items-center gap-3 rounded-xl bg-sky-50 px-4 py-3 text-sm font-bold"><input name="directory_visible" type="checkbox" defaultChecked={dashboard?.profile.directory_visible ?? false} />إظهار الصيدلية في الدليل العام بعد التحقق والتفعيل</label>
                <button disabled={busy !== ''} className="sm:col-span-2 rounded-full bg-brand-dark px-5 py-3 text-sm font-bold text-white disabled:opacity-50">{busy === 'profile' ? 'جارٍ الحفظ…' : 'حفظ الملف العام'}</button>
              </form>
            </section>}
          </div>
        </div>}
      </div>
    </PageFrame>
  );
}
