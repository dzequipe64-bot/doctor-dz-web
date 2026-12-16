'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp, signOutCurrentUser } from '@/lib/firebase';
import { requireSupabaseClient } from '@/lib/supabase';
import { MissingProfileError, syncProfileClaims } from '@/lib/sync-profile-claims';
import { DoctorLanguageSelector, DoctorLocaleProvider, DoctorLocalized, translateDoctorText, useDoctorLocale } from '@/app/doctor/locale';

export type AppRole = 'patient' | 'lab' | 'doctor' | 'pharmacy' | 'doctor_staff' | 'radiology' | 'radiology_staff';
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

type Phase2NavigationRole = 'patient' | 'patient-order' | 'lab' | 'doctor' | 'pharmacy' | 'doctor_staff' | 'doctor-staff-manager' | 'radiology' | 'radiology_staff' | 'clinic' | 'hospital';
type Phase2NavigationLink = { href: string; label: string; role: string };

const professionalPlanAudience: Partial<Record<Phase2NavigationRole, 'doctor' | 'lab' | 'pharmacy' | 'radiology'>> = {
  doctor: 'doctor',
  'doctor-staff-manager': 'doctor',
  lab: 'lab',
  pharmacy: 'pharmacy',
  radiology: 'radiology',
};

function getPhase2NavigationLinks(active: Phase2NavigationRole): Phase2NavigationLink[] {
  const doctorNavigation = active === 'doctor' || active === 'doctor-staff-manager';
  if (doctorNavigation) {
    return [
      { href: '/doctor/share', label: 'عرض مشاركة الطبيب', role: 'doctor' },
      { href: '/directory?category=pharmacy', label: 'الصيدليات', role: 'pharmacy-search' },
      { href: '/doctor/staff', label: 'فريق العيادة', role: 'doctor-staff-manager' },
    ];
  }
  if (active === 'patient' || active === 'patient-order') {
    return [
      { href: '/medical-file', label: 'ملفي الطبي', role: 'patient' },
      { href: '/pharmacy/order', label: 'البحث عن دواء', role: 'patient-order' },
    ];
  }
  if (active === 'pharmacy') return [{ href: '/pharmacy', label: 'مساحة الصيدلية', role: 'pharmacy' }];
  if (active === 'lab') return [{ href: '/lab', label: 'استقبال المختبر', role: 'lab' }];
  if (active === 'radiology') return [{ href: '/radiology', label: 'مركز الأشعة', role: 'radiology' }];
  if (active === 'doctor_staff') return [{ href: '/staff', label: 'مواعيد العيادة', role: 'doctor_staff' }];
  if (active === 'radiology_staff') return [{ href: '/staff/radiology', label: 'طلبات الأشعة', role: 'radiology_staff' }];
  return [];
}

export function Phase2Header({ active }: { active: Phase2NavigationRole }) {
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState('');
  const doctorNavigation = active === 'doctor' || active === 'doctor-staff-manager';
  const { locale } = useDoctorLocale();
  const links = getPhase2NavigationLinks(active);
  const planAudience = professionalPlanAudience[active];
  const navigationLinks = planAudience
    ? [
        ...links,
        { href: '/profile', label: 'ملفي التعريفي', role: 'profile' },
        { href: '/directory', label: 'الدليل المهني', role: 'directory' },
        { href: `/plans#plans-${planAudience}`, label: 'الاشتراك والأسعار', role: 'plans' },
      ]
    : links;

  useEffect(() => {
    const app = getFirebaseApp();
    return app ? onAuthStateChanged(getAuth(app), setCurrentUser) : undefined;
  }, []);

  const handleSignOut = async () => {
    const confirmation = doctorNavigation
      ? translateDoctorText('هل تريد تسجيل الخروج؟ لن يُحذف حسابك أو بياناتك.', locale)
      : 'هل تريد تسجيل الخروج؟ لن يُحذف حسابك أو بياناتك.';
    if (signingOut || !window.confirm(confirmation)) return;

    setSigningOut(true);
    setSignOutError('');
    try {
      await signOutCurrentUser();
      router.replace('/auth?mode=login');
    } catch {
      setSignOutError(doctorNavigation
        ? translateDoctorText('تعذر تسجيل الخروج الآن. أعد المحاولة.', locale)
        : 'تعذر تسجيل الخروج الآن. أعد المحاولة.');
      setSigningOut(false);
    }
  };
  return (
    <header className={`section-shell pt-5 ${doctorNavigation ? 'phase2-header--doctor' : ''}`}>
      <nav className="rounded-[22px] border border-sky-100 bg-white/90 px-4 py-3 shadow-sm sm:px-6 md:flex md:items-center md:justify-between md:gap-4" aria-label={doctorNavigation ? translateDoctorText('Navigation principale de l’espace médecin', locale) : 'التنقل الرئيسي'}>
        <div className="flex items-center justify-between gap-3">
          <Link href="/" className="focus-ring flex items-center gap-3 rounded-xl" aria-label={doctorNavigation ? translateDoctorText('Accueil Doctor DZ', locale) : 'Doctor DZ الرئيسية'}>
            <span className="h-11 w-11 rounded-[14px] border border-sky-100 dz-logo-mark"><img src="/logo-mark.png" alt="" /></span>
            <span>
              <span className="block font-black leading-5 text-brand-deep">Doctor DZ</span>
              <span className="block text-[11px] text-slate-500">{doctorNavigation ? translateDoctorText('Données médicales, avec votre accord', locale) : 'ملفات صحية بإذن واضح'}</span>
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
            {doctorNavigation ? translateDoctorText(mobileOpen ? 'Fermer' : 'Menu', locale) : (mobileOpen ? 'إغلاق' : 'القائمة')}
          </button>
          {doctorNavigation && <DoctorLanguageSelector />}
        </div>
        <div id="phase2-navigation-links" className={`${mobileOpen ? 'grid' : 'hidden'} mt-3 gap-1.5 border-t border-sky-50 pt-3 text-sm font-bold md:mt-0 md:flex md:justify-end md:border-0 md:pt-0`}>
          <Link href="/" onClick={() => setMobileOpen(false)}
            className="focus-ring rounded-xl px-3 py-2 text-slate-600 transition hover:bg-sky-50 md:hidden">
            الرئيسية
          </Link>
          {navigationLinks.map((link) => (
            <Link key={link.href} href={link.href} aria-current={active === link.role ? 'page' : undefined} onClick={() => setMobileOpen(false)}
              className={`focus-ring rounded-xl px-3 py-2 transition ${active === link.role ? 'bg-brand-light text-brand-deep' : 'text-slate-600 hover:bg-sky-50'}`}>
              {doctorNavigation ? translateDoctorText(link.label, locale) : link.label}
            </Link>
          ))}
          {currentUser && (
            <Link href="/account" onClick={() => setMobileOpen(false)} className="focus-ring rounded-xl px-3 py-2 text-slate-600 transition hover:bg-sky-50">
              {doctorNavigation ? translateDoctorText('حسابي', locale) : 'حسابي'}
            </Link>
          )}
          {currentUser && (
            <button type="button" onClick={() => void handleSignOut()} disabled={signingOut}
              className="focus-ring rounded-xl px-3 py-2 text-right text-rose-700 transition hover:bg-rose-50 disabled:opacity-60">
              {doctorNavigation
                ? translateDoctorText(signingOut ? 'جارٍ تسجيل الخروج…' : 'تسجيل الخروج', locale)
                : signingOut ? 'جارٍ تسجيل الخروج…' : 'تسجيل الخروج'}
            </button>
          )}
          {signOutError && <p role="alert" className="px-3 py-2 text-sm font-semibold text-rose-700">{signOutError}</p>}
        </div>
      </nav>
    </header>
  );
}

