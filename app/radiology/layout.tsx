'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { signOutCurrentUser } from '@/lib/firebase';
import { useVerifiedProfile } from '@/app/phase2-ui';
import {
  RadiologyWorkspaceContext,
  tx,
  useRadiologyWorkspace,
  type RadiologyLocale,
  type RadiologyWorkspace,
} from './workspace';

function LanguageToggle({
  locale,
  onChange,
}: {
  locale: RadiologyLocale;
  onChange: (locale: RadiologyLocale) => void;
}) {
  return (
    <div
      role="group"
      aria-label={tx(locale, 'Langue de l’interface', 'لغة الواجهة')}
      className="inline-flex items-center rounded-xl border border-slate-200 bg-white p-1"
    >
      <button
        type="button"
        aria-pressed={locale === 'fr'}
        onClick={() => onChange('fr')}
        className={`focus-ring min-h-9 rounded-lg px-3 text-xs font-extrabold transition ${
          locale === 'fr' ? 'bg-brand-deep text-white' : 'text-slate-600 hover:bg-slate-50'
        }`}
      >
        FR
      </button>
      <button
        type="button"
        aria-pressed={locale === 'ar'}
        onClick={() => onChange('ar')}
        className={`focus-ring min-h-9 rounded-lg px-3 text-xs font-extrabold transition ${
          locale === 'ar' ? 'bg-brand-deep text-white' : 'text-slate-600 hover:bg-slate-50'
        }`}
      >
        العربية
      </button>
    </div>
  );
}

function AccessState({ children }: { children: ReactNode }) {
  const workspace = useRadiologyWorkspace();
  const { locale } = workspace;
  if (workspace.loading) {
    return (
      <section
        role="status"
        aria-live="polite"
        className="rounded-2xl border border-sky-100 bg-white p-6 text-sm font-semibold text-slate-700 shadow-sm"
      >
        {tx(locale, 'Vérification de l’accès du centre…', 'جارٍ التحقق من اعتماد مركز الأشعة…')}
      </section>
    );
  }
  if (!workspace.user) {
    return (
      <section className="max-w-2xl rounded-2xl border border-sky-100 bg-white p-7 shadow-sm">
        <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-sky-800">
          {tx(locale, 'Accès sécurisé', 'دخول آمن')}
        </p>
        <h1 className="mt-3 text-2xl font-black text-brand-deep">
          {tx(locale, 'Connexion requise', 'يلزم تسجيل الدخول')}
        </h1>
        <p className="mt-2 leading-7 text-slate-600">
          {tx(
            locale,
            'Connectez-vous avec un compte de centre de radiologie vérifié pour accéder à cet espace.',
            'سجّل الدخول بحساب مركز أشعة موثّق للوصول إلى هذه المساحة.',
          )}
        </p>
        <Link
          href="/auth?mode=login"
          className="focus-ring mt-5 inline-flex min-h-11 items-center rounded-xl bg-brand-dark px-5 font-bold text-white hover:bg-brand-deep"
        >
          {tx(locale, 'Se connecter', 'تسجيل الدخول')}
        </Link>
      </section>
    );
  }
  if (!workspace.profile) {
    const pending = workspace.error.includes('قيد المراجعة');
    return (
      <section
        role="alert"
        className="max-w-2xl rounded-2xl border border-amber-200 bg-white p-7 shadow-sm"
      >
        <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-amber-800">
          {tx(locale, 'Vérification du compte', 'التحقق من الحساب')}
        </p>
        <h1 className="mt-3 text-2xl font-black text-brand-deep">
          {pending
            ? tx(locale, 'Compte en attente de vérification', 'الحساب قيد المراجعة')
            : tx(locale, 'Espace non disponible', 'المساحة غير متاحة')}
        </h1>
        <p className="mt-2 leading-7 text-slate-600">
          {pending
            ? tx(
                locale,
                'L’accès au portail sera ouvert après la vérification du centre.',
                'ستتوفر الخدمة بعد التحقق من المركز.',
              )
            : workspace.profileMissing
              ? tx(
                  locale,
                  'Aucun profil Doctor DZ vérifié n’est lié à cette session.',
                  'لا يوجد ملف Doctor DZ موثّق مرتبط بهذه الجلسة.',
                )
              : workspace.error || tx(locale, 'Impossible de vérifier le compte.', 'تعذر التحقق من الحساب.')}
        </p>
        <button
          type="button"
          onClick={workspace.retry}
          className="focus-ring mt-5 inline-flex min-h-11 items-center rounded-xl border border-sky-200 bg-sky-50 px-5 font-bold text-brand-deep hover:bg-sky-100"
        >
          {tx(locale, 'Réessayer la vérification', 'إعادة التحقق')}
        </button>
      </section>
    );
  }
  return children;
}

