'use client';

import { useEffect, useState } from 'react';
import { Notice, PageFrame, SignInPrompt, useVerifiedProfile } from '@/app/phase2-ui';
import { requireSupabaseClient } from '@/lib/supabase';

type StaffAppointment = {
  id: string;
  patient_name: string | null;
  starts_at: string;
  duration_minutes: number;
  status: string;
};

export default function StaffWorkspacePage() {
  const auth = useVerifiedProfile('doctor_staff');
  const [appointments, setAppointments] = useState<StaffAppointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');

  async function loadAppointments() {
    setLoading(true);
    setError('');
    try {
      const { data, error: requestError } = await requireSupabaseClient().rpc('get_doctor_staff_appointments');
      if (requestError) throw new Error(requestError.message);
      setAppointments(Array.isArray(data) ? data as StaffAppointment[] : []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحميل مواعيد العيادة.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (auth.profile) void loadAppointments();
  }, [auth.profile]);

  async function updateStatus(appointmentId: string, status: 'confirmed' | 'canceled') {
    setBusyId(appointmentId);
    setError('');
    try {
      const { error: requestError } = await requireSupabaseClient().rpc('update_doctor_staff_appointment', {
        p_appointment_id: appointmentId,
        p_status: status,
      });
      if (requestError) throw new Error(requestError.message);
      await loadAppointments();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحديث الموعد.');
    } finally {
      setBusyId('');
    }
  }

  return (
    <PageFrame active="doctor_staff" navActive="doctor_staff">
      {auth.loading && <Notice kind="info">جارٍ التحقق من صلاحية الموظف…</Notice>}
      {!auth.loading && !auth.user && <SignInPrompt message="سجّل الدخول من خلال رابط دعوة عيادتك." />}
      {(auth.error || error) && <Notice>{auth.error || error}</Notice>}
      {auth.profile && (
        <main dir="rtl" className="mx-auto max-w-5xl">
          <header className="mb-7">
            <p className="kicker">صلاحية تنظيم المواعيد</p>
            <h1 className="mt-3 text-3xl font-black text-brand-deep">مواعيد العيادة</h1>
            <p className="mt-2 leading-7 text-slate-600">تعرض هذه المساحة الحد الأدنى من معلومات المواعيد فقط. لا تتيح الملف الطبي أو التشخيصات أو الوصفات.</p>
          </header>
          {loading ? <Notice kind="info">جارٍ تحميل المواعيد…</Notice> : appointments.length === 0 ? (
            <section className="soft-card rounded-3xl p-7 text-center text-slate-600">لا توجد مواعيد ضمن الفترة الحالية.</section>
          ) : (
            <section className="grid gap-3" aria-label="قائمة المواعيد">
              {appointments.map((appointment) => (
                <article key={appointment.id} className="soft-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-5">
                  <div>
                    <h2 className="font-black text-brand-deep">{appointment.patient_name ?? 'مريض'}</h2>
                    <p className="mt-1 text-sm text-slate-600">{new Date(appointment.starts_at).toLocaleString('ar-DZ-u-nu-latn')} · {appointment.duration_minutes} دقيقة</p>
                    <p className="mt-1 text-xs text-slate-500">الحالة: {appointment.status === 'pending' ? 'بانتظار التأكيد' : appointment.status === 'confirmed' ? 'مؤكد' : 'تم تغيير الموعد'}</p>
                  </div>
                  <div className="flex gap-2">
                    {appointment.status === 'pending' && <button disabled={busyId === appointment.id} onClick={() => void updateStatus(appointment.id, 'confirmed')}
                      className="focus-ring rounded-xl bg-brand-dark px-4 py-2 text-sm font-bold text-white disabled:opacity-50">تأكيد</button>}
                    <button disabled={busyId === appointment.id} onClick={() => void updateStatus(appointment.id, 'canceled')}
                      className="focus-ring rounded-xl border border-rose-200 px-4 py-2 text-sm font-bold text-rose-800 disabled:opacity-50">إلغاء</button>
                  </div>
                </article>
              ))}
            </section>
          )}
        </main>
      )}
    </PageFrame>
  );
}