export function PageFrame({ active, navActive, compactRestrictedDoctor = false, children }: { active: 'patient' | 'lab' | 'doctor' | 'pharmacy' | 'doctor_staff' | 'radiology' | 'radiology_staff'; navActive?: 'patient' | 'patient-order' | 'lab' | 'doctor' | 'pharmacy' | 'doctor_staff' | 'doctor-staff-manager' | 'radiology' | 'radiology_staff'; compactRestrictedDoctor?: boolean; children: React.ReactNode }) {
  const portal = {
    patient: { image: '/role-art/patient.webp', title: 'مساحة المريض', note: 'ملفك الصحي، بإذنك' },
    lab: { image: '/role-art/lab.webp', title: 'مساحة المختبر', note: 'نتائج دقيقة، بوصول موثّق' },
    doctor: { image: '/role-art/doctor.webp', title: 'مساحة الطبيب', note: 'رعاية متصلة بموافقة المريض' },
    pharmacy: { image: '/role-art/pharmacy.webp', title: 'مساحة الصيدلية', note: 'ملف مهني موثّق' },
    doctor_staff: { image: '/role-art/doctor.webp', title: 'تنسيق العيادة', note: 'صلاحيات محدودة للمواعيد فقط' },
    radiology: { image: '/role-art/lab.webp', title: 'مركز الأشعة', note: 'طلبات الأشعة بموافقة المريض' },
    radiology_staff: { image: '/role-art/lab.webp', title: 'موظف الأشعة', note: 'تنفيذ طلبات الأشعة ضمن صلاحية محدودة' },
  }[active];
  const page = (
    <DoctorLocalized>
    <main className={`min-h-screen pb-14 ${active === 'doctor' ? 'doctor-page-frame' : ''}`}>
      <Phase2Header active={navActive ?? active} />
      <div className="section-shell pt-8 md:pt-12">
        {active !== 'patient' && (
          <aside className={`role-visual-stage mb-7 ${active === 'doctor' && compactRestrictedDoctor ? 'role-visual-stage--restricted' : ''}`} aria-label={portal.title}>
            <div aria-hidden="true" className="role-visual-orbit" />
            <div className="role-visual-copy">
              <span className="role-visual-label">Doctor DZ · {portal.title}</span>
              <p>{portal.note}</p>
            </div>
            <div className="role-visual-object" aria-hidden="true">
              <span className="role-visual-shadow" />
              <Image src={portal.image} alt="" width={220} height={170} className="role-visual-art" />
              <span className="role-visual-seal dz-logo-mark"><img src="/logo-mark.png" alt="" /></span>
            </div>
          </aside>
        )}
        {children}
      </div>
    </main>
    </DoctorLocalized>
  );
  return active === 'doctor' ? <DoctorLocaleProvider>{page}</DoctorLocaleProvider> : page;
}
export function SignInPrompt({ message }: { message: string }) {
  return (
    <section className="role-sign-in mx-auto max-w-xl rounded-[24px] border border-sky-100 bg-white p-7 text-center shadow-sm" role="region" aria-labelledby="role-sign-in-title">
      <span className="role-sign-in-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3 20 6v5c0 5-3.3 8.5-8 10-4.7-1.5-8-5-8-10V6z" />
          <path d="m9 12 2 2 4-4" />
        </svg>
      </span>
      <h2 id="role-sign-in-title" className="mt-4 text-2xl font-black text-brand-deep">يلزم تسجيل الدخول</h2>
      <p className="mt-2 leading-7 text-slate-600">{message}</p>
      <Link href="/auth" className="focus-ring role-sign-in-action mt-5 inline-flex rounded-full bg-brand-dark px-5 py-3 font-bold text-white hover:bg-brand-deep">الانتقال إلى تسجيل الدخول</Link>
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