const activeLinks = [
  { href: '/radiology', fr: 'Tableau de bord', ar: 'لوحة التحكم', icon: 'grid' },
  { href: '/radiology/orders', fr: 'Demandes d’examen', ar: 'طلبات الفحوصات', icon: 'list' },
  { href: '/radiology/exams', fr: 'Examens', ar: 'الفحوصات', icon: 'list' },
  { href: '/radiology/patients', fr: 'Patients', ar: 'المرضى', icon: 'patients' },
  { href: '/radiology/appointments', fr: 'Rendez-vous', ar: 'المواعيد', icon: 'calendar' },
  { href: '/radiology/equipment', fr: 'Équipements', ar: 'الأجهزة والغرف', icon: 'equipment' },
  { href: '/radiology/supplies', fr: 'Fournitures', ar: 'المستلزمات', icon: 'supplies' },
  { href: '/radiology/reports', fr: 'Comptes rendus', ar: 'التقارير', icon: 'reports' },
  { href: '/radiology/team', fr: 'Équipe', ar: 'فريق المركز', icon: 'patients' },
  { href: '/radiology/profile', fr: 'Profil du centre', ar: 'ملف المركز', icon: 'equipment' },
  { href: '/profile', fr: 'Profil public', ar: 'ملفي التعريفي', icon: 'patients' },
  { href: '/radiology/pacs-status', fr: 'État PACS', ar: 'حالة PACS', icon: 'reports' },
  { href: '/radiology/finance', fr: 'Finances', ar: 'المالية', icon: 'finance' },
  { href: '/account', fr: 'Mon compte', ar: 'حسابي', icon: 'patients' },
] as const;

function SidebarIcon({ kind }: { kind: 'grid' | 'list' | 'patients' | 'calendar' | 'equipment' | 'supplies' | 'reports' | 'finance' }) {
  return kind === 'grid' ? (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
    </svg>
  ) : kind === 'list' ? (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M8 6h12M8 12h12M8 18h12" strokeLinecap="round" />
      <circle cx="4" cy="6" r="1" />
      <circle cx="4" cy="12" r="1" />
      <circle cx="4" cy="18" r="1" />
    </svg>
  ) : kind === 'patients' ? (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <circle cx="9" cy="8" r="3" />
      <path d="M3.5 18.5c.7-3.2 2.5-4.8 5.5-4.8s4.8 1.6 5.5 4.8" strokeLinecap="round" />
      <circle cx="18" cy="9" r="2" />
      <path d="M16.5 14.5c2.2.2 3.6 1.5 4.2 3.5" strokeLinecap="round" />
    </svg>
  ) : kind === 'equipment' ? (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <path d="M7 9h10M7 13h4M15 13h2M7 16h3" strokeLinecap="round" />
    </svg>
  ) : kind === 'supplies' ? (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5z" strokeLinejoin="round" />
      <path d="M4 7.5 12 12l8-4.5M12 12v9" strokeLinejoin="round" />
      <path d="M8 5.2l8 4.5" />
    </svg>
  ) : kind === 'reports' ? (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M6.5 3.5h8l3 3v14h-11z" strokeLinejoin="round" />
      <path d="M14.5 3.5v4h4M9 12h6M9 15h6M9 18h4" strokeLinecap="round" />
    </svg>
  ) : kind === 'finance' ? (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <path d="M7 9h10M8 13h3M15 13h2M8 16h2M14 16h3" strokeLinecap="round" />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <rect x="3.5" y="5.5" width="17" height="15" rx="2" />
      <path d="M7.5 3v5M16.5 3v5M3.5 10h17" strokeLinecap="round" />
      <path d="M8 14h2M14 14h2M8 17h2" strokeLinecap="round" />
    </svg>
  );
}

