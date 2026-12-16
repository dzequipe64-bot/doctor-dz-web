'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { registerWithEmail, sendEmailVerificationLink, signInWithEmailPassword, type User } from '@/lib/firebase';
import { requireSupabaseClient } from '@/lib/supabase';
import { syncProfileClaims } from '@/lib/sync-profile-claims';

export default function AcceptFacilityStaffInvitationPage() {
  const router = useRouter();
  const [locale, setLocale] = useState<'fr' | 'ar'>('ar');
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
  }, []);

  async function accept(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    if (!token || !consent || !fullName.trim()) {
      setError(tx(
        'Vérifiez le jeton d’invitation, le nom et le consentement.',
        'تحقق من رمز الدعوة والاسم والموافقة على الخصوصية.',
      ));
      return;
    }
    setBusy(true);
    let user: User | null = null;
    try {
      if (register) {
        user = await registerWithEmail(email.trim(), password);
        await sendEmailVerificationLink(user);
        setRegister(false);
        setNotice(tx(
          'Le compte est créé. Vérifiez l’e-mail puis connectez-vous pour accepter l’invitation de l’établissement.',
          'تم إنشاء الحساب. تحقق من البريد الإلكتروني ثم سجّل الدخول لإكمال دعوة المؤسسة.',
        ));
        return;
      }
      user = await signInWithEmailPassword(email.trim(), password);
      const { data, error: invokeError } = await requireSupabaseClient().functions.invoke('accept-facility-staff-invitation', {
        body: { invitation_token: token, full_name: fullName.trim(), consent: true },
        headers: { Authorization: `Bearer ${await user.getIdToken()}` },
      });
      if (invokeError || data?.error) {
        throw new Error(data?.error ?? invokeError?.message ?? tx(
          'Impossible d’accepter l’invitation de l’établissement.',
          'تعذر قبول دعوة المؤسسة.',
        ));
      }
      await user.getIdToken(true);
      const joined = data as { keeps_category?: string; facility_type?: string };
      await syncProfileClaims(user, joined.keeps_category === 'doctor' ? 'doctor' : 'facility_staff');
      router.replace(joined.facility_type === 'clinic_private' ? '/clinic' : '/hospital');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : tx(
        'Impossible d’accepter l’invitation de l’établissement.',
        'تعذر قبول دعوة المؤسسة.',
      ));
    } finally {
      setBusy(false);
    }
  }

  function tx(fr: string, ar: string) {
    return locale === 'ar' ? ar : fr;
  }

  return (
    <main dir={locale === 'ar' ? 'rtl' : 'ltr'} className="section-shell min-h-screen py-12">
      <section className="soft-card mx-auto max-w-xl rounded-3xl p-6 sm:p-8">
        <Link href="/" className="font-black text-brand-deep">Doctor DZ</Link>
        <div className="mt-5 flex gap-2">
          <button type="button" aria-pressed={locale === 'fr'} onClick={() => setLocale('fr')} className={`min-h-9 rounded-lg border px-3 text-xs font-bold ${locale === 'fr' ? 'border-brand-dark bg-brand-dark text-white' : 'border-slate-200 bg-white text-slate-700'}`}>FR</button>
          <button type="button" aria-pressed={locale === 'ar'} onClick={() => setLocale('ar')} className={`min-h-9 rounded-lg border px-3 text-xs font-bold ${locale === 'ar' ? 'border-brand-dark bg-brand-dark text-white' : 'border-slate-200 bg-white text-slate-700'}`}>العربية</button>
        </div>
        <p className="kicker mt-7">{tx('Invitation équipe de l’établissement', 'دعوة موظف مؤسسة صحية')}</p>
        <h1 className="mt-3 text-3xl font-black text-brand-deep">{tx('Activer le compte du collaborateur', 'تفعيل حساب موظف المؤسسة')}</h1>
        <p className="mt-3 leading-7 text-slate-600">
          {tx(
            'Utilisez l’e-mail invité. Vos droits dépendent du rôle attribué par l’établissement.',
            'استخدم البريد المدعو. صلاحياتك تتحدد بحسب الدور الذي منحته لك المؤسسة.',
          )}
        </p>
        {error && <p role="alert" className="mt-5 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{error}</p>}
        {notice && <p role="status" className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}
        <form onSubmit={accept} className="mt-6 grid gap-4">
          {!token && (
            <label className="grid gap-2 text-sm font-bold">
              {tx('Jeton d’invitation', 'رمز الدعوة')}
              <input value={token} onChange={(event) => setToken(event.target.value.trim())} className="focus-ring rounded-xl border border-slate-200 px-4 py-3" dir="ltr" />
            </label>
          )}
          <label className="grid gap-2 text-sm font-bold">
            {tx('Nom complet', 'الاسم الكامل')}
            <input required maxLength={160} value={fullName} onChange={(event) => setFullName(event.target.value)} className="focus-ring rounded-xl border border-slate-200 px-4 py-3" />
          </label>
          <label className="grid gap-2 text-sm font-bold">
            {tx('E-mail', 'البريد الإلكتروني')}
            <input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className="focus-ring rounded-xl border border-slate-200 px-4 py-3" dir="ltr" />
          </label>
          <label className="grid gap-2 text-sm font-bold">
            {tx('Mot de passe', 'كلمة المرور')}
            <input required type="password" minLength={6} autoComplete={register ? 'new-password' : 'current-password'} value={password} onChange={(event) => setPassword(event.target.value)} className="focus-ring rounded-xl border border-slate-200 px-4 py-3" dir="ltr" />
          </label>
          <label className="flex items-start gap-3 text-sm leading-6 text-slate-700">
            <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} className="mt-1" />
            <span>{tx(
              'J’accepte la politique de confidentialité Doctor DZ.',
              'أوافق على سياسة الخصوصية في Doctor DZ.',
            )}</span>
          </label>
          <button disabled={busy} className="focus-ring rounded-xl bg-brand-dark px-5 py-3 font-bold text-white disabled:opacity-50">
            {busy
              ? tx('Acceptation…', 'جارٍ قبول الدعوة…')
              : tx('Accepter l’invitation', 'قبول الدعوة')}
          </button>
        </form>
        <button type="button" onClick={() => setRegister((value) => !value)} className="focus-ring mt-4 text-sm font-bold text-brand-dark underline">
          {register
            ? tx('J’ai déjà un compte Firebase', 'لدي حساب Firebase بالفعل')
            : tx('Créer un nouveau compte', 'إنشاء حساب جديد')}
        </button>
      </section>
    </main>
  );
}
