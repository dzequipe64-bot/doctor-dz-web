'use client';

import { useCallback, useEffect, useState } from 'react';
import { requireSupabaseClient } from '@/lib/supabase';

type Order = {
  id: string; items: string; note: string; priority: string; status: 'requested' | 'accepted' | 'completed';
  report: string; patient: string; patient_code: string; clinic: string; doctor: string; created_at: string;
};
const text = {
  ar: {
    title: 'طلبات العيادات', empty: 'لا توجد طلبات من العيادات.', doctor: 'الطبيب', urgent: 'مستعجل', note: 'معلومات سريرية',
    accept: 'قبول', reject: 'رفض', report: 'النتيجة / التقرير', send: 'إرسال النتيجة للعيادة', confirm: 'رفض هذا الطلب؟',
    failed: 'تعذر تنفيذ الطلب.', statuses: { requested: 'جديد', accepted: 'قيد التنفيذ', completed: 'أُرسلت النتيجة' },
  },
  fr: {
    title: 'Demandes des cliniques', empty: 'Aucune demande de clinique.', doctor: 'Médecin', urgent: 'Urgent', note: 'Renseignements cliniques',
    accept: 'Accepter', reject: 'Refuser', report: 'Résultat / compte rendu', send: 'Envoyer à la clinique', confirm: 'Refuser cette demande ?',
    failed: 'Action impossible.', statuses: { requested: 'Nouvelle', accepted: 'En cours', completed: 'Résultat envoyé' },
  },
};
const button = 'focus-ring rounded-full px-5 py-2 text-sm font-bold disabled:opacity-60';

// Clinic requests approved by the patient, shown inside the lab and radiology portals.
export function ClinicExamOrders({ locale = 'ar' }: { locale?: 'ar' | 'fr' }) {
  const words = text[locale];
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [reports, setReports] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await requireSupabaseClient().rpc('get_my_clinic_exam_orders');
    if (error) setFailed(true);
    else setOrders(data as Order[]);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const respond = async (id: string, action: 'accept' | 'reject' | 'complete') => {
    setBusy(true);
    setFailed(false);
    const { error } = await requireSupabaseClient().rpc('respond_my_clinic_exam_order', { p_id: id, p_action: action, p_report: reports[id] ?? '' });
    await load();
    if (error) setFailed(true);
    setBusy(false);
  };

  return (
    <section className="mb-6 rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7">
      <h2 className="text-xl font-black text-brand-deep">{words.title}</h2>
      {failed && <p role="alert" className="mt-2 text-sm font-bold text-rose-700">{words.failed}</p>}
      {orders?.length === 0 && <p className="mt-3 text-sm text-slate-500">{words.empty}</p>}
      <ul className="mt-3 space-y-3">
        {orders?.map((order) => (
          <li key={order.id} className="rounded-2xl border border-slate-100 p-4 text-sm">
            <p className="font-black text-slate-800">{order.patient} · <span dir="ltr" className="font-mono text-xs">{order.patient_code}</span></p>
            <p className="text-slate-500">{order.clinic} · {words.doctor}: {order.doctor} · {words.statuses[order.status]}{order.priority === 'urgent' ? ` · ${words.urgent}` : ''}</p>
            <p className="mt-2 whitespace-pre-wrap text-slate-700">{order.items}</p>
            {order.note && <p className="mt-1 whitespace-pre-wrap text-slate-600">{words.note}: {order.note}</p>}
            {order.status === 'completed' ? <p className="mt-2 whitespace-pre-wrap rounded-xl bg-sky-50 p-3">{order.report}</p> : (
              <>
                <label className="mt-3 block font-bold text-slate-700">{words.report}
                  <textarea rows={3} maxLength={6000} value={reports[order.id] ?? ''} onChange={(e) => setReports({ ...reports, [order.id]: e.target.value })} className="focus-ring mt-1 w-full rounded-[14px] border border-slate-200 px-4 py-3 font-normal" />
                </label>
                <div className="mt-2 flex flex-wrap gap-2">
                  {order.status === 'requested' && <button type="button" disabled={busy} onClick={() => void respond(order.id, 'accept')} className={`${button} border border-sky-200 text-brand-dark`}>{words.accept}</button>}
                  <button type="button" disabled={busy || (reports[order.id] ?? '').trim().length < 2} onClick={() => void respond(order.id, 'complete')} className={`${button} bg-brand-deep text-white`}>{words.send}</button>
                  <button type="button" disabled={busy} onClick={() => { if (window.confirm(words.confirm)) void respond(order.id, 'reject'); }} className={`${button} border border-rose-200 text-rose-800`}>{words.reject}</button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