function RadiologyNavigation({
  locale,
  pathname,
  onNavigate,
}: {
  locale: RadiologyLocale;
  pathname: string;
  onNavigate: () => void;
}) {
  return (
    <nav aria-label={tx(locale, 'Navigation du centre', 'تنقل المركز')} className="mt-8">
      <p className="mb-2 px-3 text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">
        {tx(locale, 'Espace de travail', 'مساحة العمل')}
      </p>
      <ul className="grid gap-1">
        {activeLinks.map((item) => {
          const current = item.href === '/radiology'
            ? pathname === '/radiology'
            : pathname.startsWith(item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                onClick={onNavigate}
                aria-current={current ? 'page' : undefined}
                className={`focus-ring flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-bold transition ${
                  current
                    ? 'bg-white/15 text-white shadow-[inset_3px_0_0_#67d6c3]'
                    : 'text-slate-300 hover:bg-white/8 hover:text-white'
                }`}
              >
                <SidebarIcon kind={item.icon} />
                <span>{tx(locale, item.fr, item.ar)}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export default function RadiologyLayout({ children }: { children: ReactNode }) {
  const auth = useVerifiedProfile('radiology');
  const pathname = usePathname();
  const router = useRouter();
  const [locale, setLocale] = useState<RadiologyLocale>('fr');
  const [mounted, setMounted] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState('');
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const wasMobileOpen = useRef(false);

  useEffect(() => {
    const saved = window.localStorage.getItem('radiology-portal-locale');
    if (saved === 'fr' || saved === 'ar') setLocale(saved);
    setMounted(true);
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr';
    window.localStorage.setItem('radiology-portal-locale', locale);
  }, [locale]);

  useEffect(() => {
    if (mobileOpen) {
      closeButtonRef.current?.focus();
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
      if (wasMobileOpen.current) menuButtonRef.current?.focus();
    }
    wasMobileOpen.current = mobileOpen;
    return () => {
      document.body.style.overflow = '';
    };
  }, [mobileOpen]);

  const closeMenu = useCallback(() => setMobileOpen(false), []);
  function handleDialogKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu();
      return;
    }
    if (event.key !== 'Tab' || !mobileOpen) return;
    const focusable = sidebarRef.current?.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled])',
    );
    if (!focusable?.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  async function handleSignOut() {
    if (signingOut || !window.confirm(tx(locale, 'Voulez-vous vous déconnecter ?', 'هل تريد تسجيل الخروج؟'))) return;
    setSigningOut(true);
    setSignOutError('');
    try {
      await signOutCurrentUser();
      router.replace('/auth?mode=login');
    } catch {
      setSignOutError(tx(locale, 'Impossible de se déconnecter. Réessayez.', 'تعذر تسجيل الخروج. أعد المحاولة.'));
      setSigningOut(false);
    }
  }

  const workspace: RadiologyWorkspace = { ...auth, locale, setLocale };
  const routePathname = mounted ? pathname : '/radiology';
  const isOrdersPage = routePathname.startsWith('/radiology/orders');
  const isExamsPage = routePathname.startsWith('/radiology/exams');
  const isPatientsPage = routePathname.startsWith('/radiology/patients');
  const isAppointmentsPage = routePathname.startsWith('/radiology/appointments');
  const isEquipmentPage = routePathname.startsWith('/radiology/equipment');
  const isSuppliesPage = routePathname.startsWith('/radiology/supplies');
  const isReportsPage = routePathname.startsWith('/radiology/reports');
  const isTeamPage = routePathname.startsWith('/radiology/team');
  const isProfilePage = routePathname.startsWith('/radiology/profile');
  const isPacsPage = routePathname.startsWith('/radiology/pacs-status');
  const isFinancePage = routePathname.startsWith('/radiology/finance');

  return (
    <RadiologyWorkspaceContext.Provider value={workspace}>
      <div dir={locale === 'ar' ? 'rtl' : 'ltr'} lang={locale} className="min-h-screen bg-[#f3f7fb] text-slate-800">
        {mobileOpen && (
          <button
            type="button"
            aria-label={tx(locale, 'Fermer le menu', 'إغلاق القائمة')}
            onClick={closeMenu}
            className="fixed inset-0 z-40 bg-slate-950/45 backdrop-blur-[2px] lg:hidden"
          />
        )}
        <div className="min-h-screen lg:flex">
          <aside
            ref={sidebarRef}
            id="radiology-sidebar"
            aria-label={tx(locale, 'Menu du centre de radiologie', 'قائمة مركز الأشعة')}
            aria-modal={mobileOpen ? true : undefined}
            role={mobileOpen ? 'dialog' : undefined}
            onKeyDown={handleDialogKeyDown}
            className={`fixed inset-y-0 z-50 w-[min(84vw,300px)] overflow-y-auto bg-[#082d4b] px-4 py-5 text-white shadow-2xl transition-transform duration-200 lg:order-1 lg:sticky lg:top-0 lg:h-screen lg:w-[272px] lg:shrink-0 lg:translate-x-0 lg:shadow-none ${
              mobileOpen ? 'visible translate-x-0' : `invisible ${locale === 'ar' ? 'translate-x-full' : '-translate-x-full'} lg:visible`
            }`}
            style={locale === 'ar' ? { right: 0 } : { left: 0 }}
          >
            <div className="flex items-center justify-between gap-2">
              <Link
                href="/radiology"
                onClick={closeMenu}
                className="focus-ring inline-flex min-h-12 items-center gap-3 rounded-xl"
                aria-label={tx(locale, 'Tableau de bord Doctor DZ Radiologie', 'لوحة تحكم Doctor DZ للأشعة')}
              >
                <span className="h-12 w-12 shrink-0 rounded-[14px] dz-logo-mark"><img src="/logo-mark.png" alt="" /></span>
                <span>
                  <span className="block text-sm font-black tracking-wide">Doctor DZ</span>
                  <span className="block text-[11px] font-semibold text-sky-100/70">Radiologie</span>
                </span>
              </Link>
              <button
                ref={closeButtonRef}
                type="button"
                onClick={closeMenu}
                aria-label={tx(locale, 'Fermer le menu', 'إغلاق القائمة')}
                className="focus-ring grid h-10 w-10 place-items-center rounded-xl text-slate-200 hover:bg-white/10 lg:hidden"
              >
                <span aria-hidden="true" className="text-2xl leading-none">×</span>
              </button>
            </div>

            <div className="mt-8 rounded-2xl border border-white/10 bg-white/[0.06] p-3.5">
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-sky-100/60">
                {auth.profile
                  ? tx(locale, 'Centre connecté', 'المركز المتصل')
                  : tx(locale, 'Accès non connecté', 'دخول غير متصل')}
              </p>
              <p className="mt-2 truncate text-sm font-extrabold text-white">
                {auth.profile?.full_name ?? tx(locale, 'Espace professionnel', 'المساحة المهنية')}
              </p>
              <p className="mt-1 text-[11px] font-medium text-sky-100/70">
                {auth.profile?.professional_code ?? tx(locale, 'Connexion requise', 'يلزم تسجيل الدخول')}
              </p>
            </div>

            <RadiologyNavigation locale={locale} pathname={routePathname} onNavigate={closeMenu} />

            <div className="mt-10 rounded-2xl border border-[#68d2c2]/20 bg-[#68d2c2]/[0.08] p-3.5">
              <p className="text-xs font-bold text-[#a3ebe0]">
                {tx(locale, 'Données avec consentement', 'بيانات بموافقة المريض')}
              </p>
              <p className="mt-1.5 text-[11px] leading-5 text-slate-300">
                {tx(
                  locale,
                  'Les demandes visibles sont celles autorisées et attribuées à votre centre.',
                  'تظهر الطلبات المصرح بها والمسندة إلى مركزك فقط.',
                )}
              </p>
            </div>
          </aside>

          <div className="min-w-0 flex-1 lg:order-2">
            <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 px-4 py-3 backdrop-blur-sm sm:px-7 lg:px-10">
              <div className="mx-auto flex min-h-11 max-w-[1440px] items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <button
                    ref={menuButtonRef}
                    type="button"
                    aria-expanded={mobileOpen}
                    aria-controls="radiology-sidebar"
                    onClick={() => setMobileOpen(true)}
                    className="focus-ring grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-slate-200 text-brand-deep hover:bg-sky-50 lg:hidden"
                  >
                    <span className="sr-only">{tx(locale, 'Ouvrir la navigation', 'فتح قائمة التنقل')}</span>
                    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <path d="M4 6h16M4 12h16M4 18h16" strokeLinecap="round" />
                    </svg>
                  </button>
                  <div className="min-w-0">
                    <p className="truncate text-[11px] font-semibold text-slate-500">
                      {tx(locale, 'Espace centre de radiologie', 'مساحة مركز الأشعة')}
                    </p>
                    <p className="truncate text-sm font-extrabold text-brand-deep">
                      {isOrdersPage
                        ? tx(locale, 'Gestion des demandes', 'إدارة الطلبات')
                        : isExamsPage
                          ? tx(locale, 'Gestion des examens', 'إدارة الفحوصات')
                        : isPatientsPage
                          ? tx(locale, 'Liste des patients', 'قائمة المرضى')
                        : isAppointmentsPage
                          ? tx(locale, 'Agenda des rendez-vous', 'جدول المواعيد')
                        : isEquipmentPage
                          ? tx(locale, 'Équipements et salles', 'الأجهزة والغرف')
                        : isSuppliesPage
                          ? tx(locale, 'Fournitures et stock', 'المستلزمات والمخزون')
                        : isReportsPage
                          ? tx(locale, 'Archive des comptes rendus', 'أرشيف التقارير')
                        : isTeamPage
                          ? tx(locale, 'Équipe du centre', 'فريق المركز')
                        : isProfilePage
                          ? tx(locale, 'Profil du centre', 'ملف المركز')
                        : isPacsPage
                          ? tx(locale, 'État PACS', 'حالة PACS')
                        : isFinancePage
                          ? tx(locale, 'Finances', 'المالية')
                          : tx(locale, 'Vue d’ensemble', 'نظرة عامة')}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2 sm:gap-3">
                  <LanguageToggle locale={locale} onChange={setLocale} />
                  {auth.user && (
                    <button
                      type="button"
                      onClick={() => void handleSignOut()}
                      disabled={signingOut}
                      className="focus-ring hidden min-h-10 items-center rounded-xl px-3 text-xs font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-50 sm:inline-flex"
                    >
                      {signingOut
                        ? tx(locale, 'Déconnexion…', 'جارٍ الخروج…')
                        : tx(locale, 'Se déconnecter', 'تسجيل الخروج')}
                    </button>
                  )}
                </div>
              </div>
              {signOutError && <p role="alert" className="mx-auto mt-2 max-w-[1440px] text-xs font-semibold text-rose-700">{signOutError}</p>}
            </header>

            <main className="mx-auto w-full max-w-[1440px] px-4 py-6 sm:px-7 sm:py-8 lg:px-10 lg:py-9">
              <AccessState>{children}</AccessState>
              {auth.user && (
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  disabled={signingOut}
                  className="focus-ring mt-8 min-h-10 rounded-xl px-3 text-xs font-bold text-slate-500 hover:bg-white hover:text-brand-deep sm:hidden"
                >
                  {tx(locale, 'Se déconnecter', 'تسجيل الخروج')}
                </button>
              )}
            </main>
          </div>
        </div>
      </div>
    </RadiologyWorkspaceContext.Provider>
  );
}
