'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatDate } from '@/lib/facility';
import { useFacilityLocale } from '@/lib/facility-i18n';
import { card, input, primary, useClinicRequest } from './clinic-common';

type Kind = 'lab' | 'radiology';
type Data = {
  linked: boolean; can_send: boolean;
  providers: { id: string; kind: Kind; name: string; wilaya: string }[];
  requests: { id: string; kind: Kind; items: string; priority: string; status: string; report: string; provider: string; created_at: string }[];
};
const statusLabels: Record<string, string> = {
  pending_patient: 'بانتظار موافقة المريض', requested: 'أُرسل', accepted: 'قيد التنفيذ', completed: 'وصلت النتيجة',
  rejected: 'رفضه المنفّذ', declined: 'رفضه المريض', canceled: 'ملغى',
};
const kindLabels: Record<Kind, string> = { lab: 'تحاليل', radiology: 'أشعة' };

// Requests of one consultation. The provider receives nothing until the patient approves.
export function ClinicExamRequests({ consultationId, suggestions }: { consultationId: string; suggestions: Record<Kind, string> }) {
  const { t } = useFacilityLocale();
  const { busy, request, status } = useClinicRequest();
  const [data, setData] = useState<Data | null>(null);
  const [kind, setKind] = useState<Kind>('lab');
  const [provider, setProvider] = useState('');
  const [items, setItems] = useState(suggestions.lab);
  const [note, setNote] = useState('');
  const [urgent, setUrgent] = useState(false);

  const run = useCallback(async (operation: 'list' | 'create' | 'cancel', values: Record<string, unknown>, done?: string) => {
    const result = await request<Data>({ action: 'clinic-exam-requests', consultation_id: consultationId, operation, data: values }, done);
    if (result) setData(result);
    return Boolean(result);
  }, [request, consultationId]);

  useEffect(() => { void run('list', {}); }, [run]);

  const send = async () => {
    const sent = await run('create', { kind, provider, items, note, priority: urgent ? 'urgent' : 'normal' }, t('تم الحفظ.'));
    if (sent) { setItems(''); setNote(''); setUrgent(false); }
  };

  if (!data) return <div className="print:hidden">{status}</div>;
  const providers = data.providers.filter((item) => item.kind === kind);

  return (
    <section className={`${card} space-y-4 print:hidden`}>
      <h2 className="text-lg font-black text-brand-deep">{t('إرسال إلى مخبر أو مركز أشعة')}</h2>
      {status}
      {!data.linked && <p className="text-sm text-amber-800">{t('للإرسال يجب أولاً ربط حساب المريض من ملفه، وموافقته على الربط.')}</p>}
      {data.linked && data.can_send && (
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void send(); }}>
          <label className="block text-sm font-bold text-slate-700">{t('النوع')}
            <select className={input} value={kind} onChange={(e) => { const next = e.target.value as Kind; setKind(next); setProvider(''); setItems(suggestions[next]); }}>
              <option value="lab">{t('تحاليل')}</option><option value="radiology">{t('أشعة')}</option>
            </select>
          </label>
          <label className="block text-sm font-bold text-slate-700">{t('المنفّذ')}
            <select required className={input} value={provider} onChange={(e) => setProvider(e.target.value)}>
              <option value="">—</option>
              {providers.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.wilaya}</option>)}
            </select>
          </label>
          <label className="block text-sm font-bold text-slate-700 sm:col-span-2">{t('الفحوصات المطلوبة')}
            <textarea required minLength={2} maxLength={1500} rows={2} className={input} value={items} onChange={(e) => setItems(e.target.value)} />
          </label>
          <label className="block text-sm font-bold text-slate-700 sm:col-span-2">{t('معلومات سريرية للمنفّذ (اختياري)')}
            <textarea maxLength={1000} rows={2} className={input} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <label className="flex items-center gap-2 text-sm font-bold text-slate-700">
            <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />{t('مستعجل')}
          </label>
          <div className="sm:col-span-2">
            <button disabled={busy || providers.length === 0} className={primary}>{t('إرسال للمريض للموافقة')}</button>
            {providers.length === 0 && <p className="mt-2 text-sm text-slate-500">{t('لا يوجد منفّذ منشور من هذا النوع.')}</p>}
          </div>
        </form>
      )}
      <ul className="divide-y divide-slate-100 text-sm">
        {data.requests.map((item) => (
          <li key={item.id} className="py-3">
            <p className="font-bold text-slate-800">{t(kindLabels[item.kind])} · {item.provider}{item.priority === 'urgent' ? ` · ${t('مستعجل')}` : ''}</p>
            <p className="whitespace-pre-wrap text-slate-600">{item.items}</p>
            <p className="text-slate-500">{formatDate(item.created_at)} · {t(statusLabels[item.status] ?? item.status)}</p>
            {item.report && <p className="mt-2 whitespace-pre-wrap rounded-2xl bg-sky-50 p-3 text-slate-800">{item.report}</p>}
            {data.can_send && (item.status === 'pending_patient' || item.status === 'requested') && (
              <button type="button" disabled={busy} onClick={() => void run('cancel', { id: item.id }, t('تم الحفظ.'))} className="mt-1 font-bold text-rose-700 underline">{t('إلغاء الطلب')}</button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
