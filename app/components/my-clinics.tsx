'use client';

import { useCallback, useEffect, useState } from 'react';
import { appointmentStatusLabels } from '@/lib/facility';
import { requireSupabaseClient } from '@/lib/supabase';

type ClinicLink = {
  id: string; status: 'pending' | 'active'; clinic: string; wilaya: string;
  appointments: { starts_at: string; status: string; doctor: string }[];
};

type Exam = {
  id: string; kind: 'lab' | 'radiology'; items: string; status: string; report: string;
  clinic: string; doctor: string; provider: string;
};
const examStatuses: Record<string, string> = {
  pending_patient: 'بانتظار موافقتك', requested: 'أُرسل', accepted: 'قيد التنفيذ', completed: 'وصلت النتيجة',
  rejected: 'تعذر تنفيذه', declined: 'رفضته',
};

type Booking = { id: string; clinic: string; date: string; status: 'pending' | 'accepted' | 'declined'; answer: string };
const bookingStatuses = { pending: 'بانتظار رد العيادة', accepted: 'قُبل وحُجز الموعد', declined: 'لم يُقبل' };

const when = (value: string) => new Date(value).toLocaleString('ar-DZ-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Algiers' });
const button = 'focus-ring rounded-full px-5 py-2 text-sm font-bold disabled:opacity-60';

// The patient's side of the clinic link: answer requests, read appointments, withdraw consent.
export function MyClinics() {
  const [links, setLinks] = useState<ClinicLink[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const { data, error: loadError } = await requireSupabaseClient().rpc('get_my_clinic_links');
    if (loadError) setError('تعذر تحميل عياداتك.');
    else setLinks(data as ClinicLink[]);
    const requests = await requireSupabaseClient().rpc('get_my_clinic_exam_requests');
    if (requests.error) setError('تعذر تحميل طلبات الفحص.');
    else setExams(requests.data as Exam[]);
    const sent = await requireSupabaseClient().rpc('get_my_clinic_bookings');
    if (sent.error) setError('تعذر تحميل طلبات المواعيد.');
    else setBookings(sent.data as Booking[]);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const respond = async (id: string, accept: boolean) => {
    setBusy(true);
    setError('');
    const { error: requestError } = await requireSupabaseClient().rpc('respond_my_clinic_link', { p_link_id: id, p_accept: accept });
    await load();
    if (requestError) setError('تعذر تنفيذ الطلب.');
    setBusy(false);
  };

  const answerExam = async (id: string, accept: boolean) => {
    setBusy(true);
    setError('');
    const { error: requestError } = await requireSupabaseClient().rpc('respond_my_clinic_exam_request', { p_id: id, p_accept: accept });
    await load();
    if (requestError) setError('تعذر تنفيذ الطلب.');
    setBusy(false);
  };

  const cancelBooking = async (id: string) => {
    setBusy(true);
    setError('');
    const { error: requestError } = await requireSupabaseClient().rpc('cancel_my_clinic_booking', { p_id: id });
    await load();
    if (requestError) setError('تعذر تنفيذ الطلب.');
    setBusy(false);
  };

  return (
    <section className="rounded-[24px] border border-sky-100 bg-white p-6 shadow-sm" aria-labelledby="clinics-title">
      <h2 id="clinics-title" className="text-lg font-black text-brand-deep">عياداتي</h2>
      {error && <p role="alert" className="mt-2 text-sm font-bold text-rose-700">{error}</p>}
      {links.length === 0 && !error && <p className="mt-2 text-sm leading-7 text-slate-500">لا توجد عيادة مرتبطة. لتصلك مواعيدك، أعطِ العيادة كود حسابك.</p>}
      <ul className="mt-3 space-y-3">
        {links.map((link) => (
          <li key={link.id} className="rounded-2xl border border-slate-100 p-4 text-sm">
            <p className="font-black text-slate-800">{link.clinic} · {link.wilaya}</p>
            {link.status === 'pending' ? (
              <>
                <p className="mt-1 leading-7 text-slate-600">تطلب ربط حسابك بملفك لديها. إن وافقت ترى مواعيدك وتصلك إشعاراتها، ولا تُشارك أي بيانات طبية.</p>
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
                      <li key={item.starts_at + item.doctor} className="flex flex-wrap justify-between gap-2 py-2">
                        <span>{when(item.starts_at)} · {item.doctor}</span>
                        <span className="text-slate-500">{appointmentStatusLabels[item.status] ?? item.status}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <button type="button" disabled={busy} onClick={() => { if (window.confirm('إلغاء ربط حسابك بهذه العيادة؟')) void respond(link.id, false); }} className={`${button} mt-3 border border-rose-200 text-rose-800`}>إلغاء الربط</button>
              </>
            )}
          </li>
        ))}
      </ul>
      {bookings.length > 0 && (
        <>
          <h3 className="mt-6 font-black text-brand-deep">طلبات المواعيد</h3>
          <ul className="mt-3 space-y-3">
            {bookings.map((booking) => (
              <li key={booking.id} className="rounded-2xl border border-slate-100 p-4 text-sm">
                <p className="font-black text-slate-800">{booking.clinic} · {booking.date}</p>
                <p className="text-slate-500">{bookingStatuses[booking.status]}</p>
                {booking.answer && <p className="mt-1 text-slate-700">{booking.answer}</p>}
                {booking.status === 'pending' && (
                  <button type="button" disabled={busy} onClick={() => { if (window.confirm('إلغاء طلب الموعد؟')) void cancelBooking(booking.id); }} className={`${button} mt-2 border border-rose-200 text-rose-800`}>إلغاء الطلب</button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {exams.length > 0 && (
        <>
          <h3 className="mt-6 font-black text-brand-deep">طلبات الفحص</h3>
          <ul className="mt-3 space-y-3">
            {exams.map((exam) => (
              <li key={exam.id} className="rounded-2xl border border-slate-100 p-4 text-sm">
                <p className="font-black text-slate-800">{exam.kind === 'lab' ? 'تحاليل' : 'أشعة'} · {exam.provider}</p>
                <p className="text-slate-500">{exam.clinic} · {exam.doctor} · {examStatuses[exam.status] ?? exam.status}</p>
                <p className="mt-1 whitespace-pre-wrap text-slate-700">{exam.items}</p>
                {exam.report && <p className="mt-2 whitespace-pre-wrap rounded-xl bg-sky-50 p-3">{exam.report}</p>}
                {exam.status === 'pending_patient' && (
                  <>
                    <p className="mt-2 leading-7 text-slate-600">إن وافقت يرى {exam.provider} اسمك وكود حسابك والفحوصات المطلوبة وما كتبه الطبيب له.</p>
                    <div className="mt-2 flex gap-2">
                      <button type="button" disabled={busy} onClick={() => void answerExam(exam.id, true)} className={`${button} bg-brand-deep text-white`}>أوافق على الإرسال</button>
                      <button type="button" disabled={busy} onClick={() => void answerExam(exam.id, false)} className={`${button} border border-slate-200 text-slate-700`}>أرفض</button>
                    </div>
                  </>
                )}
                {exam.status === 'requested' && (
                  <button type="button" disabled={busy} onClick={() => { if (window.confirm('سحب هذا الطلب؟')) void answerExam(exam.id, false); }} className={`${button} mt-2 border border-rose-200 text-rose-800`}>سحب الموافقة</button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
