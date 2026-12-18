'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatDate } from '@/lib/facility';
import { useFacilityLocale } from '@/lib/facility-i18n';
import { card, input, primary, secondary, useClinicRequest } from './clinic-common';

type Data = {
  front_desk: boolean;
  requests: { id: string; name: string; phone: string; date: string; period: string; department: string; reason: string; matches: { id: string; label: string }[] }[];
  doctors: { member_id: string; name: string }[];
};
type Choice = { member_id: string; date: string; time: string; patient_id: string; answer: string };
const periods: Record<string, string> = { any: 'أي وقت', morning: 'صباحاً', afternoon: 'مساءً' };

// Requests sent from the public clinic page. Accepting books the appointment and links the patient file.
export function ClinicBookingRequests({ onAccepted }: { onAccepted: () => void }) {
  const { t } = useFacilityLocale();
  const { user, busy, request, status } = useClinicRequest();
  const [data, setData] = useState<Data | null>(null);
  const [choices, setChoices] = useState<Record<string, Partial<Choice>>>({});

  const run = useCallback(async (operation: 'list' | 'accept' | 'decline', values: Record<string, unknown>, done?: string) => {
    const result = await request<Data>({ action: 'clinic-bookings', operation, data: values }, done);
    if (result) setData(result);
    return Boolean(result);
  }, [request]);

  useEffect(() => { if (user) void run('list', {}); }, [user, run]);

  if (!data?.front_desk || data.requests.length === 0) return data ? <div className="print:hidden">{status}</div> : null;

  return (
    <section className={`${card} space-y-4 print:hidden`}>
      <h2 className="text-lg font-black text-brand-deep">{t('طلبات المواعيد')} ({data.requests.length})</h2>
      {status}
      <ul className="space-y-3">
        {data.requests.map((item) => {
          const choice = choices[item.id] ?? {};
          const set = (values: Partial<Choice>) => setChoices({ ...choices, [item.id]: { ...choice, ...values } });
          const date = choice.date ?? item.date;
          return (
            <li key={item.id} className="rounded-2xl border border-slate-100 p-4 text-sm">
              <p className="font-black text-slate-800">{item.name} · <span dir="ltr">{item.phone}</span></p>
              <p className="text-slate-500">{formatDate(item.date)} · {t(periods[item.period] ?? item.period)}{item.department ? ` · ${item.department}` : ''}</p>
              {item.reason && <p className="mt-1 whitespace-pre-wrap text-slate-700">{item.reason}</p>}
              <form className="mt-3 grid gap-2 sm:grid-cols-3" onSubmit={(event) => {
                event.preventDefault();
                void run('accept', { id: item.id, member_id: choice.member_id, date, time: choice.time, patient_id: choice.patient_id ?? '' }, t('تم الحفظ.'))
                  .then((ok) => { if (ok) onAccepted(); });
              }}>
                <select required aria-label={t('الطبيب')} className={input} value={choice.member_id ?? ''} onChange={(e) => set({ member_id: e.target.value })}>
                  <option value="">{t('الطبيب')}</option>
                  {data.doctors.map((doctor) => <option key={doctor.member_id} value={doctor.member_id}>{doctor.name}</option>)}
                </select>
                <input type="date" required aria-label={t('التاريخ')} className={input} value={date} onChange={(e) => set({ date: e.target.value })} />
                <input type="time" required aria-label={t('الساعة')} className={input} value={choice.time ?? ''} onChange={(e) => set({ time: e.target.value })} />
                {item.matches.length > 0 && (
                  <label className="block font-bold text-slate-700 sm:col-span-3">{t('ملف بنفس رقم الهاتف')}
                    <select className={input} value={choice.patient_id ?? ''} onChange={(e) => set({ patient_id: e.target.value })}>
                      <option value="">{t('فتح ملف جديد')}</option>
                      {item.matches.map((match) => <option key={match.id} value={match.id}>{match.label}</option>)}
                    </select>
                  </label>
                )}
                <button disabled={busy} className={primary}>{t('قبول وحجز الموعد')}</button>
                <input maxLength={300} aria-label={t('رد للمريض (اختياري)')} placeholder={t('رد للمريض (اختياري)')} className={input} value={choice.answer ?? ''} onChange={(e) => set({ answer: e.target.value })} />
                <button type="button" disabled={busy} className={secondary} onClick={() => { if (window.confirm(t('رفض هذا الطلب؟'))) void run('decline', { id: item.id, answer: choice.answer ?? '' }, t('تم الحفظ.')); }}>{t('رفض')}</button>
              </form>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
