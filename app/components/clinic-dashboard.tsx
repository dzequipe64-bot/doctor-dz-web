'use client';

import { useFacilityLocale } from '@/lib/facility-i18n';
import Link from 'next/link';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import {
  appointmentStatusLabels, billingStateLabels, documentStatusLabels, facilityRequest, formatDate, verificationStatusLabels,
  type ClinicBilling, type ClinicStats, type ClinicStructure, type FacilitySnapshot, type StaffList,
} from '@/lib/facility';
import { facilityMediaUrl } from '@/lib/professional-media';
import { Notice, SignInPrompt } from '../phase2-ui';
import { ClinicIcon, type ClinicIconName } from './clinic-shell';
import { CopyCode } from './copy-code';

const tones = {
  blue: 'bg-sky-100 text-sky-700', violet: 'bg-violet-100 text-violet-700',
  teal: 'bg-teal-100 text-teal-700', orange: 'bg-amber-100 text-amber-700',
};
const slices = ['#1677ff', '#14b8a6', '#f59e0b', '#8b5cf6', '#f43f5e', '#64748b'];

const actions: { href: string; icon: ClinicIconName; label: string; tone: keyof typeof tones }[] = [
  { href: '/clinic/appointments', icon: 'calendar', label: 'موعد جديد', tone: 'orange' },
  { href: '/clinic/patients', icon: 'patients', label: 'مريض جديد', tone: 'blue' },
  { href: '/clinic/team', icon: 'doctor', label: 'دعوة طبيب', tone: 'teal' },
  { href: '/clinic/departments', icon: 'departments', label: 'إضافة قسم', tone: 'violet' },
  { href: '/clinic/notices', icon: 'notices', label: 'إرسال إشعار', tone: 'orange' },
];

function Stat({ icon, tone, label, value, href }: { icon: ClinicIconName; tone: keyof typeof tones; label: string; value: number | null; href?: string }) {
  const { t } = useFacilityLocale();
  const body = (
    <>
      <span className={`inline-flex shrink-0 rounded-2xl p-3.5 ${tones[tone]}`}><ClinicIcon name={icon} className="h-7 w-7" /></span>
      <span>
        <span className="block text-2xl font-black text-brand-deep">{value ?? '—'}</span>
        <span className="block text-sm text-slate-500">{label}</span>
        {!href && <span className="text-xs font-bold text-slate-400">{t('قريباً')}</span>}
      </span>
    </>
  );
  const style = 'flex items-center gap-4 rounded-[20px] border border-slate-100 bg-white p-4 shadow-sm';
  return href
    ? <Link href={href} className={`focus-ring ${style} transition hover:-translate-y-0.5 hover:shadow-md`}>{body}</Link>
    : <div className={style}>{body}</div>;
}

