'use client';

import { useEffect, useState } from 'react';

type CommuneMap = Record<string, string[]>;

let cache: Promise<CommuneMap> | null = null;

// The list is static reference data served as a file: it loads once, only when a wilaya is chosen.
function loadCommunes(): Promise<CommuneMap> {
  if (!cache) {
    cache = fetch('/data/communes.json')
      .then((response) => {
        if (!response.ok) throw new Error('communes unavailable');
        return response.json() as Promise<CommuneMap>;
      })
      .catch((error: unknown) => {
        cache = null;
        throw error;
      });
  }
  return cache;
}

// Options for a commune <select>. A value already saved but missing from the list stays selectable
// so an existing record is never silently dropped.
export function useCommuneOptions(wilaya: string, value: string) {
  const [communes, setCommunes] = useState<CommuneMap | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!wilaya) return;
    let cancelled = false;
    loadCommunes()
      .then((map) => { if (!cancelled) { setCommunes(map); setFailed(false); } })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [wilaya]);

  const options = wilaya && communes ? communes[wilaya] ?? [] : [];
  return {
    options: value && !options.includes(value) ? [value, ...options] : options,
    placeholder: !wilaya ? 'اختر الولاية أولاً' : failed ? 'تعذر تحميل البلديات' : communes ? 'اختر البلدية' : 'جارٍ التحميل…',
    disabled: !wilaya || (!communes && !failed),
  };
}

type CommuneSelectProps = {
  wilaya: string;
  value: string;
  onChange: (commune: string) => void;
  label?: string;
  required?: boolean;
  className?: string;
};

const selectClass = 'focus-ring w-full rounded-[15px] border border-slate-200 bg-white px-4 py-3 text-slate-800 disabled:bg-slate-50 disabled:text-slate-400';

export function CommuneSelect({ wilaya, value, onChange, label = 'البلدية', required = false, className }: CommuneSelectProps) {
  const { options, placeholder, disabled } = useCommuneOptions(wilaya, value);
  return (
    <label className={className ?? 'block'}>
      <span className="mb-2 block text-sm font-bold text-slate-600">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        required={required}
        autoComplete="address-level2"
        className={selectClass}
      >
        <option value="">{placeholder}</option>
        {options.map((item) => <option key={item} value={item}>{item}</option>)}
      </select>
    </label>
  );
}
