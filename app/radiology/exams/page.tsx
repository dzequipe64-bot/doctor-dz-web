'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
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
  scheduled_duration_minutes: number | null;
  report: string | null;
  created_at: string;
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
  accepted: ['Accepté', 'مقبول'],
  scheduled: ['Planifié', 'مجدول'],
  in_progress: ['En cours', 'قيد الإنجاز'],
  completed: ['Terminé', 'مكتمل'],
  reviewed: ['Vu par le médecin', 'راجعه الطبيب'],
};

const eligibleStatuses = ['accepted', 'scheduled', 'in_progress', 'completed', 'reviewed'];

function formatDate(value: string | null, locale: RadiologyLocale) {
  if (!value) return tx(locale, 'Non planifiée', 'غير مجدول');
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-DZ-u-nu-latn' : 'ar-DZ-u-nu-latn', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Algiers',
  }).format(new Date(value));
}

function dateKey(value: string | null, fallback: string) {
  const date = new Date(value ?? fallback);
  if (Number.isNaN(date.getTime())) return 'inconnu';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Algiers',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function formatDateKey(key: string, locale: RadiologyLocale) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return tx(locale, 'Date non disponible', 'التاريخ غير متاح');
  const [year, month, day] = key.split('-').map(Number);
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-DZ-u-nu-latn' : 'ar-DZ-u-nu-latn', {
    timeZone: 'Africa/Algiers',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

function StatusBadge({ status, locale }: { status: string; locale: RadiologyLocale }) {
  const tones: Record<string, string> = {
    accepted: 'border-sky-200 bg-sky-50 text-sky-900',
    scheduled: 'border-indigo-200 bg-indigo-50 text-indigo-900',
    in_progress: 'border-teal-200 bg-teal-50 text-teal-900',
    completed: 'border-emerald-200 bg-emerald-50 text-emerald-900',
    reviewed: 'border-slate-300 bg-slate-100 text-slate-700',
  };
  const [fr, ar] = statusNames[status] ?? [status, status];
  return (
    <span className={`inline-flex whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-extrabold ${tones[status] ?? 'border-slate-200 bg-slate-100 text-slate-700'}`}>
      {tx(locale, fr, ar)}
    </span>
  );
}

export default function RadiologyExamsPage() {
  const workspace = useRadiologyWorkspace();
  const { locale } = workspace;
  const [orders, setOrders] = useState<RadiologyOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [modalityFilter, setModalityFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dateMode, setDateMode] = useState<'scheduled' | 'received'>('scheduled');

  async function loadExams() {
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
        : tx(locale, 'Impossible de charger les examens.', 'تعذر تحميل الفحوصات.'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (workspace.profile) void loadExams();
  }, [workspace.profile]);

  const eligible = useMemo(
    () => orders.filter((order) => eligibleStatuses.includes(order.status)),
    [orders],
  );
  const modalityOptions = useMemo(
    () => Array.from(new Set(eligible.map((order) => order.modality).filter(Boolean))).sort(),
    [eligible],
  );

  const filtered = useMemo(() => {
    const needle = search.trim().normalize('NFKC').toLocaleLowerCase();
    return eligible.filter((order) => {
      const matchesSearch = !needle || [
        order.patient_code,
        order.patient_name,
        order.modality,
        order.body_region,
        order.indication,
        ...(modalityNames[order.modality] ?? [order.modality]),
      ].some((value) => String(value ?? '').normalize('NFKC').toLocaleLowerCase().includes(needle));
      const matchesModality = modalityFilter === 'all' || order.modality === modalityFilter;
      const matchesStatus = statusFilter === 'all' || order.status === statusFilter;
      return matchesSearch && matchesModality && matchesStatus;
    }).sort((a, b) => {
      if (dateMode === 'scheduled') {
        const aTime = a.scheduled_at ? Date.parse(a.scheduled_at) : Date.parse(a.created_at);
        const bTime = b.scheduled_at ? Date.parse(b.scheduled_at) : Date.parse(b.created_at);
        return bTime - aTime;
      }
      return Date.parse(b.created_at) - Date.parse(a.created_at);
    });
  }, [eligible, search, modalityFilter, statusFilter, dateMode]);

  const groups = useMemo(() => {
    const map = new Map<string, RadiologyOrder[]>();
    filtered.forEach((order) => {
      const key = dateKey(dateMode === 'scheduled' ? order.scheduled_at : order.created_at, order.created_at);
      map.set(key, [...(map.get(key) ?? []), order]);
    });
    return Array.from(map.entries()).sort(([a], [b]) => b.localeCompare(a));
  }, [filtered, dateMode]);

  async function updateExam(event: FormEvent<HTMLFormElement>, order: RadiologyOrder) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const status = String(form.get('status') ?? '');
    const report = String(form.get('report') ?? '').trim();
    if (status === 'completed' && report.length < 2) {
      setError(tx(locale, 'Saisissez le compte rendu avant de terminer l’examen.', 'أدخل التقرير النصي قبل إكمال الفحص.'));
      return;
    }
    setSavingId(order.id);
    setError('');
    setNotice('');
    try {
      const { error: requestError } = await requireSupabaseClient().rpc('update_radiology_order', {
        p_order_id: order.id,
        p_status: status,
        p_scheduled_at: null,
        p_report: report || null,
      });
      if (requestError) throw new Error(requestError.message);
      setNotice(tx(locale, 'Examen mis à jour.', 'تم تحديث الفحص.'));
      await loadExams();
    } catch (caught) {
      setError(caught instanceof Error
        ? caught.message
        : tx(locale, 'Impossible de mettre à jour l’examen.', 'تعذر تحديث الفحص.'));
    } finally {
      setSavingId('');
    }
  }

  function nextStatuses(order: RadiologyOrder) {
    if (order.status === 'accepted') return ['in_progress'];
    if (order.status === 'scheduled') return ['in_progress', 'canceled'];
    if (order.status === 'in_progress') return ['completed'];
    return [];
  }

  function ActionControls({ order }: { order: RadiologyOrder }) {
    const statuses = nextStatuses(order);
    if (!statuses.length) return null;
    return (
      <form onSubmit={(event) => void updateExam(event, order)} className="mt-4 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-[180px_1fr]">
        <label className="grid gap-2 text-xs font-extrabold text-slate-700">
          {tx(locale, 'Action', 'الإجراء')}
          <select name="status" defaultValue={statuses[0]} className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm">
            {statuses.map((status) => {
              const [fr, ar] = status === 'canceled'
                ? ['Annuler', 'إلغاء']
                : statusNames[status] ?? [status, status];
              return <option key={status} value={status}>{tx(locale, fr, ar)}</option>;
            })}
          </select>
        </label>
        {order.status === 'in_progress' && (
          <label className="grid gap-2 text-xs font-extrabold text-slate-700 sm:col-span-2">
            {tx(locale, 'Compte rendu textuel', 'التقرير النصي')}
            <textarea name="report" defaultValue={order.report ?? ''} maxLength={6000} rows={3} className="focus-ring rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm leading-6" />
          </label>
        )}
        {order.status !== 'in_progress' && <input type="hidden" name="report" value="" />}
        <button type="submit" disabled={savingId === order.id} className="focus-ring min-h-11 rounded-xl bg-brand-dark px-4 text-sm font-bold text-white hover:bg-brand-deep disabled:opacity-50 sm:col-span-2">
          {savingId === order.id
            ? tx(locale, 'Enregistrement…', 'جارٍ الحفظ…')
            : tx(locale, 'Appliquer', 'تطبيق')}
        </button>
      </form>
    );
  }

  return (
    <div dir={locale === 'ar' ? 'rtl' : 'ltr'} lang={locale} className="space-y-6">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-sky-800">
            {tx(locale, 'Gestion opérationnelle', 'الإدارة التشغيلية')}
          </p>
          <h1 className="mt-2 text-3xl font-black tracking-tight text-brand-deep">
            {tx(locale, 'Examens', 'الفحوصات')}
          </h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
            {tx(
              locale,
              'Examens acceptés, planifiés, en cours et terminés associés à votre centre.',
              'الفحوصات المقبولة والمجدولة والجارية والمكتملة المرتبطة بمركزك.',
            )}
          </p>
        </div>
        {!loading && !error && (
          <div className="rounded-xl border border-sky-100 bg-sky-50 px-4 py-2.5 text-sm font-extrabold text-brand-deep">
            {filtered.length} / {eligible.length} {tx(locale, 'examen(s)', 'فحص')}
          </div>
        )}
      </header>

      <div className="rounded-2xl border border-sky-100 bg-white p-4 shadow-[0_4px_18px_rgba(16,54,84,0.035)]">
        <div className="grid gap-3 md:grid-cols-4">
          <label className="grid gap-2 text-xs font-extrabold text-slate-600 md:col-span-2">
            {tx(locale, 'Rechercher', 'بحث')}
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tx(locale, 'Patient, code, modalité, région…', 'المريض، الرمز، نوع الفحص، المنطقة…')} className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-800" />
          </label>
          <label className="grid gap-2 text-xs font-extrabold text-slate-600">
            {tx(locale, 'Statut', 'الحالة')}
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm">
              <option value="all">{tx(locale, 'Tous', 'الكل')}</option>
              {eligibleStatuses.map((status) => {
                const [fr, ar] = statusNames[status];
                return <option key={status} value={status}>{tx(locale, fr, ar)}</option>;
              })}
            </select>
          </label>
          <label className="grid gap-2 text-xs font-extrabold text-slate-600">
            {tx(locale, 'Modalité', 'نوع الفحص')}
            <select value={modalityFilter} onChange={(event) => setModalityFilter(event.target.value)} className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm">
              <option value="all">{tx(locale, 'Toutes', 'الكل')}</option>
              {modalityOptions.map((modality) => {
                const [fr, ar] = modalityNames[modality] ?? [modality, modality];
                return <option key={modality} value={modality}>{tx(locale, fr, ar)}</option>;
              })}
            </select>
          </label>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          <span className="text-xs font-extrabold text-slate-500">{tx(locale, 'Regrouper par', 'التجميع حسب')}</span>
          <button type="button" aria-pressed={dateMode === 'scheduled'} onClick={() => setDateMode('scheduled')} className={`focus-ring min-h-9 rounded-lg border px-3 text-xs font-bold ${dateMode === 'scheduled' ? 'border-brand-dark bg-brand-dark text-white' : 'border-slate-200 bg-white text-slate-600'}`}>
            {tx(locale, 'Date de l’examen', 'موعد الفحص')}
          </button>
          <button type="button" aria-pressed={dateMode === 'received'} onClick={() => setDateMode('received')} className={`focus-ring min-h-9 rounded-lg border px-3 text-xs font-bold ${dateMode === 'received' ? 'border-brand-dark bg-brand-dark text-white' : 'border-slate-200 bg-white text-slate-600'}`}>
            {tx(locale, 'Date de demande', 'تاريخ الطلب')}
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950">
        {tx(locale, 'PACS et DICOM restent indisponibles. Les PDF et images s’ajoutent depuis la page des demandes.', 'PACS وDICOM غير متاحين حالياً. تُضاف ملفات PDF والصور من صفحة طلبات الفحوصات.')}
      </div>

      {notice && <p role="status" aria-live="polite" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900">{notice}</p>}
      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          <p className="font-semibold">{error}</p>
          {!loading && (
            <button type="button" onClick={() => void loadExams()} className="focus-ring mt-2 min-h-9 rounded-lg border border-rose-300 bg-white px-3 text-xs font-bold">
              {tx(locale, 'Réessayer', 'إعادة المحاولة')}
            </button>
          )}
        </div>
      )}

      {loading ? (
        <section role="status" aria-live="polite" className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm font-semibold text-slate-600">
          {tx(locale, 'Chargement des examens…', 'جارٍ تحميل الفحوصات…')}
        </section>
      ) : eligible.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <p className="text-base font-extrabold text-brand-deep">{tx(locale, 'Aucun examen actif', 'لا توجد فحوصات نشطة')}</p>
          <p className="mt-2 text-sm text-slate-500">{tx(locale, 'Les examens acceptés ou en cours apparaîtront ici.', 'ستظهر هنا الفحوصات المقبولة أو الجارية.')}</p>
        </section>
      ) : filtered.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <p className="text-base font-extrabold text-brand-deep">{tx(locale, 'Aucun résultat pour ces filtres', 'لا توجد نتائج لهذه عوامل التصفية')}</p>
          <button type="button" onClick={() => { setSearch(''); setModalityFilter('all'); setStatusFilter('all'); }} className="focus-ring mt-4 min-h-10 rounded-xl border border-slate-200 bg-white px-4 text-sm font-bold text-brand-deep hover:bg-sky-50">
            {tx(locale, 'Effacer les filtres', 'مسح عوامل التصفية')}
          </button>
        </section>
      ) : (
        <div className="space-y-5">
          {groups.map(([key, ordersInGroup]) => (
            <section key={key} aria-label={formatDateKey(key, locale)}>
              <div className="mb-3 flex items-center gap-3">
                <h2 className="text-sm font-black text-brand-deep">{formatDateKey(key, locale)}</h2>
                <span className="h-px flex-1 bg-slate-200" />
                <span className="text-xs font-bold text-slate-500">{ordersInGroup.length}</span>
              </div>

              <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white md:block">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-sm">
                    <thead className="bg-slate-50 text-start text-[11px] uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="px-4 py-3 text-start">{tx(locale, 'Examen', 'الفحص')}</th>
                        <th className="px-4 py-3 text-start">{tx(locale, 'Patient', 'المريض')}</th>
                        <th className="px-4 py-3 text-start">{tx(locale, 'Médecin', 'الطبيب')}</th>
                        <th className="px-4 py-3 text-start">{tx(locale, 'Date', 'التاريخ')}</th>
                        <th className="px-4 py-3 text-start">{tx(locale, 'Statut', 'الحالة')}</th>
                        <th className="px-4 py-3 text-start">{tx(locale, 'Action', 'الإجراء')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ordersInGroup.map((order) => {
                        const [modalityFr, modalityAr] = modalityNames[order.modality] ?? [order.modality, order.modality];
                        return (
                          <tr key={order.id} className="align-top border-t border-slate-100">
                            <td className="px-4 py-4">
                              <p className="font-black text-brand-deep">{tx(locale, modalityFr, modalityAr)}</p>
                              <p className="mt-1 text-xs text-slate-600">{order.body_region}</p>
                              <p className="mt-2 max-w-xs whitespace-pre-wrap text-xs leading-5 text-slate-500">{order.indication}</p>
                            </td>
                            <td className="px-4 py-4">
                              <p className="font-bold text-slate-800">{order.patient_name}</p>
                              <p dir="ltr" className="mt-1 text-xs text-slate-500">{order.patient_code}</p>
                            </td>
                            <td className="px-4 py-4 text-slate-700">{order.doctor_name}</td>
                            <td className="px-4 py-4 text-xs text-slate-600">
                              <p>{formatDate(order.scheduled_at, locale)}</p>
                              {order.scheduled_duration_minutes && <p className="mt-1 font-bold text-sky-800">{order.scheduled_duration_minutes} {tx(locale, 'min', 'دقيقة')}</p>}
                            </td>
                            <td className="px-4 py-4"><StatusBadge status={order.status} locale={locale} /></td>
                            <td className="min-w-[220px] px-4 py-4">
                              {order.report && <p className="mb-3 whitespace-pre-wrap text-xs leading-5 text-slate-600">{order.report}</p>}
                              <ActionControls order={order} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="grid gap-3 md:hidden">
                {ordersInGroup.map((order) => {
                  const [modalityFr, modalityAr] = modalityNames[order.modality] ?? [order.modality, order.modality];
                  return (
                    <article key={order.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_4px_18px_rgba(16,54,84,0.035)]">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="font-black text-brand-deep">{tx(locale, modalityFr, modalityAr)} · {order.body_region}</p>
                          <p className="mt-1 text-sm font-bold text-slate-700">{order.patient_name} <span dir="ltr" className="text-xs text-slate-500">· {order.patient_code}</span></p>
                        </div>
                        <StatusBadge status={order.status} locale={locale} />
                      </div>
                      <p className="mt-3 text-xs leading-5 text-slate-600">{tx(locale, 'Médecin', 'الطبيب')}: {order.doctor_name}</p>
                      <p className="mt-2 text-xs text-slate-600">{formatDate(order.scheduled_at, locale)}</p>
                      {order.scheduled_duration_minutes && <p className="mt-1 text-xs font-bold text-sky-800">{order.scheduled_duration_minutes} {tx(locale, 'min', 'دقيقة')}</p>}
                      <p className="mt-3 whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600">{order.indication}</p>
                      {order.report && <p className="mt-3 whitespace-pre-wrap rounded-xl border border-emerald-100 bg-emerald-50 p-3 text-xs leading-5 text-slate-700">{order.report}</p>}
                      <ActionControls order={order} />
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
