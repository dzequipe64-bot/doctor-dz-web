'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { FacilityLocaleToggle, useFacilityLocale } from '@/lib/facility-i18n';
import { facilityMediaUrl } from '@/lib/professional-media';
import { requirePublicSupabaseClient, requireSupabaseClient } from '@/lib/supabase';

type Clinic = {
  display_name: string; description: string | null; wilaya: string | null; commune: string | null; address: string | null;
  latitude: number | null; longitude: number | null; phone: string | null; website: string | null;
  working_hours: string | null; has_emergency: boolean | null; logo_path: string | null; services: string[] | null;
};
const card = 'rounded-[24px] border border-sky-100 bg-white p-6 shadow-sm';
const field = 'focus-ring mt-1 w-full rounded-[14px] border border-slate-200 bg-white px-4 py-3 font-normal';
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Algiers' });

export default function PublicClinicPage() {
  const { t, dir } = useFacilityLocale();
  const [id, setId] = useState('');
  const [clinic, setClinic] = useState<Clinic | null>(null);
  const [departments, setDepartments] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [form, setForm] = useState({ date: '', period: 'any', department: '', phone: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('id') ?? '';
    setId(wanted);
    void (async () => {
      try {
        const client = requirePublicSupabaseClient();
        const { data } = await client.from('public_facility_directory')
          .select('display_name, description, wilaya, commune, address, latitude, longitude, phone, website, working_hours, has_emergency, logo_path, services')
          .eq('id', wanted).eq('category', 'clinic').maybeSingle();
        setClinic(data as Clinic | null);
        if (data) {
          const names = await client.rpc('get_public_clinic_departments', { p_id: wanted } as never);
          setDepartments((names.data as string[] | null) ?? []);
        }
      } finally {
        setLoading(false);
      }
    })();
    const app = getFirebaseApp();
    return app ? onAuthStateChanged(getAuth(app), setUser) : undefined;
  }, []);

  const send = async () => {
    setBusy(true);
    setError('');
    const { error: requestError } = await requireSupabaseClient().rpc('create_my_clinic_booking', { p_facility_id: id, p_data: form });
    setBusy(false);
    if (!requestError) { setSent(true); return; }
    const messages: Record<string, string> = {
      '42501': 'طلب المواعيد متاح لحسابات المرضى فقط.', '23505': 'لديك طلب قيد الانتظار لدى هذه العيادة.',
      '54000': 'بلغت الحد الأقصى للطلبات. أعد المحاولة لاحقاً.', '22023': 'راجع التاريخ ورقم الهاتف.',
    };
    setError(t(messages[requestError.code] ?? 'تعذر إرسال الطلب.'));
  };

  const logo = facilityMediaUrl(clinic?.logo_path ?? null);

  return (
    <main dir={dir} className="section-shell mx-auto min-h-screen max-w-3xl space-y-5 py-10">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <FacilityLocaleToggle />
        <Link href="/directory?category=clinic" className="rounded-full border border-sky-200 bg-white px-5 py-2.5 text-sm font-bold text-brand-dark">{t('العيادات')}</Link>
      </header>
      {loading && <p className="py-10 text-center text-slate-500">{t('جارٍ التحميل…')}</p>}
      {!loading && !clinic && <p className={card}>{t('هذه العيادة غير منشورة حالياً.')}</p>}
      {clinic && (
        <>
          <section className={card}>
            <div className="flex items-center gap-4">
              {logo && <img src={logo} alt="" className="h-20 w-20 rounded-2xl border border-sky-100 object-contain" />}
              <div>
                <h1 className="text-3xl font-black text-brand-deep">{clinic.display_name}</h1>
                <p className="mt-1 text-sm text-slate-600">{[clinic.address, clinic.commune, clinic.wilaya].filter(Boolean).join(' · ')}</p>
                {clinic.has_emergency && <p className="mt-1 text-xs font-bold text-emerald-800">{t('استعجالات')}</p>}
              </div>
            </div>
            {clinic.description && <p className="mt-4 whitespace-pre-line text-sm leading-7 text-slate-700">{clinic.description}</p>}
            {clinic.working_hours && <p className="mt-3 text-sm"><strong>{t('أوقات العمل:')}</strong> {clinic.working_hours}</p>}
            {clinic.phone && <p className="mt-1 text-sm">{t('الهاتف:')} <a dir="ltr" href={`tel:${clinic.phone.replace(/\s+/g, '')}`} className="font-bold text-brand-dark">{clinic.phone}</a></p>}
            <div className="mt-3 flex flex-wrap gap-4 text-sm font-bold text-brand-dark">
              {clinic.latitude != null && clinic.longitude != null && <a className="underline" target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${clinic.latitude}&mlon=${clinic.longitude}#map=16/${clinic.latitude}/${clinic.longitude}`}>{t('فتح الموقع على الخريطة')}</a>}
              {clinic.website?.startsWith('https://') && <a className="underline" target="_blank" rel="noreferrer nofollow" href={clinic.website}>{t('الموقع الإلكتروني')}</a>}
            </div>
          </section>

          {(departments.length > 0 || Boolean(clinic.services?.length)) && (
            <section className={`${card} grid gap-4 text-sm sm:grid-cols-2`}>
              {departments.length > 0 && <div><h2 className="font-black text-brand-deep">{t('الأقسام')}</h2><ul className="mt-2 list-inside list-disc leading-7">{departments.map((name) => <li key={name}>{name}</li>)}</ul></div>}
              {Boolean(clinic.services?.length) && <div><h2 className="font-black text-brand-deep">{t('الخدمات')}</h2><ul className="mt-2 list-inside list-disc leading-7">{clinic.services!.map((name) => <li key={name}>{name}</li>)}</ul></div>}
            </section>
          )}

          <section className={card}>
            <h2 className="text-xl font-black text-brand-deep">{t('طلب موعد')}</h2>
            {sent ? <p role="status" className="mt-3 text-sm font-bold text-emerald-800">{t('أُرسل طلبك. ستحدد العيادة الطبيب والساعة، وتتابع الطلب من صفحة «حسابي».')}</p>
              : !user ? <p className="mt-3 text-sm"><Link href="/auth" className="font-bold text-brand-dark underline">{t('سجّل الدخول بحساب مريض لطلب موعد.')}</Link></p>
                : (
                  <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void send(); }}>
                    <label className="block text-sm font-bold text-slate-700">{t('التاريخ المفضل')}
                      <input type="date" required min={today()} className={field} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
                    </label>
                    <label className="block text-sm font-bold text-slate-700">{t('الفترة')}
                      <select className={field} value={form.period} onChange={(e) => setForm({ ...form, period: e.target.value })}>
                        <option value="any">{t('أي وقت')}</option><option value="morning">{t('صباحاً')}</option><option value="afternoon">{t('مساءً')}</option>
                      </select>
                    </label>
                    {departments.length > 0 && (
                      <label className="block text-sm font-bold text-slate-700">{t('القسم')}
                        <select className={field} value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })}>
                          <option value="">—</option>{departments.map((name) => <option key={name} value={name}>{name}</option>)}
                        </select>
                      </label>
                    )}
                    <label className="block text-sm font-bold text-slate-700">{t('الهاتف')}
                      <input type="tel" dir="ltr" required pattern="\+?[0-9 ]{8,30}" className={field} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                    </label>
                    <label className="block text-sm font-bold text-slate-700 sm:col-span-2">{t('سبب الزيارة (اختياري)')}
                      <textarea maxLength={300} rows={2} className={field} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
                    </label>
                    <p className="text-xs leading-6 text-slate-500 sm:col-span-2">{t('ترى العيادة اسمك وهاتفك وما كتبته هنا. وعند قبول الطلب يُربط حسابك بملفك لديها لتصلك مواعيدك، ويمكنك إلغاء الربط من «حسابي».')}</p>
                    {error && <p role="alert" className="text-sm font-bold text-rose-700 sm:col-span-2">{error}</p>}
                    <button disabled={busy} className="focus-ring min-h-11 rounded-full bg-brand-dark px-6 font-bold text-white disabled:opacity-60 sm:col-span-2">{t('إرسال الطلب')}</button>
                  </form>
                )}
          </section>
        </>
      )}
    </main>
  );
}
