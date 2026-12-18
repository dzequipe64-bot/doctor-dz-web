'use client';

import { useFacilityLocale } from '@/lib/facility-i18n';
import Link from 'next/link';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { facilityRequest, formatDate, verificationStatusLabels, type FacilitySnapshot, type HospitalStructure, type StaffList } from '@/lib/facility';
import { facilityMediaUrl } from '@/lib/professional-media';
import { Notice, SignInPrompt } from '../phase2-ui';
import { CopyCode } from './copy-code';
import { FacilityHome } from './facility-home';
import { HospitalIcon, type HospitalIconName } from './hospital-shell';

const tones = {
  teal: 'bg-teal-100 text-teal-800', cyan: 'bg-cyan-100 text-cyan-800',
  emerald: 'bg-emerald-100 text-emerald-800', amber: 'bg-amber-100 text-amber-800', rose: 'bg-rose-100 text-rose-800',
};

const actions: { href: string; icon: HospitalIconName; label: string; tone: keyof typeof tones }[] = [
  { href: '/hospital/team', icon: 'team', label: 'دعوة موظف', tone: 'teal' },
  { href: '/hospital/services', icon: 'services', label: 'إدارة الخدمات', tone: 'cyan' },
  { href: '/hospital/visibility', icon: 'visibility', label: 'الظهور في الدليل', tone: 'emerald' },
  { href: '/hospital/notices', icon: 'notices', label: 'إرسال إشعار', tone: 'amber' },
  { href: '/hospital/profile', icon: 'profile', label: 'الإعدادات', tone: 'rose' },
];

// Working hospital modules, each opens its own page.
const modules: { href: string; icon: HospitalIconName; title: string; text: string }[] = [
  { href: '/hospital/wards', icon: 'departments', title: 'المصالح والأجنحة', text: 'الأجنحة والغرف وإضافة الأسرّة.' },
  { href: '/hospital/beds', icon: 'bed', title: 'الأسرّة والغرف', text: 'خريطة الأسرّة الشاغرة والمشغولة وتغيير حالتها.' },
  { href: '/hospital/admissions', icon: 'patients', title: 'المرضى والاستشفاء', text: 'دخول المريض ونقله وخروجه مع ملخص الخروج.' },
  { href: '/hospital/emergency', icon: 'emergency', title: 'الاستعجالات', text: 'تسجيل الحالات وفرزها وتحويلها إلى استشفاء.' },
  { href: '/hospital/theatres', icon: 'theatre', title: 'قاعات العمليات', text: 'جدولة العمليات دون تعارض في القاعة.' },
  { href: '/hospital/shifts', icon: 'calendar', title: 'المواعيد والمناوبات', text: 'جدول مناوبات الطاقم الأسبوعي.' },
  { href: '/hospital/stock', icon: 'stock', title: 'المخزون والصيدلية', text: 'الأدوية والمستلزمات مع تنبيه النقص والانتهاء.' },
  { href: '/hospital/invoices', icon: 'invoice', title: 'الفواتير', text: 'إصدار الفواتير وتسجيل الدفعات.' },
  { href: '/hospital/reports', icon: 'chart', title: 'التقارير والإحصائيات', text: 'الإشغال والاستشفاء والاستعجالات والعمليات.' },
];

function Stat({ icon, tone, label, value, href }: { icon: HospitalIconName; tone: keyof typeof tones; label: string; value: number | string | null; href?: string }) {
  const body = (
    <>
      <span className={`inline-flex shrink-0 rounded-2xl p-3.5 ${tones[tone]}`}><HospitalIcon name={icon} className="h-7 w-7" /></span>
      <span>
        <span className="block text-2xl font-black text-[#053b37]">{value ?? '—'}</span>
        <span className="block text-sm text-slate-500">{label}</span>
      </span>
    </>
  );
  const style = 'flex items-center gap-4 rounded-[20px] border border-teal-100 bg-white p-4 shadow-sm';
  return href
    ? <Link href={href} className={`focus-ring ${style} transition hover:-translate-y-0.5 hover:shadow-md`}>{body}</Link>
    : <div className={style}>{body}</div>;
}

