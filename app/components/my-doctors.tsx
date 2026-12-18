'use client';

import { useCallback, useEffect, useState } from 'react';
import { appointmentStatusLabels } from '@/lib/facility';
import { requireSupabaseClient } from '@/lib/supabase';

type DoctorLink = { id: string; status: 'pending' | 'active'; doctor: string; appointments: { starts_at: string; status: string }[] };

const when = (value: string) => new Date(value).toLocaleString('ar-DZ-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Algiers' });
const button = 'focus-ring rounded-full px-5 py-2 text-sm font-bold disabled:opacity-60';

// The patient's side of a doctor's own file: answer the request, read appointment times, withdraw consent.
// The doctor's notes and the visit reasons are never shown here.
export function MyDoctors() {
  const [links, setLinks] = useState<DoctorLink[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const { data, error: loadError } = await requireSupabaseClient().rpc('get_my_doctor_links');
    if (loadError) setError('تعذر تحميل أطبائي.');
    else setLinks(data as DoctorLink[]);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const respond = async (id: string, accept: boolean) => {
    setBusy(true);
    setError('');
    const { error: requestError } = await requireSupabaseClient().rpc('respond_my_doctor_link', { p_link_id: id, p_accept: accept });
    await load();
    if (requestError) setError('تعذر تنفيذ الطلب.');
    setBusy(false);
  };

  if (links.length === 0 && !error) return null;
  return (
    <section className="rounded-[24px] border border-sky-100 bg-white p-6 shadow-sm" aria-labelledby="doctors-title">
      <h2 id="doctors-title" className="text-lg font-black text-brand-deep">أطبائي</h2>
      {error && <p role="alert" className="mt-2 text-sm font-bold text-rose-700">{error}</p>}
      <ul className="mt-3 space-y-3">
        {links.map((link) => (
          <li key={link.id} className="rounded-2xl border border-slate-100 p-4 text-sm">
            <p className="font-black text-slate-800">د. {link.doctor}</p>
            {link.status === 'pending' ? (
              <>
                <p className="mt-1 leading-7 text-slate-600">يطلب الطبيب ربط حسابك بملفه لديه. إن وافقت تصلك إشعارات مواعيدك معه، ولا يُشارك أي ملف طبي.</p>
                <div className="mt-3 flex gap-2">
                  <button type="button" disabled={busy} onClick={() => void respond(link.id, true)} className={`${button} bg-brand-deep text-white`}>أوافق</button>
                  <button type="button" disabled={busy} onClick={() => void respond(link.id, false)} className={`${button} border border-slate-200 text-slate-700`}>أرفض</button>
                </div>
              </>
            ) : (
              <>
                {link.appointments.length === 0 ? <p className="mt-1 text-slate-500">لا توجد مواعيد.</p> : (
                  <ul className="mt-2 divide-y divide-slate-100">
                    {link.appointments.map((item) => (
                      <li key={item.starts_at} className="flex flex-wrap justify-between gap-2 py-2">
                        <span>{when(item.starts_at)}</span>
                        <span className="text-slate-500">{appointmentStatusLabels[item.status] ?? item.status}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <button type="button" disabled={busy} onClick={() => { if (window.confirm('إلغاء ربط حسابك بهذا الطبيب؟')) void respond(link.id, false); }} className={`${button} mt-3 border border-rose-200 text-rose-800`}>إلغاء الربط</button>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
