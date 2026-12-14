'use client';

import { useEffect, useMemo, useState } from 'react';
import { requireSupabaseClient } from '@/lib/supabase';
import { tx, useRadiologyWorkspace, type RadiologyLocale } from '../workspace';

type RadiologyOrder = {
  id: string;
  patient_name: string;
  patient_code: string;
  doctor_name: string;
  modality: string;
  body_region: string;
  indication: string;
  priority: 'normal' | 'urgent';
  status: string;
  scheduled_at: string | null;
  report: string | null;
  created_at: string;
};

type PatientGroup = {
  key: string;
  code: string;
  name: string;
  orders: RadiologyOrder[];
  latest: RadiologyOrder;
};

const modalityNames: Record<string, [string, string]> = {
  radiography: ['Radiographie', 'أشعة سينية'],
  ultrasound: ['Échographie', 'إيكوغرافي'],
  ct: ['Scanner', 'سكانير'],
  mri: ['IRM', 'رنين مغناطيسي'],
  mammography: ['Mammographie', 'تصوير الثدي'],
  other: ['Autre', 'أخرى'],
};

const statusNames: Record<string, [string, string]> = {
  requested: ['Nouvelle demande', 'طلب جديد'],
  accepted: ['Acceptée', 'مقبول'],
  scheduled: ['Planifiée', 'موعد محدد'],
  in_progress: ['En cours', 'قيد الإنجاز'],
  completed: ['Terminée', 'مكتمل'],
  rejected: ['Refusée', 'مرفوض'],
  canceled: ['Annulée', 'ملغى'],
  reviewed: ['Vue par le médecin', 'راجعه الطبيب'],
};

function formatDate(value: string | null, locale: RadiologyLocale) {
  if (!value) return tx(locale, 'Non planifiée', 'غير مجدول');
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-DZ-u-nu-latn' : 'ar-DZ-u-nu-latn', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Algiers',
  }).format(new Date(value));
}

function StatusBadge({ status, locale }: { status: string; locale: RadiologyLocale }) {
  const tones: Record<string, string> = {
    requested: 'border-amber-200 bg-amber-50 text-amber-900',
    accepted: 'border-sky-200 bg-sky-50 text-sky-900',
    scheduled: 'border-sky-200 bg-sky-50 text-sky-900',
    in_progress: 'border-teal-200 bg-teal-50 text-teal-900',
    completed: 'border-emerald-200 bg-emerald-50 text-emerald-900',
    rejected: 'border-rose-200 bg-rose-50 text-rose-900',
    canceled: 'border-slate-200 bg-slate-100 text-slate-700',
    reviewed: 'border-indigo-200 bg-indigo-50 text-indigo-900',
  };
  const [fr, ar] = statusNames[status] ?? [status, status];
  return (
    <span className={`inline-flex whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-extrabold ${tones[status] ?? 'border-slate-200 bg-slate-100 text-slate-700'}`}>
      {tx(locale, fr, ar)}
    </span>
  );
}

