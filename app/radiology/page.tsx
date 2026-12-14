'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { requireSupabaseClient } from '@/lib/supabase';
import { tx, useRadiologyWorkspace, type RadiologyLocale } from './workspace';

type RadiologyOrder = {
  id: string;
  patient_name: string;
  patient_code: string;
  doctor_name: string;
  modality: string;
  body_region: string;
  priority: 'normal' | 'urgent';
  status: string;
  created_at: string;
};

function getAlgiersDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Algiers',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function algiersDayRange(dateKey: string) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 1, day, 0, 0, 0) - 60 * 60 * 1000);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start: start.toISOString(), end: end.toISOString() };
}

const modalityNames: Record<string, [string, string]> = {
  radiography: ['Radiographie', 'أشعة سينية'],
  ultrasound: ['Échographie', 'إيكوغرافي'],
  ct: ['Scanner', 'سكانير'],
  mri: ['IRM', 'رنين مغناطيسي'],
  mammography: ['Mammographie', 'تصوير الثدي'],
  other: ['Autre', 'أخرى'],
};

function Metric({
  label,
  value,
  detail,
  accent,
}: {
  label: string;
  value: number;
  detail: string;
  accent: string;
}) {
  return (
    <article className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_4px_18px_rgba(16,54,84,0.035)]">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-bold text-slate-600">{label}</p>
          <p className="mt-3 text-3xl font-black tracking-tight text-brand-deep" dir="ltr">{value}</p>
        </div>
        <span aria-hidden="true" className={`mt-1 h-2.5 w-2.5 rounded-full ${accent}`} />
      </div>
      <p className="mt-3 text-xs leading-5 text-slate-500">{detail}</p>
    </article>
  );
}

function UnavailableMetric({ locale, label }: { locale: RadiologyLocale; label: string }) {
  return (
    <article className="flex min-h-28 flex-col justify-between rounded-2xl border border-dashed border-slate-300 bg-slate-50/80 p-4">
      <p className="text-sm font-bold text-slate-600">{label}</p>
      <p className="mt-3 text-xs font-semibold text-slate-500">
        {tx(locale, 'Non disponible pour le moment', 'غير متاح حالياً')}
      </p>
    </article>
  );
}

