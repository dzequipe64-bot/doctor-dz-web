'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { requirePublicSupabaseClient } from '@/lib/supabase';

type DirectoryEntry = { display_name: string; category: 'doctor' | 'lab' | 'pharmacy'; wilaya: string | null; specialty: string | null };

const labels = { doctor: 'طبيب', lab: 'مختبر', pharmacy: 'صيدلية' };

export default function DirectoryPage() {
  const [entries, setEntries] = useState<DirectoryEntry[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    void (async () => {
      try {
        const { data, error: queryError } = await requirePublicSupabaseClient().from('public_professional_directory')
          .select('display_name, category, wilaya, specialty')
          .order('display_name', { ascending: true });
        if (queryError) setError('تعذر تحميل الدليل العام.');
        else setEntries((data ?? []) as DirectoryEntry[]);
      } catch {
        setError('خدمة الدليل غير متاحة حالياً.');
      } finally {
        setLoading(false);
      }
    })();
  }, []);
  return (
    <main dir="rtl" className="section-shell min-h-screen py-10 sm:py-16">
      <header className="mb-9 flex flex-wrap items-center justify-between gap-4">
        <div><span className="kicker">دليل مهني عام</span><h1 className="mt-4 text-3xl font-black text-brand-deep">مقدمو الرعاية المشاركون</h1><p className="mt-2 leading-7 text-slate-600">يعرض الدليل الأسماء والفئة والولاية والتخصص الاختياري فقط.</p></div>
        <Link href="/" className="rounded-full border border-sky-200 bg-white px-5 py-2.5 text-sm font-bold text-brand-dark">الرئيسية</Link>
      </header>
      {error && <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-rose-800">{error}</p>}
      {loading ? <p className="py-12 text-center text-slate-500">جارٍ تحميل الدليل…</p> : entries.length ? (
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="مقدمو الرعاية">
          {entries.map((entry, index) => <article key={`${entry.display_name}-${entry.category}-${index}`} className="soft-card rounded-3xl p-6">
            <span className="rounded-full bg-brand-light px-3 py-1 text-xs font-bold text-brand-dark">{labels[entry.category]}</span>
            <h2 className="mt-4 text-xl font-black text-brand-deep">{entry.display_name}</h2>
            <p className="mt-2 text-sm text-slate-600">{entry.wilaya || 'الولاية غير محددة'}</p>
            {entry.specialty && <p className="mt-1 text-sm text-slate-500">{entry.specialty}</p>}
          </article>)}
        </section>
      ) : !error ? <div className="rounded-3xl border border-sky-100 bg-white p-8 text-center text-slate-600">لا توجد ملفات مهنية منشورة حالياً.</div> : null}
    </main>
  );
}