function Panel({ title, icon, children, className = '' }: { title: string; icon: HospitalIconName; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-[24px] border border-teal-100 bg-white p-5 shadow-sm ${className}`}>
      <h2 className="flex items-center gap-2 text-lg font-black text-[#053b37]"><span className="text-[#0f766e]"><HospitalIcon name={icon} /></span>{title}</h2>
      {children}
    </section>
  );
}

function Flag({ on, label }: { on: boolean | undefined; label: string }) {
  const { t } = useFacilityLocale();
  return (
    <li className="flex items-center justify-between rounded-2xl bg-teal-50 px-4 py-3 text-sm font-bold text-slate-700">
      {label}
      <span className={`rounded-full px-3 py-1 text-xs ${on ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>{t(on ? 'متوفر' : 'غير متوفر')}</span>
    </li>
  );
}

/** Hospital home. Every figure comes from the facility-registration function; nothing is made up. */
export function HospitalDashboard() {
  const { t } = useFacilityLocale();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [snapshot, setSnapshot] = useState<FacilitySnapshot | null>(null);
  const [staff, setStaff] = useState<StaffList | null>(null);
  const [beds, setBeds] = useState<HospitalStructure['summary'] | null>(null);

  const load = useCallback(async (current: User) => {
    setError('');
    try {
      const data = await facilityRequest<FacilitySnapshot & { ok: boolean }>(current, { action: 'get' });
      setSnapshot(data);
      if ((data.my_permissions ?? []).includes('staff.manage') && data.facility?.verification_status === 'APPROVED') {
        await facilityRequest<{ staff: StaffList }>(current, { action: 'staff-list' })
          .then((result) => setStaff(result.staff)).catch(() => undefined);
      }
      if (data.facility?.verification_status === 'APPROVED') {
        await facilityRequest<{ structure: HospitalStructure }>(current, { action: 'hospital-structure' })
          .then((result) => setBeds(result.structure.summary)).catch(() => undefined);
      }
      if (data.notifications.some((item) => !item.read_at)) {
        void facilityRequest(current, { action: 'mark-notifications-read' }).catch(() => undefined);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('تعذر تحميل ملف المستشفى.'));
    }
  }, []);

  useEffect(() => {
    const app = getFirebaseApp();
    if (!app) {
      setError(t('إعداد تسجيل الدخول غير مكتمل.'));
      setLoading(false);
      return;
    }
    return onAuthStateChanged(getAuth(app), async (next) => {
      setUser(next);
      if (next) await load(next);
      setLoading(false);
    });
  }, [load]);

  const facility = snapshot?.facility ?? null;
  const approved = facility?.verification_status === 'APPROVED';

  // Until the administration approves the file the hospital sees its registration status.
  if (user && snapshot && !approved) return <FacilityHome kind="hospital" />;

  const members = staff?.members.filter((member) => member.status === 'active') ?? null;
  const operational = snapshot?.services.filter((item) => item.status === 'declared' || item.status === 'approved').length ?? 0;
  const logo = facility?.public_logo_path ? facilityMediaUrl(facility.public_logo_path) : null;

  return (
    <main className="space-y-4">
      {loading && <p className="py-10 text-center text-slate-500">{t('جارٍ التحميل…')}</p>}
      {!loading && !user && <SignInPrompt message={t('سجّل الدخول بحساب المستشفى لمتابعة الملف.')} />}
      {error && <Notice>{error}</Notice>}

      {user && snapshot && facility && (
        <>
          <header className="relative overflow-hidden rounded-[24px] bg-gradient-to-l from-[#0f766e] to-[#053b37] text-white">
            <img src="/healthcare-team.jpg" alt="" className="absolute inset-y-0 end-0 hidden h-full w-1/2 object-cover opacity-25 md:block" />
            <div className="relative flex items-center gap-5 p-7 md:w-2/3">
              {logo
                ? <img src={logo} alt="" className="h-20 w-20 rounded-2xl bg-white object-cover shadow" />
                : <span className="flex h-20 w-20 items-center justify-center rounded-2xl bg-white/15"><HospitalIcon name="building" className="h-10 w-10" /></span>}
              <div>
                <h1 className="text-3xl font-black">{facility.official_name || t('مستشفاي')}</h1>
                {facility.description && <p className="mt-1 line-clamp-2 text-teal-50">{facility.description}</p>}
                <p className="mt-3 inline-flex rounded-full bg-white/15 px-4 py-1.5 text-sm font-bold">{t(verificationStatusLabels.APPROVED)} ✓ · {t('حساب مجاني')}</p>
              </div>
            </div>
          </header>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Stat icon="team" tone="teal" label={t('الموظفون')} href="/hospital/team" value={members ? members.length : null} />
            <Stat icon="bed" tone="cyan" label={beds && beds.beds > 0 ? t('أسرّة شاغرة') : t('سعة الأسرّة')} href="/hospital/beds" value={beds && beds.beds > 0 ? `${beds.available} / ${beds.beds}` : (facility.bed_capacity ?? null)} />
            <Stat icon="departments" tone="emerald" label={t('عدد الغرف')} value={facility.room_count ?? null} />
            <Stat icon="services" tone="amber" label={t('خدمات متاحة')} href="/hospital/services" value={`${operational} / ${snapshot.services.length}`} />
          </div>

          <div className="grid gap-4 xl:grid-cols-5">
            <Panel title={t('قدرات المستشفى')} icon="building" className="xl:col-span-3">
              <ul className="mt-4 grid gap-3 sm:grid-cols-2">
                <Flag on={facility.has_emergency} label={t('الاستعجالات')} />
                <Flag on={facility.has_operating_theatre} label={t('قاعات العمليات')} />
                <li className="flex items-center justify-between rounded-2xl bg-teal-50 px-4 py-3 text-sm font-bold text-slate-700">
                  {t('عدد البنايات')}<span className="text-[#0f766e]">{facility.building_count ?? '—'}</span>
                </li>
                <li className="flex items-center justify-between rounded-2xl bg-teal-50 px-4 py-3 text-sm font-bold text-slate-700">
                  {t('ساعات العمل')}<span className="max-w-[60%] truncate text-slate-500">{facility.working_hours || '—'}</span>
                </li>
              </ul>
              <p className="mt-3 text-xs text-slate-500">{t('تُعدَّل هذه البيانات من صفحة الإعدادات.')}</p>
            </Panel>
            <Panel title={t('إجراءات سريعة')} icon="dashboard" className="xl:col-span-2">
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {actions.map((action) => (
                  <Link key={action.href} href={action.href} className={`focus-ring flex min-h-24 flex-col items-center justify-center gap-2 rounded-2xl p-3 text-center text-sm font-bold transition hover:-translate-y-0.5 hover:shadow-md ${tones[action.tone]}`}>
                    <HospitalIcon name={action.icon} className="h-7 w-7" />{t(action.label)}
                  </Link>
                ))}
              </div>
            </Panel>
          </div>

          <Panel title={t('وحدات المستشفى')} icon="theatre">
            <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {modules.map((item) => (
                <li key={item.href}>
                  <Link href={item.href} className="focus-ring block h-full rounded-2xl border border-teal-100 bg-teal-50/50 p-4 transition hover:-translate-y-0.5 hover:shadow-md">
                    <p className="flex items-center gap-2 font-black text-[#053b37]"><span className="text-[#0f766e]"><HospitalIcon name={item.icon} /></span>{t(item.title)}</p>
                    <p className="mt-2 text-sm leading-7 text-slate-600">{t(item.text)}</p>
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>

          <Panel title={t('الإشعارات')} icon="notices">
            {snapshot.notifications.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">{t('لا توجد إشعارات بعد.')}</p>
            ) : (
              <ul className="mt-3 max-h-56 divide-y divide-slate-100 overflow-y-auto">
                {snapshot.notifications.slice(0, 8).map((item) => (
                  <li key={item.id} className="flex gap-3 py-2.5 text-sm">
                    <span className={`mt-2 h-2.5 w-2.5 shrink-0 rounded-full ${item.read_at ? 'bg-slate-300' : 'bg-rose-500'}`} />
                    <span>
                      <span className="block font-black text-slate-800">{item.title}</span>
                      <span className="block leading-6 text-slate-600">{item.message}</span>
                      <span className="text-xs text-slate-400">{formatDate(item.created_at)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          {snapshot.account_code && <CopyCode code={snapshot.account_code} label={t('كود حسابك للتنسيق مع بقية الفئات')} copyLabel={t('نسخ')} copiedLabel={t('تم النسخ')} />}
        </>
      )}
    </main>
  );
}