function StatusLabel({ status, locale }: { status: string; locale: RadiologyLocale }) {
  const styles: Record<string, string> = {
    requested: 'bg-amber-50 text-amber-800 ring-amber-200',
    accepted: 'bg-sky-50 text-sky-800 ring-sky-200',
    scheduled: 'bg-sky-50 text-sky-800 ring-sky-200',
    in_progress: 'bg-teal-50 text-teal-800 ring-teal-200',
    completed: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
    rejected: 'bg-rose-50 text-rose-800 ring-rose-200',
    canceled: 'bg-slate-100 text-slate-700 ring-slate-200',
    reviewed: 'bg-indigo-50 text-indigo-800 ring-indigo-200',
  };
  const names: Record<string, [string, string]> = {
    requested: ['Nouvelle', 'جديد'],
    accepted: ['Acceptée', 'مقبول'],
    scheduled: ['Planifiée', 'محدد'],
    in_progress: ['En cours', 'قيد الإنجاز'],
    completed: ['Terminée', 'مكتمل'],
    rejected: ['Refusée', 'مرفوض'],
    canceled: ['Annulée', 'ملغى'],
    reviewed: ['Vue par le médecin', 'راجعه الطبيب'],
  };
  const [fr, ar] = names[status] ?? [status, status];
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-extrabold ring-1 ring-inset ${styles[status] ?? 'bg-slate-100 text-slate-700 ring-slate-200'}`}>
      {tx(locale, fr, ar)}
    </span>
  );
}

function OrderRow({ order, locale }: { order: RadiologyOrder; locale: RadiologyLocale }) {
  const [modalityFr, modalityAr] = modalityNames[order.modality] ?? [order.modality, order.modality];
  return (
    <li className="grid gap-3 border-b border-slate-100 py-4 last:border-0 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto] sm:items-center">
      <div className="min-w-0">
        <p className="truncate text-sm font-extrabold text-brand-deep">
          {tx(locale, modalityFr, modalityAr)} · {order.body_region}
        </p>
        <p className="mt-1 truncate text-xs text-slate-500">
          {tx(locale, 'Patient', 'المريض')}: {order.patient_name}
          <span dir="ltr"> · {order.patient_code}</span>
        </p>
      </div>
      <p className="text-xs text-slate-500">
        {tx(locale, 'Reçue', 'تاريخ الطلب')}{' '}
        <time dateTime={order.created_at}>
          {new Intl.DateTimeFormat(locale === 'fr' ? 'fr-DZ' : 'ar-DZ', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
          }).format(new Date(order.created_at))}
        </time>
      </p>
      <div className="flex items-center justify-between gap-3 sm:justify-end">
        <StatusLabel status={order.status} locale={locale} />
        {order.priority === 'urgent' && (
          <span className="text-[11px] font-extrabold text-rose-700">
            {tx(locale, 'Urgent', 'عاجل')}
          </span>
        )}
      </div>
    </li>
  );
}

export default function RadiologyDashboardPage() {
  const workspace = useRadiologyWorkspace();
  const { locale } = workspace;
  const [orders, setOrders] = useState<RadiologyOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [todayAppointments, setTodayAppointments] = useState<number | null>(null);
  const [appointmentsLoading, setAppointmentsLoading] = useState(true);
  const [appointmentsError, setAppointmentsError] = useState('');
  const direction = locale === 'ar' ? 'rtl' : 'ltr';

  async function loadOrders() {
    setLoading(true);
    setError('');
    try {
      const { data, error: requestError } = await requireSupabaseClient().rpc('get_radiology_center_orders');
      if (requestError) throw new Error(requestError.message);
      setOrders(Array.isArray(data) ? data as RadiologyOrder[] : []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : tx(locale, 'Impossible de charger les demandes.', 'تعذر تحميل الطلبات.'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (workspace.profile) {
      void loadOrders();
      void loadTodayAppointments();
    }
  }, [workspace.profile]);

  async function loadTodayAppointments() {
    setAppointmentsLoading(true);
    setAppointmentsError('');
    try {
      const range = algiersDayRange(getAlgiersDateKey());
      const { data, error: requestError } = await requireSupabaseClient().rpc(
        'get_radiology_center_appointments',
        { p_start_at: range.start, p_end_at: range.end },
      );
      if (requestError) throw new Error(requestError.message);
      setTodayAppointments(Array.isArray(data) ? data.length : 0);
    } catch (caught) {
      setTodayAppointments(null);
      setAppointmentsError(caught instanceof Error
        ? caught.message
        : tx(locale, 'Impossible de charger les rendez-vous du jour.', 'تعذر تحميل مواعيد اليوم.'));
    } finally {
      setAppointmentsLoading(false);
    }
  }

  const metrics = useMemo(() => ({
    requested: orders.filter((order) => order.status === 'requested').length,
    inProgress: orders.filter((order) => ['accepted', 'scheduled', 'in_progress'].includes(order.status)).length,
    completed: orders.filter((order) => order.status === 'completed').length,
    patients: new Set(orders.map((order) => order.patient_code).filter(Boolean)).size,
  }), [orders]);
  const recentOrders = useMemo(
    () => [...orders].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, 5),
    [orders],
  );
  const today = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-DZ' : 'ar-DZ', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date());

  return (
    <div dir={direction} lang={locale} className="space-y-7">
      <header className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-sky-800">
            {tx(locale, 'Espace professionnel · Radiologie', 'المساحة المهنية · الأشعة')}
          </p>
          <h1 className="mt-2 text-3xl font-black tracking-tight text-brand-deep sm:text-[2rem]">
            {tx(locale, 'Bonjour', 'مرحباً')}{workspace.profile?.full_name ? `, ${workspace.profile.full_name}` : ''}
          </h1>
          <p className="mt-2 text-sm text-slate-500">{today}</p>
        </div>
        <Link
          href="/radiology/orders"
          className="focus-ring inline-flex min-h-11 items-center justify-center gap-2 self-start rounded-xl bg-brand-dark px-4 text-sm font-bold text-white shadow-sm transition hover:bg-brand-deep sm:self-auto"
        >
          <span aria-hidden="true">＋</span>
          {tx(locale, 'Gérer les demandes', 'إدارة الطلبات')}
        </Link>
      </header>

      <section aria-labelledby="activity-heading">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="activity-heading" className="text-lg font-extrabold text-brand-deep">
              {tx(locale, 'Activité des demandes', 'نشاط الطلبات')}
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              {tx(locale, 'Demandes attribuées à votre centre', 'الطلبات المسندة إلى مركزك')}
            </p>
          </div>
          {loading && <span role="status" className="text-xs font-semibold text-slate-500">{tx(locale, 'Actualisation…', 'جارٍ التحديث…')}</span>}
        </div>
        {error ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4" role="alert">
            <p className="text-sm font-bold text-rose-900">{error}</p>
            <button type="button" onClick={() => void loadOrders()} className="focus-ring mt-3 min-h-10 rounded-lg border border-rose-300 bg-white px-3 text-sm font-bold text-rose-800">
              {tx(locale, 'Réessayer', 'إعادة المحاولة')}
            </button>
          </div>
        ) : loading ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label={tx(locale, 'Chargement des indicateurs', 'تحميل المؤشرات')}>
            {[0, 1, 2, 3].map((item) => <div key={item} className="h-32 animate-pulse rounded-2xl border border-slate-200 bg-white" />)}
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Metric label={tx(locale, 'Nouvelles demandes', 'طلبات جديدة')} value={metrics.requested} detail={tx(locale, 'À traiter par le centre', 'بانتظار معالجة المركز')} accent="bg-amber-500" />
            <Metric label={tx(locale, 'Examens en cours', 'فحوصات قيد الإنجاز')} value={metrics.inProgress} detail={tx(locale, 'Acceptés, planifiés ou en cours', 'مقبولة أو مجدولة أو قيد الإنجاز')} accent="bg-teal-500" />
            <Metric label={tx(locale, 'Examens terminés', 'فحوصات مكتملة')} value={metrics.completed} detail={tx(locale, 'Parmi les demandes attribuées', 'من الطلبات المسندة للمركز')} accent="bg-emerald-500" />
            <Metric label={tx(locale, 'Patients concernés', 'المرضى المعنيون')} value={metrics.patients} detail={tx(locale, 'Patients distincts dans ces demandes', 'عدد المرضى الفريدين ضمن هذه الطلبات')} accent="bg-sky-600" />
          </div>
        )}
      </section>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(280px,0.8fr)]">
        <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_4px_18px_rgba(16,54,84,0.035)] sm:p-6" aria-labelledby="recent-heading">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id="recent-heading" className="text-lg font-extrabold text-brand-deep">{tx(locale, 'Demandes récentes', 'أحدث الطلبات')}</h2>
              <p className="mt-1 text-xs text-slate-500">{tx(locale, 'Les cinq dernières demandes reçues', 'آخر خمسة طلبات مستلمة')}</p>
            </div>
            <Link href="/radiology/orders" className="focus-ring rounded-lg px-2 py-1 text-xs font-extrabold text-sky-800 hover:bg-sky-50">
              {tx(locale, 'Tout voir', 'عرض الكل')}
            </Link>
          </div>
          {loading ? (
            <p role="status" className="py-9 text-center text-sm text-slate-500">{tx(locale, 'Chargement des demandes…', 'جارٍ تحميل الطلبات…')}</p>
          ) : error ? (
            <p className="py-9 text-center text-sm text-slate-500">{tx(locale, 'La liste est indisponible.', 'القائمة غير متاحة.')}</p>
          ) : recentOrders.length === 0 ? (
            <div className="my-5 rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-8 text-center">
              <p className="text-sm font-bold text-slate-700">{tx(locale, 'Aucune demande pour le moment', 'لا توجد طلبات حالياً')}</p>
              <p className="mt-1 text-xs leading-5 text-slate-500">{tx(locale, 'Les demandes autorisées et attribuées à votre centre apparaîtront ici.', 'ستظهر هنا الطلبات المصرح بها والمسندة إلى مركزك.')}</p>
            </div>
          ) : (
            <ul className="mt-3" aria-label={tx(locale, 'Demandes récentes du centre', 'أحدث طلبات المركز')}>
              {recentOrders.map((order) => <OrderRow key={order.id} order={order} locale={locale} />)}
            </ul>
          )}
        </section>

        <aside className="space-y-5">
          <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_4px_18px_rgba(16,54,84,0.035)] sm:p-6" aria-labelledby="notifications-heading">
            <div className="flex items-center justify-between gap-2">
              <h2 id="notifications-heading" className="text-lg font-extrabold text-brand-deep">{tx(locale, 'Notifications', 'الإشعارات')}</h2>
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-sky-50 text-sky-800" aria-hidden="true">✦</span>
            </div>
            <div className="mt-4 rounded-xl bg-slate-50 px-4 py-5 text-center">
              <p className="text-sm font-bold text-slate-700">{tx(locale, 'Aucune notification', 'لا توجد إشعارات')}</p>
              <p className="mt-1 text-xs leading-5 text-slate-500">{tx(locale, 'Les notifications dédiées au centre ne sont pas encore disponibles.', 'إشعارات المركز غير متاحة بعد.')}</p>
            </div>
          </section>
          <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_4px_18px_rgba(16,54,84,0.035)] sm:p-6" aria-labelledby="unavailable-heading">
            <h2 id="unavailable-heading" className="mb-3 text-sm font-extrabold text-brand-deep">{tx(locale, 'Activité du jour', 'نشاط اليوم')}</h2>
            <div className="grid gap-2">
              {appointmentsLoading ? (
                <article className="h-28 animate-pulse rounded-2xl border border-slate-200 bg-slate-50" />
              ) : todayAppointments === null ? (
                <article className="rounded-2xl border border-rose-200 bg-rose-50 p-4">
                  <p className="text-sm font-bold text-rose-900">{tx(locale, 'Rendez-vous du jour', 'مواعيد اليوم')}</p>
                  <p role="alert" className="mt-2 text-xs leading-5 text-rose-800">{appointmentsError}</p>
                  <button type="button" onClick={() => void loadTodayAppointments()} className="focus-ring mt-3 min-h-9 rounded-lg border border-rose-300 bg-white px-3 text-xs font-bold text-rose-800">
                    {tx(locale, 'Réessayer', 'إعادة المحاولة')}
                  </button>
                </article>
              ) : (
                <Link
                  href="/radiology/appointments"
                  className="focus-ring flex min-h-28 flex-col justify-between rounded-2xl border border-sky-200 bg-sky-50 p-4 transition hover:border-sky-300 hover:bg-sky-100"
                >
                  <p className="text-sm font-bold text-slate-600">{tx(locale, 'Rendez-vous du jour', 'مواعيد اليوم')}</p>
                  <div className="mt-3 flex items-end justify-between gap-3">
                    <p className="text-3xl font-black text-brand-deep" dir="ltr">{todayAppointments}</p>
                    <span className="text-xs font-extrabold text-sky-800">
                      {tx(locale, 'Voir l’agenda', 'عرض الجدول')} ←
                    </span>
                  </div>
                </Link>
              )}
              <UnavailableMetric locale={locale} label={tx(locale, 'Revenus', 'الإيرادات')} />
              <UnavailableMetric locale={locale} label={tx(locale, 'Occupation des équipements', 'إشغال الأجهزة')} />
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
