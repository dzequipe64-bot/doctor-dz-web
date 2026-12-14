'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { professionalMediaUrl } from '@/lib/professional-media';
import { requirePublicSupabaseClient } from '@/lib/supabase';

type DirectoryEntry = { display_name: string; category: 'doctor' | 'lab' | 'pharmacy' | 'radiology'; wilaya: string | null; specialty: string | null; address?: string | null; latitude?: number | null; longitude?: number | null; photo_path?: string | null; logo_path?: string | null; headline?: string | null; bio?: string | null; phone?: string | null; website?: string | null; working_hours?: string | null; services?: string[] | null; experiences?: Array<{ title: string; year: string; description: string }> | null };

const baseColumns = 'display_name, category, wilaya, specialty, address, latitude, longitude';
const profileColumns = `${baseColumns}, photo_path, logo_path, headline, bio, phone, website, working_hours, services, experiences`;

const labels = { doctor: 'طبيب', lab: 'مختبر', pharmacy: 'صيدلية', radiology: 'مركز أشعة' };

function directoryDistance(latitudeA: number, longitudeA: number, latitudeB: number, longitudeB: number) {
  const toRadians = (value: number) => value * Math.PI / 180;
  const deltaLatitude = toRadians(latitudeB - latitudeA);
  const deltaLongitude = toRadians(longitudeB - longitudeA);
  const a = Math.sin(deltaLatitude / 2) ** 2
    + Math.cos(toRadians(latitudeA)) * Math.cos(toRadians(latitudeB))
    * Math.sin(deltaLongitude / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export default function DirectoryPage() {
  const [entries, setEntries] = useState<DirectoryEntry[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState<'all' | DirectoryEntry['category']>('all');
  const [query, setQuery] = useState('');
  const [patientLocation, setPatientLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  const [locating, setLocating] = useState(false);
  useEffect(() => {
    const requestedCategory = new URLSearchParams(window.location.search).get('category');
    if (requestedCategory === 'doctor' || requestedCategory === 'lab' || requestedCategory === 'pharmacy' || requestedCategory === 'radiology') {
      setCategory(requestedCategory);
    }
  }, []);
  useEffect(() => {
    void (async () => {
      try {
        const load = (columns: string) => requirePublicSupabaseClient().from('public_professional_directory')
          .select(columns)
          .order('display_name', { ascending: true });
        let { data, error: queryError } = await load(profileColumns);
        // 42703: the database does not have the profile columns yet (migration 042).
        if (queryError?.code === '42703') ({ data, error: queryError } = await load(baseColumns));
        if (queryError) setError('تعذر تحميل الدليل العام.');
        else setEntries((data ?? []) as unknown as DirectoryEntry[]);
      } catch {
        setError('خدمة الدليل غير متاحة حالياً.');
      } finally {
        setLoading(false);
      }
    })();
  }, []);
  const normalizedQuery = query.trim().toLocaleLowerCase('ar');
  const visibleEntries = useMemo(() => entries.filter((entry) =>
    (category === 'all' || entry.category === category) &&
    (!normalizedQuery || [entry.display_name, entry.wilaya ?? '', entry.specialty ?? '', labels[entry.category], entry.headline ?? '', entry.address ?? '', ...(entry.services ?? []), ...(entry.experiences ?? []).map((experience) => experience.title)]
      .join(' ')
      .toLocaleLowerCase('ar')
      .includes(normalizedQuery))
  ).sort((first, second) => {
    if (!patientLocation || first.category !== 'pharmacy' || second.category !== 'pharmacy') return 0;
    const firstDistance = first.latitude != null && first.longitude != null
      ? directoryDistance(patientLocation.latitude, patientLocation.longitude, first.latitude, first.longitude)
      : Number.POSITIVE_INFINITY;
    const secondDistance = second.latitude != null && second.longitude != null
      ? directoryDistance(patientLocation.latitude, patientLocation.longitude, second.latitude, second.longitude)
      : Number.POSITIVE_INFINITY;
    return firstDistance - secondDistance;
  }), [entries, category, normalizedQuery, patientLocation]);

  function locateNearMe() {
    if (!navigator.geolocation) {
      setError('تحديد الموقع غير مدعوم في هذا المتصفح.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setPatientLocation({ latitude: position.coords.latitude, longitude: position.coords.longitude });
        setCategory('pharmacy');
        setLocating(false);
      },
      () => {
        setError('تعذر تحديد موقعك. فعّل إذن الموقع في المتصفح ثم أعد المحاولة.');
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 300000 },
    );
  }
  return (
    <main dir="rtl" className="section-shell min-h-screen py-10 sm:py-16">
      <header className="mb-9 flex flex-wrap items-center justify-between gap-4">
        <div><span className="kicker">دليل مهني عام</span><h1 className="mt-4 text-3xl font-black text-brand-deep">مقدمو الرعاية المشاركون</h1><p className="mt-2 leading-7 text-slate-600">ابحث عن طبيب أو مختبر أو صيدلية أو مركز أشعة واطّلع على ملفه التعريفي.</p></div>
        <Link href="/" className="rounded-full border border-sky-200 bg-white px-5 py-2.5 text-sm font-bold text-brand-dark">الرئيسية</Link>
      </header>
      <section className="mb-6 rounded-[24px] border border-sky-100 bg-white p-4 shadow-sm sm:p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-600">{patientLocation ? 'الصيدليات مرتبة حسب قربها من موقعك.' : 'اعرض الصيدليات حسب الولاية أو استخدم موقعك لترتيب الأقرب.'}</p>
            <button type="button" onClick={locateNearMe} disabled={locating} className="rounded-full border border-sky-200 bg-sky-50 px-4 py-2 text-sm font-bold text-brand-dark disabled:opacity-50">{locating ? 'جارٍ تحديد موقعك…' : 'صيدليات قريبة مني'}</button>
          </div>
          <label className="block">
            <span className="mb-2 block text-sm font-extrabold text-slate-700">البحث في الدليل</span>
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="الاسم، الولاية، التخصص، أو الخدمة" className="focus-ring w-full rounded-[14px] border border-slate-200 bg-slate-50 px-4 py-3" />
          </label>
          <div className="mt-3 flex snap-x gap-2 overflow-x-auto" aria-label="تصفية الدليل حسب الفئة">
            {([
              ['all', 'الكل'],
              ['doctor', 'الأطباء'],
              ['lab', 'المختبرات'],
              ['pharmacy', 'الصيدليات'],
              ['radiology', 'مراكز الأشعة'],
            ] as const).map(([value, label]) => (
              <button key={value} type="button" onClick={() => setCategory(value)} className={`focus-ring shrink-0 snap-start rounded-full px-4 py-2 text-sm font-bold ${category === value ? 'bg-brand-dark text-white' : 'border border-sky-200 bg-sky-50 text-brand-dark'}`}>{label}</button>
            ))}
          </div>
      </section>
      {error && <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-rose-800">{error}</p>}
      {loading ? <p className="py-12 text-center text-slate-500">جارٍ تحميل الدليل…</p> : visibleEntries.length ? (
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="مقدمو الرعاية">
          {visibleEntries.map((entry, index) => {
            const distance = patientLocation && entry.latitude != null && entry.longitude != null
              ? directoryDistance(patientLocation.latitude, patientLocation.longitude, entry.latitude, entry.longitude)
              : null;
            const photo = professionalMediaUrl(entry.photo_path);
            const logo = professionalMediaUrl(entry.logo_path);
            const hasDetails = Boolean(entry.bio || entry.services?.length || entry.experiences?.length || entry.working_hours || entry.website);
            return <article key={`${entry.display_name}-${entry.category}-${index}`} className="soft-card rounded-3xl p-5">
              <div className="flex items-start gap-4">
                <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-sky-100 bg-sky-50 text-2xl font-black text-brand-dark">
                  {photo || logo ? <img src={(photo ?? logo)!} alt="" loading="lazy" className={`h-full w-full ${photo ? 'object-cover' : 'object-contain'}`} /> : entry.display_name.trim().charAt(0)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <span className="rounded-full bg-brand-light px-3 py-1 text-xs font-bold text-brand-dark">{labels[entry.category]}</span>
                    {photo && logo && <img src={logo} alt="" loading="lazy" className="h-10 w-10 object-contain" />}
                  </div>
                  <h2 className="mt-2 text-xl font-black text-brand-deep">{entry.display_name}</h2>
                  {entry.headline && <p className="mt-1 text-sm font-bold text-slate-700">{entry.headline}</p>}
                </div>
              </div>
              <p className="mt-4 text-sm text-slate-600">{[entry.specialty, entry.wilaya || 'الولاية غير محددة'].filter(Boolean).join(' · ')}</p>
              {entry.address && <p className="mt-1 text-sm text-slate-600">{entry.address}</p>}
              {entry.phone && <p className="mt-1 text-sm text-slate-600">الهاتف: <a href={`tel:${entry.phone.replace(/\s+/g, '')}`} dir="ltr" className="font-bold text-brand-dark">{entry.phone}</a></p>}
              {distance !== null && <p className="mt-2 text-sm font-bold text-emerald-800">{distance < 1 ? `${Math.round(distance * 1000)} متر` : `${distance.toFixed(1)} كم`} من موقعك</p>}
              {entry.latitude != null && entry.longitude != null && (
                <a href={`https://www.openstreetmap.org/?mlat=${entry.latitude}&mlon=${entry.longitude}#map=16/${entry.latitude}/${entry.longitude}`} target="_blank" rel="noreferrer" className="mt-4 inline-flex rounded-full border border-sky-200 px-4 py-2 text-sm font-bold text-brand-dark">فتح الموقع على الخريطة</a>
              )}
              {hasDetails && (
                <details className="mt-4 border-t border-sky-100 pt-3">
                  <summary className="focus-ring cursor-pointer text-sm font-black text-brand-dark">الملف التعريفي الكامل</summary>
                  <div className="mt-3 space-y-3 text-sm leading-7 text-slate-600">
                    {entry.bio && <p className="whitespace-pre-line">{entry.bio}</p>}
                    {entry.working_hours && <p><strong>أوقات العمل:</strong> {entry.working_hours}</p>}
                    {!!entry.services?.length && <div><h3 className="font-black text-brand-deep">الخدمات</h3><ul className="list-inside list-disc">{entry.services.map((service, position) => <li key={position}>{service}</li>)}</ul></div>}
                    {!!entry.experiences?.length && <div><h3 className="font-black text-brand-deep">العمليات والتجارب</h3><ul className="space-y-2">{entry.experiences.map((experience, position) => <li key={position}><p className="font-bold text-slate-700">{experience.title}{experience.year ? ` · ${experience.year}` : ''}</p>{experience.description && <p>{experience.description}</p>}</li>)}</ul></div>}
                    {entry.website?.startsWith('https://') && <a href={entry.website} target="_blank" rel="noreferrer nofollow" className="font-bold text-brand-dark underline">الموقع الإلكتروني</a>}
                  </div>
                </details>
              )}
            </article>;
          })}
        </section>
      ) : !error ? <div className="rounded-3xl border border-sky-100 bg-white p-8 text-center text-slate-600">لا توجد ملفات مهنية منشورة حالياً.</div> : null}
    </main>
  );
}
