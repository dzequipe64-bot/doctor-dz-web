'use client';

import { FacilityLocaleToggle, useFacilityLocale } from '@/lib/facility-i18n';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { getAuth, onAuthStateChanged } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { facilityRequest, type FacilitySnapshot } from '@/lib/facility';
import { facilityMediaUrl } from '@/lib/professional-media';

const icons = {
  dashboard: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10',
  profile: 'M12 15a3 3 0 100-6 3 3 0 000 6zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1',
  services: 'M9 4h6v5h5v6h-5v5H9v-5H4V9h5z',
  team: 'M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM3 20c0-3.5 2.7-6 6-6s6 2.5 6 6M16 5a3 3 0 010 6M18 14c2 .8 3 3 3 6',
  visibility: 'M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6z',
  notices: 'M6 16V11a6 6 0 1112 0v5l2 2H4zM10 21h4',
  subscription: 'M3 6h18v12H3zM3 10h18M7 15h4',
  departments: 'M4 4h16v6H4zM4 14h7v6H4zM15 14h5v6h-5z',
  patients: 'M12 12a4 4 0 100-8 4 4 0 000 8zM5 21c0-4 3-6.5 7-6.5s7 2.5 7 6.5',
  doctor: 'M12 10a4 4 0 100-8 4 4 0 000 8zM5 21c0-4 3-7 7-7s7 3 7 7M12 16v4M10 18h4',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5',
  records: 'M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5',
  invoice: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  stock: 'M12 3l8 4v10l-8 4-8-4V7zM4 7l8 4 8-4M12 11v10',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
};
export type ClinicIconName = keyof typeof icons;

export function ClinicIcon({ name, className = 'h-5 w-5' }: { name: ClinicIconName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d={icons[name]} />
    </svg>
  );
}

// Entries without an href are designed but not built yet: listed, never clickable.
const links: { href?: string; icon: ClinicIconName; label: string }[] = [
  { href: '/clinic', icon: 'dashboard', label: 'لوحة التحكم' },
  { href: '/clinic/appointments', icon: 'calendar', label: 'المواعيد' },
  { href: '/clinic/patients', icon: 'patients', label: 'المرضى' },
  { href: '/clinic/doctors', icon: 'doctor', label: 'الأطباء' },
  { href: '/clinic/departments', icon: 'departments', label: 'الأقسام الطبية' },
  { href: '/clinic/consultations', icon: 'records', label: 'الاستشارات والوصفات' },
  { href: '/clinic/invoices', icon: 'invoice', label: 'الفواتير والمدفوعات' },
  { href: '/clinic/inventory', icon: 'stock', label: 'المعدات والمخزون' },
  { href: '/clinic/reports', icon: 'chart', label: 'التقارير والإحصائيات' },
  { href: '/clinic/team', icon: 'team', label: 'الموارد البشرية' },
  { href: '/clinic/services', icon: 'services', label: 'الخدمات' },
  { href: '/clinic/visibility', icon: 'visibility', label: 'الظهور في الدليل العام' },
  { href: '/clinic/notices', icon: 'notices', label: 'إرسال إشعار' },
  { href: '/clinic/subscription', icon: 'subscription', label: 'الاشتراك' },
  { href: '/clinic/profile', icon: 'profile', label: 'الإعدادات' },
];

export type ClinicIdentity = { name: string; logo: string | null; verified: boolean; userName: string; unread: number };

export function ClinicShell({ children }: { children: ReactNode }) {
  const pathname = (usePathname() ?? '').replace(/\/$/, '');
  const [identity, setIdentity] = useState<ClinicIdentity | null>(null);

  useEffect(() => {
    const app = getFirebaseApp();
    if (!app) return;
    return onAuthStateChanged(getAuth(app), async (user) => {
      if (!user) { setIdentity(null); return; }
      // The header is decoration: each page reports its own loading errors.
      await facilityRequest<FacilitySnapshot & { ok: boolean }>(user, { action: 'get' })
        .then((data) => setIdentity({
          name: data.facility?.official_name ?? '',
          logo: data.facility?.public_logo_path ? facilityMediaUrl(data.facility.public_logo_path) : null,
          verified: data.facility?.verification_status === 'APPROVED',
          userName: user.displayName || user.email || '',
          unread: data.notifications.filter((item) => !item.read_at).length,
        }))
        .catch(() => undefined);
    });
  }, []);

  // Registration keeps its own full-width stepper.
  if (pathname === '/clinic/register') return <>{children}</>;
  return <ClinicFrame identity={identity} pathname={pathname}>{children}</ClinicFrame>;
}

