'use client';

import { useEffect, useState } from 'react';
import { Notice, PageFrame, SignInPrompt, useVerifiedProfile } from '@/app/phase2-ui';
import { getDoctorLocaleCode, useDoctorLocale } from '@/app/doctor/locale';
import { requireSupabaseClient } from '@/lib/supabase';

type StaffMember = {
  id: string;
  staff_id: string;
  full_name: string;
  email: string | null;
  permissions: string[];
  status: 'active' | 'revoked';
  created_at: string;
  revoked_at: string | null;
};

type Invitation = { token: string; email: string; expires_at: string };

export default function DoctorStaffPage() {
  const auth = useVerifiedProfile('doctor');
  const { locale } = useDoctorLocale();
  const [members, setMembers] = useState<StaffMember[]>([]);
  const [email, setEmail] = useState('');
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function loadMembers() {
    const { data, error: requestError } = await requireSupabaseClient().rpc('get_doctor_staff_members');
    if (requestError) throw new Error(requestError.message);
    setMembers(Array.isArray(data) ? data as StaffMember[] : []);
  }

  useEffect(() => {
    if (!auth.profile) return;
    void loadMembers().catch((caught: unknown) => {
      setError(caught instanceof Error ? caught.message : 'تعذر تحميل قائمة موظفي العيادة.');
    });
  }, [auth.profile]);

  async function createInvitation(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    setInvitation(null);
    try {
      const { data, error: requestError } = await requireSupabaseClient()
        .rpc('create_doctor_staff_invitation', { p_email: email.trim() });
      if (requestError) throw new Error(requestError.message);
      if (!data || typeof data !== 'object' || typeof data.token !== 'string' ||
          typeof data.expires_at !== 'string' || typeof data.email !== 'string') {
        throw new Error('استجابة إنشاء الدعوة غير صالحة.');
      }
      setInvitation({ token: data.token, email: data.email, expires_at: data.expires_at });
      setEmail('');
      setMessage('تم إنشاء رمز دعوة لمرة واحدة. شاركه مع الموظف عبر قناة خاصة؛ لا تُرسل المنصة البريد تلقائياً.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر إنشاء دعوة الموظف.');
    } finally {
      setBusy(false);
    }
  }

  async function revoke(memberId: string) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { error: requestError } = await requireSupabaseClient()
        .rpc('revoke_doctor_staff_membership', { p_membership_id: memberId });
      if (requestError) throw new Error(requestError.message);
      setMessage('تم إيقاف صلاحية الموظف.');
      await loadMembers();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر إيقاف صلاحية الموظف.');
    } finally {
      setBusy(false);
    }
  }

  async function copyInvitation() {
    if (!invitation) return;
    const link = `${window.location.origin}/staff/accept?token=${encodeURIComponent(invitation.token)}`;
    try {
      await navigator.clipboard.writeText(link);
      setMessage('تم نسخ رابط الدعوة. تنتهي صلاحيته بعد 48 ساعة ويُستخدم مرة واحدة.');
    } catch {
      setError('تعذر نسخ الرابط تلقائياً. انسخه يدوياً من الحقل.');
    }
  }

  return (
    <PageFrame active="doctor" navActive="doctor-staff-manager">
      {auth.loading && <Notice kind="info">جارٍ التحقق من الحساب المهني…</Notice>}
      {!auth.loading && !auth.user && <SignInPrompt message="سجّل الدخول بحساب طبيب موثّق لإدارة موظفي عيادتك." />}
      {auth.error && <Notice>{auth.error}</Notice>}
      {auth.profile && (
        <main className="mx-auto max-w-5xl">
          <header className="mb-7">
            <p className="kicker">صلاحيات محدودة</p>
            <h1 className="mt-3 text-3xl font-black text-brand-deep">موظفو العيادة</h1>
            <p className="mt-2 max-w-3xl leading-7 text-slate-600">
              صلاحية الموظف الحالية تقتصر على عرض المواعيد وتأكيدها أو إلغائها. لا تمنح وصولاً إلى الملفات الطبية أو التشخيصات أو الوصفات.
            </p>
          </header>
          {(error || message) && <div className="mb-5"><Notice kind={error ? 'error' : 'success'}>{error || message}</Notice></div>}
          <section className="soft-card mb-6 rounded-3xl p-5 sm:p-7">
            <h2 className="text-xl font-black text-brand-deep">دعوة موظف</h2>
            <form onSubmit={createInvitation} className="mt-4 flex flex-col gap-3 sm:flex-row">
              <label className="min-w-0 flex-1">
                <span className="mb-2 block text-sm font-bold text-slate-700">البريد الإلكتروني للموظف</span>
                <input type="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)}
                  className="focus-ring w-full rounded-xl border border-slate-200 bg-white px-4 py-3" autoComplete="email" />
              </label>
              <button disabled={busy} className="focus-ring self-end rounded-xl bg-brand-dark px-5 py-3 font-bold text-white disabled:opacity-50">
                {busy ? 'جارٍ الإنشاء…' : 'إنشاء دعوة'}
              </button>
            </form>
            {invitation && (
              <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4">
                <p className="font-bold text-amber-950">الدعوة إلى {invitation.email}</p>
                <p className="mt-1 text-sm text-amber-900">{locale === 'ar' ? 'انتهاء الصلاحية' : locale === 'fr' ? 'Expiration' : 'Expires'}: {new Date(invitation.expires_at).toLocaleString(getDoctorLocaleCode(locale))}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" onClick={copyInvitation} className="focus-ring rounded-xl bg-white px-4 py-2 text-sm font-bold text-brand-deep">نسخ رابط الدعوة</button>
                  <label className="min-w-0 flex-1">
                    <span className="sr-only">رابط دعوة الموظف</span>
                    <input readOnly value={`${window.location.origin}/staff/accept?token=${encodeURIComponent(invitation.token)}`}
                      className="w-full rounded-xl border border-amber-200 bg-white px-3 py-2 text-xs" dir="ltr" />
                  </label>
                </div>
              </div>
            )}
          </section>
          <section className="soft-card rounded-3xl p-5 sm:p-7">
            <h2 className="text-xl font-black text-brand-deep">أعضاء العيادة</h2>
            {members.length === 0 ? <p className="mt-4 text-slate-600">لا يوجد موظفون مرتبطون بالعيادة حالياً.</p> : (
              <ul className="mt-4 divide-y divide-slate-100">
                {members.map((member) => (
                  <li key={member.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
                    <div>
                      <p className="font-bold text-slate-900">{member.full_name}</p>
                      <p className="text-sm text-slate-500">{member.email ?? member.staff_id}</p>
                      <p className="mt-1 text-xs text-slate-500"><span>الصلاحية:</span> <span>تنظيم المواعيد فقط</span> · {member.status === 'active' ? 'نشطة' : 'موقوفة'}</p>
                    </div>
                    {member.status === 'active' && <button type="button" disabled={busy} onClick={() => void revoke(member.id)}
                      className="focus-ring rounded-xl border border-rose-200 px-4 py-2 text-sm font-bold text-rose-800 disabled:opacity-50">إيقاف العضوية</button>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </main>
      )}
    </PageFrame>
  );
}
