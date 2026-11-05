'use client';

import { useEffect, useState } from 'react';
import { requirePublicSupabaseClient } from '@/lib/supabase';

type Banner = { id: string; title: string; body: string; destination_url: string };

export default function PublicBanners() {
  const [banners, setBanners] = useState<Banner[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { data, error } = await requirePublicSupabaseClient().from('public_active_banners')
          .select('id, title, body, destination_url');
        if (!active) return;
        if (error) {
          setLoadFailed(true);
          return;
        }
        setBanners((data ?? []) as Banner[]);
      } catch {
        if (active) setLoadFailed(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);
  if (!banners.length && !loadFailed) return null;
  if (loadFailed && !banners.length) {
    return <p role="status" className="section-shell pt-5 text-sm text-slate-500">تعذر تحميل الإعلانات حالياً.</p>;
  }
  return <>
    {loadFailed && <p role="status" className="section-shell pt-5 text-sm text-slate-500">تعذر تحميل الإعلانات حالياً.</p>}
    <section aria-label="إعلانات المنصة" className="section-shell grid gap-3 pt-5 sm:grid-cols-2">
      {banners.map((banner) => <a key={banner.id} href={banner.destination_url} target="_blank" rel="noopener noreferrer" className="soft-card rounded-2xl p-5 transition hover:-translate-y-0.5">
        <span className="text-xs font-bold text-sky-700">إعلان</span>
        <h2 className="mt-2 text-lg font-black text-brand-deep">{banner.title}</h2>
        <p className="mt-1 text-sm leading-7 text-slate-600">{banner.body}</p>
      </a>)}
    </section>
  </>;
}
