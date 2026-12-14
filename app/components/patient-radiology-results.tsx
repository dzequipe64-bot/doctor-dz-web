'use client';

import { useEffect, useState } from 'react';
import { RadiologyAttachments, useRadiologyAttachments } from '@/app/components/radiology-attachments';
import { requireSupabaseClient } from '@/lib/supabase';

type RadiologyResult = {
  id: string;
  center_name: string;
  doctor_name: string;
  modality: string;
  body_region: string;
  report: string | null;
  created_at: string;
};

const modalityNames: Record<string, string> = {
  radiography: 'أشعة سينية',
  ultrasound: 'إيكوغرافي',
  ct: 'سكانير',
  mri: 'رنين مغناطيسي',
  mammography: 'تصوير الثدي',
  other: 'أخرى',
};

export function PatientRadiologyResults() {
  const [results, setResults] = useState<RadiologyResult[] | null>(null);
  const { attachments } = useRadiologyAttachments(true);

  useEffect(() => {
    void (async () => {
      const { data, error } = await requireSupabaseClient().rpc('get_patient_radiology_results');
      if (!error && Array.isArray(data)) setResults(data as RadiologyResult[]);
    })();
  }, []);

  // Hidden until the database provides the function (migration 044).
  if (!results) return null;

  return (
    <section aria-labelledby="patient-radiology-title" className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7">
      <p className="text-xs font-bold text-sky-700">الأشعة</p>
      <h2 id="patient-radiology-title" className="mt-1 text-xl font-black text-brand-deep">نتائج الأشعة</h2>
      {results.length === 0 && <p className="mt-3 text-sm text-slate-500">لا توجد نتائج أشعة مكتملة بعد.</p>}
      <div className="mt-3 divide-y divide-sky-100">
        {results.map((result) => (
          <article key={result.id} className="py-4">
            <h3 className="font-black text-brand-deep">{modalityNames[result.modality] ?? result.modality} · {result.body_region}</h3>
            <p className="mt-1 text-xs text-slate-500">
              {result.center_name} · الطبيب: {result.doctor_name} · {new Intl.DateTimeFormat('ar-DZ-u-nu-latn', { dateStyle: 'medium' }).format(new Date(result.created_at))}
            </p>
            {result.report && <p className="mt-2 whitespace-pre-wrap text-sm leading-7 text-slate-700">{result.report}</p>}
            <RadiologyAttachments orderId={result.id} files={attachments} />
          </article>
        ))}
      </div>
    </section>
  );
}
