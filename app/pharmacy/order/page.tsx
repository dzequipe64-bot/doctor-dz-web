'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { requirePublicSupabaseClient } from '@/lib/supabase';

type MedicineListing = {
  id: string;
  name: string;
  category: string;
  dci: string;
  active_ingredient: string;
  concentration: string;
  dosage_form: string;
  package_size: string;
  in_stock: boolean;
  pharmacy_name: string;
  wilaya: string | null;
  municipality: string | null;
  pharmacy_address: string | null;
  working_hours: string | null;
  latitude: number | null;
  longitude: number | null;
};

const listingFields = [
  'id', 'name', 'category', 'dci', 'active_ingredient', 'concentration',
  'dosage_form', 'package_size', 'in_stock', 'pharmacy_name', 'wilaya',
  'municipality', 'pharmacy_address', 'working_hours', 'latitude', 'longitude',
].join(', ');

export default function PharmacyMedicineSearchPage() {
  const [query, setQuery] = useState('');
  const [wilaya, setWilaya] = useState('');
  const [medicines, setMedicines] = useState<MedicineListing[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const searchTerm = query.trim().replace(/[^a-zA-Z0-9\s\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF-]/gi, '').slice(0, 80);
    const wilayaTerm = wilaya.trim().replace(/[^a-zA-Z0-9\s\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF-]/gi, '').slice(0, 80);
    if (searchTerm.length < 2) {
      setMedicines([]);
      setError('');
      setLoading(false);
      return;
    }

    let active = true;
    const timeout = window.setTimeout(() => {
      void (async () => {
        setLoading(true);
        setError('');
        try {
          let request = requirePublicSupabaseClient()
            .from('public_pharmacy_medicine_catalogue')
            .select(listingFields)
            .or(`name.ilike.%${searchTerm}%,dci.ilike.%${searchTerm}%,active_ingredient.ilike.%${searchTerm}%`)
            .order('name', { ascending: true })
            .limit(60);
          if (wilayaTerm) request = request.ilike('wilaya', `%${wilayaTerm}%`);

          const { data, error: queryError } = await request;
          if (queryError) throw new Error('تعذر البحث في قائمة الأدوية المنشورة حالياً.');
          if (active) setMedicines((data ?? []) as MedicineListing[]);
        } catch (caught) {
          if (active) {
            setMedicines([]);
            setError(caught instanceof Error ? caught.message : 'تعذر البحث في الأدوية.');
          }
        } finally {
          if (active) setLoading(false);
        }
      })();
    }, 250);

    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [query, wilaya]);

  return (
    <main dir="rtl" className="section-shell min-h-screen py-10 sm:py-16">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="kicker">دليل الأدوية والصيدليات</p>
          <h1 className="mt-4 text-3xl font-black text-brand-deep sm:text-4xl">ابحث عن دواء</h1>
          <p className="mt-3 max-w-3xl leading-8 text-slate-600">
            اعثر على الصيدليات التي أعلنت توفر الدواء. لا يوجد طلب أو حجز أو دفع داخل الموقع؛ تواصل مع الصيدلية مباشرةً لتأكيد التوفر.
          </p>
        </div>
        <Link href="/" className="focus-ring rounded-full border border-sky-200 bg-white px-5 py-2.5 text-sm font-bold text-brand-dark">الرئيسية</Link>
      </header>

      <section className="mb-7 grid gap-4 rounded-[26px] border border-sky-100 bg-white p-5 shadow-sm sm:grid-cols-[minmax(0,1fr)_minmax(220px,0.55fr)] sm:p-7" aria-label="البحث عن دواء">
        <label className="block">
          <span className="mb-2 block text-sm font-extrabold text-slate-700">اسم الدواء أو المادة الفعالة</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            maxLength={80}
            autoComplete="off"
            placeholder="مثال: باراسيتامول"
            className="focus-ring min-h-12 w-full rounded-[14px] border border-slate-200 bg-slate-50 px-4"
          />
        </label>
        <label className="block">
          <span className="mb-2 block text-sm font-extrabold text-slate-700">الولاية (اختياري)</span>
          <input
            value={wilaya}
            onChange={(event) => setWilaya(event.target.value)}
            maxLength={80}
            autoComplete="address-level1"
            placeholder="مثال: الجزائر"
            className="focus-ring min-h-12 w-full rounded-[14px] border border-slate-200 bg-slate-50 px-4"
          />
        </label>
        <p className="text-xs leading-6 text-slate-500 sm:col-span-2">
          يعرض الدليل أسماء الأدوية المعلنة والتوفر التقريبي ومعلومات الصيدلية العامة فقط. قد تتغير الكمية؛ يرجى التأكد مباشرةً قبل التوجه.
        </p>
      </section>

      {error && <p role="alert" className="mb-5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-rose-800">{error}</p>}
      {loading && <p role="status" className="py-8 text-center text-slate-500">جارٍ البحث…</p>}
      {!loading && query.trim().length < 2 && (
        <div className="rounded-3xl border border-dashed border-sky-200 bg-white p-8 text-center text-slate-600">
          اكتب حرفين على الأقل لبدء البحث في الأدوية المنشورة.
        </div>
      )}
      {!loading && query.trim().length >= 2 && !error && medicines.length === 0 && (
        <div className="rounded-3xl border border-sky-100 bg-white p-8 text-center text-slate-600">
          لا توجد نتائج منشورة لهذا البحث. جرّب اسماً آخر أو ولاية مختلفة.
        </div>
      )}
      {!loading && medicines.length > 0 && (
        <section className="grid gap-4 md:grid-cols-2" aria-label="نتائج البحث عن الأدوية">
          {medicines.map((medicine) => {
            const mapUrl = medicine.latitude !== null && medicine.longitude !== null
              ? `https://www.openstreetmap.org/?mlat=${medicine.latitude}&mlon=${medicine.longitude}#map=16/${medicine.latitude}/${medicine.longitude}`
              : null;
            return (
              <article key={medicine.id} className="soft-card rounded-3xl p-5 sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-black text-brand-deep">{medicine.name}</h2>
                    <p className="mt-1 text-sm text-slate-600">
                      {[medicine.dci || medicine.active_ingredient, medicine.concentration, medicine.dosage_form, medicine.package_size]
                        .filter(Boolean)
                        .join(' · ') || medicine.category || 'تفاصيل إضافية غير متاحة'}
                    </p>
                  </div>
                  <span className={`rounded-full px-3 py-1 text-xs font-extrabold ${medicine.in_stock ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
                    {medicine.in_stock ? 'متوفر حسب آخر تحديث' : 'تحقق من الصيدلية'}
                  </span>
                </div>
                <div className="mt-5 border-t border-slate-100 pt-4">
                  <p className="font-black text-brand-deep">{medicine.pharmacy_name}</p>
                  <p className="mt-1 text-sm text-slate-600">
                    {[medicine.municipality, medicine.wilaya].filter(Boolean).join('، ') || 'الموقع غير محدد'}
                  </p>
                  {medicine.pharmacy_address && <p className="mt-1 text-sm text-slate-600">{medicine.pharmacy_address}</p>}
                  {medicine.working_hours && <p className="mt-2 text-xs text-slate-500">أوقات العمل: {medicine.working_hours}</p>}
                  {mapUrl && (
                    <a href={mapUrl} target="_blank" rel="noreferrer" className="focus-ring mt-4 inline-flex rounded-full border border-sky-200 px-4 py-2 text-sm font-bold text-brand-dark">
                      عرض الموقع على الخريطة
                    </a>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      )}
    </main>
  );
}