export default function RadiologyPatientsPage() {
  const workspace = useRadiologyWorkspace();
  const { locale } = workspace;
  const [orders, setOrders] = useState<RadiologyOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [modalityFilter, setModalityFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [expanded, setExpanded] = useState<string[]>([]);

  async function loadPatients() {
    setLoading(true);
    setError('');
    try {
      const { data, error: requestError } = await requireSupabaseClient().rpc('get_radiology_center_orders');
      if (requestError) throw new Error(requestError.message);
      setOrders(Array.isArray(data) ? data as RadiologyOrder[] : []);
    } catch (caught) {
      setOrders([]);
      setError(caught instanceof Error
        ? caught.message
        : tx(locale, 'Impossible de charger les patients.', 'تعذر تحميل المرضى.'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (workspace.profile) void loadPatients();
  }, [workspace.profile]);

  const patients = useMemo<PatientGroup[]>(() => {
    const groups = new Map<string, RadiologyOrder[]>();
    orders.forEach((order) => {
      const code = String(order.patient_code ?? '').trim().normalize('NFKC').toLocaleLowerCase();
      const name = String(order.patient_name ?? '').trim().normalize('NFKC').replace(/\s+/g, ' ').toLocaleLowerCase();
      const key = `code:${code}|name:${name}`;
      if (!code && !name) return;
      groups.set(key, [...(groups.get(key) ?? []), order]);
    });
    return Array.from(groups.entries()).map(([key, patientOrders]) => {
      const sorted = [...patientOrders].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
      return {
        key,
        code: String(sorted[0].patient_code ?? ''),
        name: String(sorted[0].patient_name ?? ''),
        orders: sorted,
        latest: sorted[0],
      };
    }).sort((a, b) => Date.parse(b.latest.created_at) - Date.parse(a.latest.created_at));
  }, [orders]);

  const modalityOptions = useMemo(
    () => Array.from(new Set(orders.map((order) => order.modality).filter(Boolean))).sort(),
    [orders],
  );
  const statusOptions = useMemo(
    () => Array.from(new Set(orders.map((order) => order.status).filter(Boolean))).sort(),
    [orders],
  );

  const filtered = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return patients.filter((patient) => {
      const matchesSearch = !needle
        || patient.name.toLocaleLowerCase().includes(needle)
        || patient.code.toLocaleLowerCase().includes(needle);
      const matchesModality = modalityFilter === 'all'
        || patient.orders.some((order) => order.modality === modalityFilter);
      const matchesStatus = statusFilter === 'all'
        || patient.latest.status === statusFilter;
      return matchesSearch && matchesModality && matchesStatus;
    });
  }, [patients, search, modalityFilter, statusFilter]);

  function togglePatient(key: string) {
    setExpanded((current) => current.includes(key)
      ? current.filter((item) => item !== key)
      : [...current, key]);
  }

  return (
    <div dir={locale === 'ar' ? 'rtl' : 'ltr'} lang={locale} className="space-y-6">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-sky-800">
            {tx(locale, 'Historique des demandes', 'سجل الطلبات')}
          </p>
          <h1 className="mt-2 text-3xl font-black tracking-tight text-brand-deep">
            {tx(locale, 'Patients', 'المرضى')}
          </h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
            {tx(
              locale,
              'Seules les demandes de radiologie visibles pour votre centre sont regroupées ici. Aucun dossier médical complet n’est exposé.',
              'تُجمع هنا فقط طلبات الأشعة التي تظهر لمركزك. لا يتم عرض ملف طبي كامل.',
            )}
          </p>
        </div>
        {!loading && !error && (
          <div className="rounded-xl border border-sky-100 bg-sky-50 px-4 py-2.5 text-sm font-extrabold text-brand-deep">
            {filtered.length} {tx(locale, 'patient(s)', 'مريض')}
          </div>
        )}
      </header>

      {error && (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4">
          <p className="text-sm font-bold text-rose-900">{error}</p>
          <button type="button" onClick={() => void loadPatients()} className="focus-ring mt-3 min-h-10 rounded-lg border border-rose-300 bg-white px-3 text-sm font-bold text-rose-800">
            {tx(locale, 'Réessayer', 'إعادة المحاولة')}
          </button>
        </div>
      )}

      <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_4px_18px_rgba(16,54,84,0.035)] sm:p-5" aria-label={tx(locale, 'Filtres patients', 'مرشحات المرضى')}>
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_220px_220px]">
          <label className="grid gap-2 text-xs font-extrabold text-slate-600">
            {tx(locale, 'Rechercher par nom ou code', 'البحث بالاسم أو الرمز')}
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={tx(locale, 'Nom ou code patient', 'اسم المريض أو الرمز')}
              className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm font-medium text-slate-800 placeholder:text-slate-400"
            />
          </label>
          <label className="grid gap-2 text-xs font-extrabold text-slate-600">
            {tx(locale, 'Modalité', 'نوع الفحص')}
            <select value={modalityFilter} onChange={(event) => setModalityFilter(event.target.value)} className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm font-bold text-slate-700">
              <option value="all">{tx(locale, 'Toutes', 'الكل')}</option>
              {modalityOptions.map((modality) => {
                const [fr, ar] = modalityNames[modality] ?? [modality, modality];
                return <option key={modality} value={modality}>{tx(locale, fr, ar)}</option>;
              })}
            </select>
          </label>
          <label className="grid gap-2 text-xs font-extrabold text-slate-600">
            {tx(locale, 'Statut', 'الحالة')}
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm font-bold text-slate-700">
              <option value="all">{tx(locale, 'Tous', 'الكل')}</option>
              {statusOptions.map((status) => {
                const [fr, ar] = statusNames[status] ?? [status, status];
                return <option key={status} value={status}>{tx(locale, fr, ar)}</option>;
              })}
            </select>
          </label>
        </div>
      </section>

      {loading ? (
        <section role="status" aria-live="polite" className="space-y-3" aria-label={tx(locale, 'Chargement des patients', 'جارٍ تحميل المرضى')}>
          {[0, 1, 2].map((item) => <div key={item} className="h-24 animate-pulse rounded-2xl border border-slate-200 bg-white" />)}
        </section>
      ) : !error && orders.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <p className="text-base font-extrabold text-brand-deep">{tx(locale, 'Aucun patient visible', 'لا يوجد مرضى ظاهرون')}</p>
          <p className="mt-2 text-sm text-slate-500">{tx(locale, 'Les patients apparaîtront lorsqu’une demande de radiologie autorisée sera attribuée à votre centre.', 'سيظهر المرضى عند إسناد طلب أشعة مصرح به إلى مركزك.')}</p>
        </section>
      ) : !error && filtered.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-sky-200 bg-sky-50/50 p-8 text-center">
          <p className="text-base font-extrabold text-brand-deep">{tx(locale, 'Aucun résultat pour ces filtres', 'لا توجد نتائج لهذه المرشحات')}</p>
          <button type="button" onClick={() => { setSearch(''); setModalityFilter('all'); setStatusFilter('all'); }} className="focus-ring mt-4 min-h-10 rounded-lg border border-sky-200 bg-white px-4 text-sm font-bold text-sky-900">
            {tx(locale, 'Effacer les filtres', 'مسح المرشحات')}
          </button>
        </section>
      ) : !error ? (
        <>
          <div className="hidden overflow-hidden rounded-2xl border border-slate-200/80 bg-white md:block">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-5 py-3 text-start font-extrabold">{tx(locale, 'Code patient', 'رمز المريض')}</th>
                  <th className="px-5 py-3 text-start font-extrabold">{tx(locale, 'Nom', 'الاسم')}</th>
                  <th className="px-5 py-3 text-center font-extrabold">{tx(locale, 'Demandes', 'الطلبات')}</th>
                  <th className="px-5 py-3 text-start font-extrabold">{tx(locale, 'Dernière demande', 'آخر طلب')}</th>
                  <th className="px-5 py-3 text-start font-extrabold">{tx(locale, 'Statut', 'الحالة')}</th>
                  <th className="px-5 py-3"><span className="sr-only">{tx(locale, 'Historique', 'السجل')}</span></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((patient) => {
                  const open = expanded.includes(patient.key);
                  return (
                    <PatientRows
                      key={patient.key}
                      patient={patient}
                      locale={locale}
                      open={open}
                      onToggle={() => togglePatient(patient.key)}
                    />
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="grid gap-3 md:hidden">
            {filtered.map((patient) => {
              const open = expanded.includes(patient.key);
              return (
                <PatientCard
                  key={patient.key}
                  patient={patient}
                  locale={locale}
                  open={open}
                  onToggle={() => togglePatient(patient.key)}
                />
              );
            })}
          </div>
        </>
      ) : null}
    </div>
  );
}

