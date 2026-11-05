'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { requireSupabaseClient } from '@/lib/supabase';
import { MissingProfileError, syncProfileClaims } from '@/lib/sync-profile-claims';

export type AppRole = 'patient' | 'lab' | 'doctor' | 'pharmacy';
export type Profile = {
  user_id: string;
  full_name: string;
  category: AppRole;
  app_role: AppRole;
  status: 'ready' | 'pending' | 'blocked';
  patient_code: string | null;
  professional_code: string | null;
};

export function useVerifiedProfile(requiredRole: AppRole) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [profileMissing, setProfileMissing] = useState(false);
  const [retryVersion, setRetryVersion] = useState(0);

  useEffect(() => {
    const app = getFirebaseApp();
    if (!app) {
      setError('إعداد تسجيل الدخول غير مكتمل. أضف مفاتيح Firebase إلى إعدادات التطبيق.');
      setLoading(false);
      return;
    }

    let active = true;
    const unsubscribe = onAuthStateChanged(getAuth(app), async (nextUser) => {
      if (!active) return;
      setUser(nextUser);
      setProfile(null);
      setError('');
      setProfileMissing(false);
      if (!nextUser) {
        setLoading(false);
        return;
      }

      setLoading(true);
      try {
        await syncProfileClaims(nextUser, requiredRole);
        const { data, error: profileError } = await requireSupabaseClient()
          .from('profiles')
          .select('user_id, full_name, category, app_role, status, patient_code, professional_code')
          .eq('user_id', nextUser.uid)
          .maybeSingle();
        if (profileError) {
          throw new Error('تعذر التحقق من ملف الحساب الآن. أعد المحاولة بعد قليل.');
        }
        if (!data) {
          if (active) setProfileMissing(true);
          throw new Error('لم يُعثر على ملف Doctor DZ مرتبط بحسابك الحالي.');
        }
        const loaded = data as Profile;
        if (loaded.app_role !== requiredRole || loaded.category !== requiredRole) {
          throw new Error('هذه الصفحة مخصصة لفئة حساب أخرى. استخدم الحساب المناسب أو ارجع إلى الصفحة الرئيسية.');
        }
        if (loaded.status !== 'ready') {
          throw new Error(loaded.status === 'pending'
            ? 'الحساب المهني ما زال قيد المراجعة؛ ستتوفر الخدمة بعد التحقق.'
            : 'الوصول إلى هذا الحساب متوقف حالياً، لذلك لا يمكن فتح هذه الخدمة.');
        }
        if (active) setProfile(loaded);
      } catch (caught) {
        if (active) {
          if (caught instanceof MissingProfileError) setProfileMissing(true);
          setError(caught instanceof Error ? caught.message : 'تعذر التحقق من الحساب.');
        }
      } finally {
        if (active) setLoading(false);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [requiredRole, retryVersion]);

  return {
    user,
    profile,
    loading,
    error,
    profileMissing,
    setError,
    retry: () => {
      setLoading(true);
      setError('');
      setRetryVersion((version) => version + 1);
    },
  };
}

export function Phase2Header({ active }: { active: 'patient' | 'patient-order' | 'lab' | 'doctor' | 'pharmacy' }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const links = [
    { href: '/medical-file', label: 'ملفي الطبي', role: 'patient' },
    { href: '/pharmacy/order', label: 'طلب من صيدلية', role: 'patient-order' },
    { href: '/lab', label: 'استقبال المختبر', role: 'lab' },
    { href: '/doctor/share', label: 'عرض مشاركة الطبيب', role: 'doctor' },
    { href: '/pharmacy', label: 'مساحة الصيدلية', role: 'pharmacy' },
  ] as const;
  return (
    <header className="section-shell pt-5">
      <nav className="rounded-[22px] border border-sky-100 bg-white/90 px-4 py-3 shadow-sm sm:px-6 md:flex md:items-center md:justify-between md:gap-4" aria-label="التنقل الرئيسي">
        <div className="flex items-center justify-between gap-3">
          <Link href="/" className="focus-ring flex items-center gap-3 rounded-xl" aria-label="Doctor DZ الرئيسية">
            <span className="flex h-10 w-10 items-center justify-center rounded-[14px] bg-brand-deep text-sm font-black text-white">DZ</span>
            <span>
              <span className="block font-black leading-5 text-brand-deep">Doctor DZ</span>
              <span className="block text-[11px] text-slate-500">ملفات صحية بإذن واضح</span>
            </span>
          </Link>
          <button
            type="button"
            className="focus-ring inline-flex min-h-10 items-center gap-2 rounded-xl border border-sky-100 px-3 text-sm font-bold text-brand-deep hover:bg-sky-50 md:hidden"
            aria-expanded={mobileOpen}
            aria-controls="phase2-navigation-links"
            onClick={() => setMobileOpen((open) => !open)}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              {mobileOpen ? <><path d="m6 6 12 12" /><path d="M18 6 6 18" /></> : <><path d="M4 6h16" /><path d="M4 12h16" /><path d="M4 18h16" /></>}
            </svg>
            {mobileOpen ? 'إغلاق' : 'القائمة'}
          </button>
        </div>
        <div id="phase2-navigation-links" className={`${mobileOpen ? 'grid' : 'hidden'} mt-3 gap-1.5 border-t border-sky-50 pt-3 text-sm font-bold md:mt-0 md:flex md:justify-end md:border-0 md:pt-0`}>
          {links.map((link) => (
            <Link key={link.href} href={link.href} aria-current={active === link.role ? 'page' : undefined} onClick={() => setMobileOpen(false)}
              className={`focus-ring rounded-xl px-3 py-2 transition ${active === link.role ? 'bg-brand-light text-brand-deep' : 'text-slate-600 hover:bg-sky-50'}`}>
              {link.label}
            </Link>
          ))}
        </div>
      </nav>
    </header>
  );
}

export function PageFrame({ active, navActive, children }: { active: 'patient' | 'lab' | 'doctor' | 'pharmacy'; navActive?: 'patient' | 'patient-order' | 'lab' | 'doctor' | 'pharmacy'; children: React.ReactNode }) {
  const portal = {
    patient: { image: '/role-art/patient.webp', title: 'مساحة المريض', note: 'ملفك الصحي، بإذنك' },
    lab: { image: '/role-art/lab.webp', title: 'مساحة المختبر', note: 'نتائج دقيقة، بوصول موثّق' },
    doctor: { image: '/role-art/doctor.webp', title: 'مساحة الطبيب', note: 'رعاية متصلة بموافقة المريض' },
    pharmacy: { image: '/role-art/pharmacy.webp', title: 'مساحة الصيدلية', note: 'ملف مهني موثّق' },
  }[active];
  return (
    <main className="min-h-screen pb-14">
      <Phase2Header active={navActive ?? active} />
      <div className="section-shell pt-8 md:pt-12">
        {active !== 'patient' && (
          <aside className="role-visual-stage mb-7" aria-label={portal.title}>
            <div aria-hidden="true" className="role-visual-orbit" />
            <div className="role-visual-copy">
              <span className="role-visual-label">Doctor DZ · {portal.title}</span>
              <p>{portal.note}</p>
            </div>
            <div className="role-visual-object" aria-hidden="true">
              <span className="role-visual-shadow" />
              <Image src={portal.image} alt="" width={220} height={170} className="role-visual-art" />
              <span className="role-visual-seal">DZ</span>
            </div>
          </aside>
        )}
        {children}
      </div>
    </main>
  );
}
export function SignInPrompt({ message }: { message: string }) {
  return (
    <section className="mx-auto max-w-xl rounded-[24px] border border-sky-100 bg-white p-7 text-center shadow-sm">
      <h2 className="mt-4 text-2xl font-black text-brand-deep">يلزم تسجيل الدخول</h2>
      <p className="mt-2 leading-7 text-slate-600">{message}</p>
      <Link href="/auth" className="focus-ring mt-5 inline-flex rounded-full bg-brand-dark px-5 py-3 font-bold text-white hover:bg-brand-deep">الانتقال إلى تسجيل الدخول</Link>
    </section>
  );
}

export function Notice({ kind = 'error', children }: { kind?: 'error' | 'success' | 'info'; children: React.ReactNode }) {
  const colors = {
    error: 'border-red-200 bg-red-50 text-red-900',
    success: 'border-emerald-200 bg-emerald-50 text-emerald-900',
    info: 'border-sky-200 bg-sky-50 text-sky-900',
  };
  return <div role={kind === 'error' ? 'alert' : 'status'} aria-live="polite" className={`rounded-2xl border px-4 py-3 text-sm leading-7 ${colors[kind]}`}>{children}</div>;
}

export function Field({ label, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label className="block">
      <span className="mb-2 block text-sm font-extrabold text-slate-700">{label}</span>
      <input {...props} className={`focus-ring w-full rounded-[14px] border border-slate-200 bg-white px-4 py-3 text-slate-800 placeholder:text-slate-400 ${props.className ?? ''}`} />
    </label>
  );
}
