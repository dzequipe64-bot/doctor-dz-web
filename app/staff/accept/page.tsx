'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { registerWithEmail, sendEmailVerificationLink, signInWithEmailPassword, type User } from '@/lib/firebase';
import { requireSupabaseClient } from '@/lib/supabase';
import { syncProfileClaims } from '@/lib/sync-profile-claims';

export default function AcceptStaffInvitationPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [token, setToken] = useState('');
  const [register, setRegister] = useState(true);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setToken(params.get('token') ?? '');
    if (params.has('token')) window.history.replaceState(null, '', '/staff/accept');
  }, []);

  async function accept(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    if (!token || !consent || (register && !fullName.trim())) {
      setError('تحقق من رمز الدعوة والاسم والموافقة على سياسة الخصوصية.');
      return;
    }
    setBusy(true);
    let user: User | null = null;
    try {
      if (register) {
        user = await registerWithEmail(email.trim(), password);
        await sendEmailVerificationLink(user);
        setRegister(false);
        setNotice('تم إنشاء الهوية. تحقق من بريدك الإلكتروني ثم سجّل الدخول هنا لإكمال قبول الدعوة.');
        return;
      }
      user = await signInWithEmailPassword(email.trim(), password);
      const { data, error: invokeError } = await requireSupabaseClient().functions.invoke('accept-doctor-staff-invitation', {
        body: { invitation_token: token, full_name: fullName.trim(), consent: true },
        headers: { Authorization: `Bearer ${await user.getIdToken()}` },
      });
      if (invokeError || data?.error) {
        const detail = data?.error ?? invokeError?.message ?? 'تعذر قبول الدعوة.';
        if (invokeError?.status === 500) {
          try {
            await syncProfileClaims(user, 'doctor_staff');
            router.replace('/staff');
            return;
          } catch {
            throw new Error(detail);
          }
        }
        throw new Error(detail);
      }
      await user.getIdToken(true);
      await syncProfileClaims(user, 'doctor_staff');
      router.replace('/staff');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر قبول الدعوة.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main dir="rtl" className="section-shell min-h-screen py-12">
      <section className="soft-card mx-auto max-w-xl rounded-3xl p-6 sm:p-8">
        <Link href="/" className="font-black text-brand-deep">Doctor DZ</Link>
        <p className="kicker mt-7">دعوة موظف عيادة</p>
        <h1 className="mt-3 text-3xl font-black text-brand-deep">تفعيل حساب الموظف</h1>
        <p className="mt-3 leading-7 text-slate-600">يجب استخدام البريد الإلكتروني الذي استلم الدعوة. الدعوة خاصة بعيادة محددة وبصلاحية تنظيم المواعيد فقط.</p>
        {error && <p role="alert" className="mt-5 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{error}</p>}
        {notice && <p role="status" className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}
        <form onSubmit={accept} className="mt-6 grid gap-4">
          {!token && <label className="grid gap-2 text-sm font-bold">رمز الدعوة<input value={token} onChange={(event) => setToken(event.target.value.trim())} className="focus-ring rounded-xl border border-slate-200 px-4 py-3" /></label>}
          {register && <label className="grid gap-2 text-sm font-bold">الاسم الكامل<input required maxLength={160} value={fullName} onChange={(event) => setFullName(event.target.value)} className="focus-ring rounded-xl border border-slate-200 px-4 py-3" /></label>}
          <label className="grid gap-2 text-sm font-bold">البريد الإلكتروني<input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className="focus-ring rounded-xl border border-slate-200 px-4 py-3" /></label>
          <label className="grid gap-2 text-sm font-bold">كلمة المرور<input required type="password" minLength={6} autoComplete={register ? 'new-password' : 'current-password'} value={password} onChange={(event) => setPassword(event.target.value)} className="focus-ring rounded-xl border border-slate-200 px-4 py-3" /></label>
          <label className="flex items-start gap-3 text-sm leading-6 text-slate-700">
            <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} className="mt-1" />
            <span>أوافق على سياسة الخصوصية وأفهم أن الحساب يتيح المواعيد فقط دون الملفات الطبية.</span>
          </label>
          <button disabled={busy} className="focus-ring rounded-xl bg-brand-dark px-5 py-3 font-bold text-white disabled:opacity-50">
            {busy ? 'جارٍ قبول الدعوة…' : 'قبول الدعوة'}
          </button>
        </form>
        <button type="button" onClick={() => setRegister((value) => !value)} className="focus-ring mt-4 text-sm font-bold text-brand-dark underline">
          {register ? 'لدي حساب Firebase بالفعل' : 'إنشاء حساب جديد'}
        </button>
      </section>
    </main>
  );
}