function PatientCard({ patient, locale, open, onToggle }: { patient: PatientGroup; locale: RadiologyLocale; open: boolean; onToggle: () => void }) {
  return (
    <article className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_4px_18px_rgba(16,54,84,0.035)]">
      <button type="button" onClick={onToggle} aria-expanded={open} className="focus-ring w-full p-4 text-start">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-extrabold text-sky-800" dir="ltr">{patient.code}</p>
            <h2 className="mt-1 text-base font-black text-brand-deep">{patient.name}</h2>
          </div>
          <StatusBadge status={patient.latest.status} locale={locale} />
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>{patient.orders.length} {tx(locale, 'demande(s)', 'طلب')}</span>
          <span>{tx(locale, 'Dernière', 'الأخير')}: {formatDate(patient.latest.created_at, locale)}</span>
        </div>
        <div className="mt-3 flex min-h-10 items-center justify-between rounded-xl border border-sky-100 bg-sky-50 px-3 text-sm font-extrabold text-brand-deep">
          <span>{open
            ? tx(locale, 'Masquer l’historique', 'إخفاء السجل')
            : tx(locale, 'Voir l’historique', 'عرض السجل')}</span>
          <svg
            viewBox="0 0 24 24"
            className={`h-5 w-5 transition-transform ${open ? 'rotate-180' : ''}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
      </button>
      {open && <OrderHistory patient={patient} locale={locale} />}
    </article>
  );
}

function PatientRows({ patient, locale, open, onToggle }: { patient: PatientGroup; locale: RadiologyLocale; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr className="border-t border-slate-100">
        <td className="px-5 py-4 font-extrabold text-sky-900" dir="ltr">{patient.code}</td>
        <td className="px-5 py-4 font-black text-brand-deep">{patient.name}</td>
        <td className="px-5 py-4 text-center font-bold text-slate-700">{patient.orders.length}</td>
        <td className="px-5 py-4 text-slate-600">{formatDate(patient.latest.created_at, locale)}</td>
        <td className="px-5 py-4"><StatusBadge status={patient.latest.status} locale={locale} /></td>
        <td className="px-5 py-4 text-end">
          <button type="button" onClick={onToggle} aria-expanded={open} className="focus-ring min-h-10 rounded-lg border border-slate-200 px-3 text-xs font-bold text-brand-deep hover:bg-sky-50">
            {open ? tx(locale, 'Masquer', 'إخفاء') : tx(locale, 'Voir l’historique', 'عرض السجل')}
          </button>
        </td>
      </tr>
      {open && (
        <tr className="border-t border-slate-100">
          <td colSpan={6} className="p-0"><OrderHistory patient={patient} locale={locale} /></td>
        </tr>
      )}
    </>
  );
}

function OrderHistory({ patient, locale }: { patient: PatientGroup; locale: RadiologyLocale }) {
  return (
    <div className="border-t border-slate-100 bg-slate-50/70 p-4 sm:p-5">
      <h3 className="text-sm font-black text-brand-deep">{tx(locale, 'Historique des demandes de radiologie', 'سجل طلبات الأشعة')}</h3>
      <div className="mt-3 grid gap-3">
        {patient.orders.map((order) => {
          const [modalityFr, modalityAr] = modalityNames[order.modality] ?? [order.modality, order.modality];
          return (
            <article key={order.id} className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-black text-brand-deep">{tx(locale, modalityFr, modalityAr)} · {order.body_region}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    {tx(locale, 'Médecin', 'الطبيب')}: {order.doctor_name} · {order.priority === 'urgent' ? tx(locale, 'Urgent', 'عاجل') : tx(locale, 'Normal', 'عادي')}
                  </p>
                </div>
                <StatusBadge status={order.status} locale={locale} />
              </div>
              <dl className="mt-3 grid gap-2 text-xs leading-5 sm:grid-cols-2">
                <div><dt className="font-extrabold text-slate-500">{tx(locale, 'Indication', 'سبب الفحص')}</dt><dd className="mt-0.5 whitespace-pre-wrap text-slate-700">{order.indication}</dd></div>
                <div><dt className="font-extrabold text-slate-500">{tx(locale, 'Planification', 'الموعد')}</dt><dd className="mt-0.5 text-slate-700">{formatDate(order.scheduled_at, locale)}</dd></div>
                <div><dt className="font-extrabold text-slate-500">{tx(locale, 'Créée le', 'تاريخ الإنشاء')}</dt><dd className="mt-0.5 text-slate-700">{formatDate(order.created_at, locale)}</dd></div>
                <div><dt className="font-extrabold text-slate-500">{tx(locale, 'Compte rendu', 'التقرير')}</dt><dd className="mt-0.5 whitespace-pre-wrap text-slate-700">{order.report?.trim() || tx(locale, 'Non disponible', 'غير متاح')}</dd></div>
              </dl>
            </article>
          );
        })}
      </div>
    </div>
  );
}