export function ClinicFrame({ identity, pathname, children }: { identity: ClinicIdentity | null; pathname: string; children: ReactNode }) {
  const { t, dir } = useFacilityLocale();
  return (
    <div dir={dir} className="min-h-screen bg-[#f4f8fd] lg:flex">
      <aside className="print:hidden bg-gradient-to-b from-brand-dark to-brand-deep text-white lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-64 lg:shrink-0 lg:flex-col lg:overflow-y-auto">
        <Link href="/" className="block px-6 pb-3 pt-5 text-xl font-black">Doctor DZ<span className="block text-xs font-medium text-sky-200">{t('الصحة في الجزائر')}</span></Link>
        <div className="mx-4 mb-4 hidden rounded-3xl bg-white/10 p-4 text-center lg:block">
          <span className="mx-auto flex h-20 w-20 items-center justify-center overflow-hidden rounded-2xl bg-white text-brand-dark">
            {identity?.logo
              ? <img src={identity.logo} alt="" className="h-full w-full object-cover" />
              : <ClinicIcon name="services" className="h-10 w-10" />}
          </span>
          <p className="mt-3 font-black">{identity?.name || t('عيادتي')}</p>
          {identity?.verified && <p className="mt-2 inline-block rounded-full bg-emerald-500 px-3 py-1 text-xs font-bold">{t('حساب موثّق')} ✓</p>}
        </div>
        <nav aria-label={t('أقسام العيادة')} className="flex gap-1 overflow-x-auto px-3 pb-4 lg:flex-col lg:overflow-visible">
          {links.map((item) => {
            if (!item.href) {
              return (
                <p key={item.label} className="hidden min-h-11 shrink-0 items-center gap-3 px-4 text-sm text-sky-100/45 lg:flex">
                  <ClinicIcon name={item.icon} />{t(item.label)}
                  <span className="ms-auto rounded-full bg-white/10 px-2 py-0.5 text-[10px]">{t('قريباً')}</span>
                </p>
              );
            }
            const active = pathname === item.href;
            return (
              <Link key={item.href} href={item.href} aria-current={active ? 'page' : undefined}
                className={`focus-ring flex min-h-11 shrink-0 items-center gap-3 rounded-2xl px-4 text-sm font-bold transition ${active ? 'bg-[#1677ff] text-white shadow-lg' : 'text-sky-100 hover:bg-white/10'}`}>
                <ClinicIcon name={item.icon} />{t(item.label)}
              </Link>
            );
          })}
        </nav>
      </aside>
      <div className="min-w-0 flex-1">
        <div className="print:hidden flex flex-wrap items-center justify-end gap-4 border-b border-slate-100 bg-white px-4 py-3 sm:px-6">
          <Link href="/clinic" aria-label={t('الإشعارات')} className="focus-ring relative me-auto rounded-full p-2 text-brand-dark">
            <ClinicIcon name="notices" className="h-6 w-6" />
            {Boolean(identity?.unread) && <span className="absolute -end-0.5 -top-0.5 min-w-5 rounded-full bg-rose-600 px-1 text-center text-xs font-bold text-white">{identity?.unread}</span>}
          </Link>
          <FacilityLocaleToggle />
          {identity?.userName && (
            <span className="flex items-center gap-2 text-sm font-bold text-brand-deep">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-light"><ClinicIcon name="patients" /></span>
              {identity.userName}
            </span>
          )}
        </div>
        <div className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6">{children}</div>
      </div>
    </div>
  );
}