function Panel({ title, icon, children, className = '' }: { title: string; icon: ClinicIconName; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-[24px] border border-slate-100 bg-white p-5 shadow-sm ${className}`}>
      <h2 className="flex items-center gap-2 text-lg font-black text-brand-deep"><span className="text-[#1677ff]"><ClinicIcon name={icon} /></span>{title}</h2>
      {children}
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="mt-4 flex min-h-40 items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-6 text-center text-sm leading-7 text-slate-500">{text}</p>;
}

function Donut({ gradient, label }: { gradient: string; label: string }) {
  return (
    <div className="flex h-36 w-36 shrink-0 items-center justify-center rounded-full" style={{ background: gradient }}>
      <div className="flex h-24 w-24 items-center justify-center rounded-full bg-white text-2xl font-black text-brand-deep">{label}</div>
    </div>
  );
}

/** Appointments per month over the last twelve months, as plain bars. */
function Activity({ monthly }: { monthly: ClinicStats['monthly'] }) {
  const { locale } = useFacilityLocale();
  const peak = Math.max(1, ...monthly.map((item) => item.count));
  const month = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'ar-DZ-u-nu-latn', { month: 'short', timeZone: 'UTC' });
  return (
    <ol className="mt-4 flex h-44 items-end gap-1.5" dir="ltr">
      {monthly.map((item) => (
        <li key={item.month} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
          <span className="text-xs font-bold text-brand-deep">{item.count || ''}</span>
          <span className="w-full rounded-t-lg bg-gradient-to-t from-brand-dark to-[#1677ff]" style={{ height: `${(item.count / peak) * 70}%`, minHeight: 3 }} />
          <span className="w-full truncate text-center text-[10px] text-slate-500">{month.format(new Date(`${item.month}-01T00:00:00Z`))}</span>
        </li>
      ))}
    </ol>
  );
}

/** Clinic home. Every figure comes from the facility-registration function; nothing is made up. */
export function ClinicDashboard() {
  const { t } = useFacilityLocale();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [snapshot, setSnapshot] = useState<FacilitySnapshot | null>(null);
  const [billing, setBilling] = useState<ClinicBilling | null>(null);
  const [staff, setStaff] = useState<StaffList | null>(null);
  const [structure, setStructure] = useState<ClinicStructure | null>(null);
  const [stats, setStats] = useState<ClinicStats | null>(null);

  const load = useCallback(async (current: User) => {
    setError('');
    try {
      const data = await facilityRequest<FacilitySnapshot & { ok: boolean }>(current, { action: 'get' });
      setSnapshot(data);
      const permissions = data.my_permissions ?? [];
      // Optional tiles: a role without the permission simply does not see the figure.
      if (permissions.includes('billing.view')) {
        await facilityRequest<{ billing: ClinicBilling }>(current, { action: 'billing' })
          .then((result) => setBilling(result.billing)).catch(() => undefined);
      }
      if (permissions.includes('staff.manage')) {
        await facilityRequest<{ staff: StaffList }>(current, { action: 'staff-list' })
          .then((result) => setStaff(result.staff)).catch(() => undefined);
      }
      if (data.facility?.verification_status === 'APPROVED') {
        await facilityRequest<{ structure: ClinicStructure }>(current, { action: 'clinic-structure' })
          .then((result) => setStructure(result.structure)).catch(() => undefined);
        await facilityRequest<{ result: ClinicStats }>(current, { action: 'clinic-stats' })
          .then((result) => setStats(result.result)).catch(() => undefined);
      }
      if (data.notifications.some((item) => !item.read_at)) {
        void facilityRequest(current, { action: 'mark-notifications-read' }).catch(() => undefined);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('تعذر تحميل ملف العيادة.'));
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

  return (
    <main className="space-y-4">
      {loading && <p className="py-10 text-center text-slate-500">{t('جارٍ التحميل…')}</p>}
      {!loading && !user && <SignInPrompt message={t('سجّل الدخول بحساب العيادة لمتابعة الملف.')} />}
      {error && <Notice>{error}</Notice>}
      {user && snapshot && <DashboardView snapshot={snapshot} billing={billing} staff={staff} structure={structure} stats={stats} />}
    </main>
  );
}

export function DashboardView({ snapshot, billing, staff, structure, stats }: {
  snapshot: FacilitySnapshot; billing: ClinicBilling | null; staff: StaffList | null; structure: ClinicStructure | null; stats: ClinicStats | null;
}) {
  const { t } = useFacilityLocale();
  const facility = snapshot.facility;
  const status = facility?.verification_status ?? 'DRAFT';
  const approved = status === 'APPROVED';
  const editable = status === 'DRAFT' || status === 'DOCUMENTS_REQUIRED';
  const members = staff?.members.filter((member) => member.status === 'active') ?? null;
  const labelFor = (docType: string) => snapshot.requirements.find((item) => item.doc_type === docType)?.label ?? docType;

  const activeDoctors = structure?.doctors.filter((doctor) => doctor.status === 'active') ?? null;
  const groups = [
    ...(structure?.departments ?? []).map((item) => ({ name: item.name, count: item.doctor_count })),
    { name: t('بدون قسم'), count: activeDoctors?.filter((doctor) => !doctor.department_id).length ?? 0 },
  ].filter((group) => group.count > 0);
  const total = groups.reduce((sum, group) => sum + group.count, 0);
  const departmentGradient = `conic-gradient(${groups.map((group, index) => {
    const before = groups.slice(0, index).reduce((sum, item) => sum + item.count, 0);
    return `${slices[index % slices.length]} ${(before / total) * 100}% ${((before + group.count) / total) * 100}%`;
  }).join(', ')})`;
  const operational = snapshot.services.filter((item) => item.status === 'declared' || item.status === 'approved').length;
  const ready = snapshot.services.length ? Math.round((operational / snapshot.services.length) * 100) : null;
  const logo = facility?.public_logo_path ? facilityMediaUrl(facility.public_logo_path) : null;

  return (
    <div className="space-y-4">
      <header className="relative overflow-hidden rounded-[24px] border border-sky-100 bg-sky-50">
        <img src="/healthcare-team.jpg" alt="" className="absolute inset-y-0 end-0 hidden h-full w-1/2 object-cover md:block" />
        <div className="absolute inset-y-0 end-0 hidden w-1/2 bg-gradient-to-l from-sky-50 to-transparent md:block ltr:bg-gradient-to-r" />
        <div className="relative flex items-center gap-5 p-7 md:w-1/2">
          {logo && <img src={logo} alt="" className="h-20 w-20 rounded-2xl object-cover shadow" />}
          <div>
            <h1 className="text-3xl font-black text-brand-deep">{facility?.official_name || t('عيادتي')}</h1>
            {facility?.description && <p className="mt-1 line-clamp-2 text-brand-dark">{facility.description}</p>}
            <p className="mt-3 inline-flex rounded-full bg-white px-4 py-1.5 text-sm font-bold text-brand-dark shadow-sm">
              {facility ? t(verificationStatusLabels[status]) : t('لم يبدأ التسجيل')}
            </p>
          </div>
        </div>
      </header>

      {status === 'PENDING_REVIEW' && <Notice kind="info">{t('ملفك قيد المراجعة. لا تبدأ التجربة المجانية قبل اعتماد الإدارة.')}</Notice>}
      {status === 'DOCUMENTS_REQUIRED' && <Notice>{t('طلبت الإدارة وثائق إضافية أو تصحيحًا. راجع التعليقات أدناه ثم أعد الإرسال.')}{facility?.review_note ? ` ${t('ملاحظة الإدارة:')} ${facility.review_note}` : ''}</Notice>}
      {status === 'REJECTED' && <Notice>{t('لم يُعتمد الملف.')}{facility?.review_note ? ` ${t('السبب:')} ${facility.review_note}` : ''}</Notice>}
      {status === 'SUSPENDED' && <Notice>{t('الحساب موقوف بقرار إداري. تواصل مع الدعم.')}</Notice>}
      {(editable || !facility) && (
        <Link href="/clinic/register" className="focus-ring inline-flex min-h-11 items-center rounded-full bg-brand-dark px-6 font-bold text-white">
          {t(facility ? 'متابعة ملف العيادة' : 'بدء تسجيل العيادة')}
        </Link>
      )}

      {approved && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Stat icon="doctor" tone="teal" label={t('الأطباء')} href="/clinic/doctors" value={activeDoctors?.length ?? null} />
            <Stat icon="team" tone="violet" label={t('الموظفون')} href="/clinic/team" value={members ? members.filter((member) => member.role !== 'doctor').length : null} />
            <Stat icon="patients" tone="blue" label={t('المرضى')} href="/clinic/patients" value={stats?.patients_total ?? null} />
            <Stat icon="calendar" tone="orange" label={t('مواعيد اليوم')} href="/clinic/appointments" value={stats?.today_total ?? null} />
          </div>
          <div className="grid gap-4 xl:grid-cols-5">
            <Panel title={t('إحصائيات النشاط')} icon="chart" className="xl:col-span-3">
              {stats && stats.monthly.some((item) => item.count > 0)
                ? <Activity monthly={stats.monthly} />
                : <Empty text={t('يظهر منحنى المواعيد عند تسجيل أول موعد.')} />}
            </Panel>
            <Panel title={t('مواعيد اليوم')} icon="calendar" className="xl:col-span-2">
              {stats?.today.length ? (
                <ul className="mt-3 max-h-48 divide-y divide-slate-100 overflow-y-auto">
                  {stats.today.map((item) => (
                    <li key={item.id} className="flex items-center gap-3 py-2.5 text-sm">
                      <span className="font-black text-brand-deep" dir="ltr">{item.time}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-bold text-slate-800">{item.patient}</span>
                        <span className="block truncate text-slate-500">{item.department ?? item.doctor}</span>
                      </span>
                      <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold">{t(appointmentStatusLabels[item.status] ?? item.status)}</span>
                    </li>
                  ))}
                </ul>
              ) : <Empty text={t('لا توجد مواعيد اليوم.')} />}
              <Link href="/clinic/appointments" className="mt-3 inline-block text-sm font-bold text-[#1677ff]">{t('عرض الكل')}</Link>
            </Panel>
          </div>
        </>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        {approved && (
          <Panel title={t('التوزيع حسب الأقسام')} icon="departments">
            {total === 0 ? (
              <p className="mt-4 text-sm leading-7 text-slate-500">{t('أضف الأقسام واربط الأطباء بها ليظهر التوزيع.')}</p>
            ) : (
              <div className="mt-4 flex flex-wrap items-center gap-4">
                <Donut gradient={departmentGradient} label={String(total)} />
                <ul className="min-w-28 flex-1 space-y-2 text-sm">
                  {groups.map((group, index) => (
                    <li key={group.name} className="flex items-center gap-2">
                      <span className="h-3 w-3 rounded-full" style={{ background: slices[index % slices.length] }} />
                      <span className="flex-1 text-slate-700">{group.name}</span>
                      <span className="font-bold">{Math.round((group.count / total) * 100)}%</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Panel>
        )}
        {approved && (
          <Panel title={t('حالة الخدمات')} icon="services">
            <div className="mt-4 flex flex-col items-center">
              <Donut gradient={`conic-gradient(#10b981 ${ready ?? 0}%, #e2e8f0 0)`} label={ready === null ? '—' : `${ready}%`} />
              <p className="mt-3 text-sm font-bold text-slate-600">{ready === null ? t('لم تُحدَّد خدمات بعد.') : `${t('خدمات متاحة')}: ${operational} / ${snapshot.services.length}`}</p>
            </div>
          </Panel>
        )}
        <Panel title={t('الإشعارات')} icon="notices" className={approved ? '' : 'lg:col-span-3'}>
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
      </div>

      <div className="grid gap-4 xl:grid-cols-5">
        {approved && (
          <Panel title={t('إجراءات سريعة')} icon="dashboard" className="xl:col-span-3">
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
              {actions.map((action) => (
                <Link key={action.href} href={action.href} className={`focus-ring flex min-h-24 flex-col items-center justify-center gap-2 rounded-2xl p-3 text-center text-sm font-bold transition hover:-translate-y-0.5 hover:shadow-md ${tones[action.tone]}`}>
                  <ClinicIcon name={action.icon} className="h-7 w-7" />{t(action.label)}
                </Link>
              ))}
            </div>
          </Panel>
        )}
        {billing?.billing_applicable && billing.state && (
          <Link href="/clinic/subscription" className="focus-ring block rounded-[24px] bg-gradient-to-br from-[#1677ff] to-brand-dark p-6 text-white shadow-sm xl:col-span-2">
            <span className="text-sm font-bold text-sky-100">{t('الاشتراك')}</span>
            {typeof billing.days_left === 'number' && <span className="mt-1 block text-4xl font-black">{billing.days_left} <span className="text-base font-bold">{t('الأيام المتبقية')}</span></span>}
            <span className="mt-1 block font-bold">{t(billingStateLabels[billing.state])}</span>
            {billing.ends_at && <span className="block text-sm text-sky-100">{t('ينتهي في')} {formatDate(billing.ends_at)}</span>}
          </Link>
        )}
      </div>

      {snapshot.account_code && <CopyCode code={snapshot.account_code} label={t('كود حسابك للتنسيق مع بقية الفئات')} copyLabel={t('نسخ')} copiedLabel={t('تم النسخ')} />}

      {snapshot.documents.length > 0 && (
        <Panel title={t('الوثائق')} icon="records">
          <ul className="mt-3 grid gap-3 sm:grid-cols-2">
            {snapshot.documents.map((doc) => (
              <li key={doc.id} className="rounded-2xl border border-slate-100 px-4 py-3 text-sm">
                <p className="font-bold text-slate-800">{labelFor(doc.doc_type)}</p>
                <p className="text-slate-500">{t(documentStatusLabels[doc.status])} · {formatDate(doc.uploaded_at)}</p>
                {doc.admin_comment && <p className="mt-1 text-amber-800">{t('تعليق الإدارة:')} {doc.admin_comment}</p>}
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
