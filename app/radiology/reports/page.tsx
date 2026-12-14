'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { requireSupabaseClient } from '@/lib/supabase';
import { tx, useRadiologyWorkspace, type RadiologyLocale } from '../workspace';

type RadiologyReportOrder = {
  id: string;
  patient_name: string;
  patient_code: string;
  doctor_name: string;
  modality: string;
  body_region: string;
  indication: string;
  status: 'completed' | 'reviewed';
  report: string | null;
  created_at: string;
  scheduled_at: string | null;
};

const modalityNames: Record<string, [string, string]> = {
  radiography: ['Radiographie', 'أشعة سينية'],
  ultrasound: ['Échographie', 'إيكوغرافي'],
  ct: ['Scanner', 'سكانير'],
  mri: ['IRM', 'رنين مغناطيسي'],
  mammography: ['Mammographie', 'تصوير الثدي'],
  other: ['Autre', 'أخرى'],
};

function algiersDateKey(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'date-inconnue';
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
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) {
    return tx(locale, 'Date non disponible', 'التاريخ غير متاح');
  }
  const [year, month, day] = key.split('-').map(Number);
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-DZ-u-nu-latn' : 'ar-DZ-u-nu-latn', {
    timeZone: 'Africa/Algiers',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

function formatTimestamp(value: string, locale: RadiologyLocale) {
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-DZ-u-nu-latn' : 'ar-DZ-u-nu-latn', {
    timeZone: 'Africa/Algiers',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

export default function RadiologyReportsPage() {
  const workspace = useRadiologyWorkspace();
  const { locale } = workspace;
  const [orders, setOrders] = useState<RadiologyReportOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'completed' | 'reviewed'>('all');
  const [selected, setSelected] = useState<RadiologyReportOrder | null>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const dialogTriggerRef = useRef<HTMLElement | null>(null);

  async function loadReports() {
    setLoading(true);
    setError('');
    try {
      const { data, error: requestError } = await requireSupabaseClient()
        .rpc('get_radiology_center_orders');
      if (requestError) throw new Error(requestError.message);
      const centerOrders = Array.isArray(data) ? data as RadiologyReportOrder[] : [];
      setOrders(centerOrders.filter((order) =>
        (order.status === 'completed' || order.status === 'reviewed')
        && typeof order.report === 'string'
        && order.report.trim().length > 0,
      ));
    } catch (caught) {
      setOrders([]);
      setError(caught instanceof Error
        ? caught.message
        : tx(locale, 'Impossible de charger les comptes rendus.', 'تعذر تحميل التقارير.'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (workspace.profile) void loadReports();
  }, [workspace.profile]);

  useEffect(() => {
    if (!selected) return;
    const trigger = dialogTriggerRef.current;
    const dialog = dialogRef.current;
    dialog?.querySelector<HTMLElement>('button:not([disabled]), [tabindex]:not([tabindex="-1"])')?.focus();

    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setSelected(null);
        return;
      }
      if (event.key !== 'Tab' || !dialog) return;
      const focusable = dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      );
      if (!focusable.length) return;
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

    dialog?.addEventListener('keydown', handleKeyDown as unknown as EventListener);
    return () => {
      dialog?.removeEventListener('keydown', handleKeyDown as unknown as EventListener);
      trigger?.focus();
    };
  }, [selected]);

  const filtered = useMemo(() => {
    const needle = search.trim().normalize('NFKC').toLocaleLowerCase();
    return orders.filter((order) => {
      const [modalityFr, modalityAr] = modalityNames[order.modality] ?? [order.modality, order.modality];
      const matchesSearch = !needle || [
        order.patient_name,
        order.patient_code,
        order.doctor_name,
        order.modality,
        modalityFr,
        modalityAr,
        order.body_region,
        order.report,
      ].some((value) => String(value ?? '').normalize('NFKC').toLocaleLowerCase().includes(needle));
      const matchesStatus = statusFilter === 'all' || order.status === statusFilter;
      return matchesSearch && matchesStatus;
    }).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }, [orders, search, statusFilter]);

  const groups = useMemo(() => {
    const map = new Map<string, RadiologyReportOrder[]>();
    filtered.forEach((order) => {
      const key = algiersDateKey(order.created_at);
      map.set(key, [...(map.get(key) ?? []), order]);
    });
    return Array.from(map.entries()).sort(([a], [b]) => b.localeCompare(a));
  }, [filtered]);

  function openReport(order: RadiologyReportOrder, trigger: HTMLElement) {
    dialogTriggerRef.current = trigger;
    setSelected(order);
  }

  function closeReport() {
    setSelected(null);
  }

  function printReport() {
    if (!selected) return;
    document.body.classList.add('radiology-report-printing');
    window.addEventListener('afterprint', () => {
      document.body.classList.remove('radiology-report-printing');
    }, { once: true });
    window.print();
  }

  return (
    <div dir={locale === 'ar' ? 'rtl' : 'ltr'} lang={locale}>
      <style>{`
        @media print {
          body.radiology-report-printing .radiology-report-print { display: block !important; }
          body.radiology-report-printing > * { visibility: hidden !important; }
          body.radiology-report-printing .radiology-report-print { visibility: visible !important; }
          body.radiology-report-printing .radiology-report-print {
            position: absolute; inset: 0; width: 100%; min-height: 100vh;
            margin: 0; padding: 16mm 18mm; border: 0; border-radius: 0;
            background: #fff; color: #0f172a; box-shadow: none;
          }
          body.radiology-report-printing .radiology-report-print * { visibility: visible !important; }
          body.radiology-report-printing .no-print { display: none !important; }
          body.radiology-report-printing .radiology-report-body { white-space: pre-wrap; break-inside: avoid; }
        }
      `}</style>

      <header className="mb-6">
        <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-sky-800">
          {tx(locale, 'Archivage clinique', 'الأرشيف السريري')}
        </p>
        <h1 className="mt-2 text-3xl font-black tracking-tight text-brand-deep">
          {tx(locale, 'Comptes rendus', 'التقارير')}
        </h1>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
          {tx(
            locale,
            'Retrouvez les résultats textuels terminés ou déjà revus par le médecin.',
            'استعرض النتائج النصية المكتملة أو التي راجعها الطبيب.',
          )}
        </p>
      </header>

      {error && (
        <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900" role="alert">
          <p className="font-semibold">{error}</p>
          {!loading && (
            <button type="button" onClick={() => void loadReports()} className="focus-ring mt-2 min-h-9 rounded-lg border border-rose-300 bg-white px-3 text-xs font-bold">
              {tx(locale, 'Recharger les comptes rendus', 'إعادة تحميل التقارير')}
            </button>
          )}
        </div>
      )}

      <section className="mb-5 grid gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_4px_18px_rgba(16,54,84,0.035)] lg:grid-cols-[minmax(0,1fr)_220px]">
        <label className="grid gap-2 text-xs font-extrabold text-slate-700">
          {tx(locale, 'Rechercher', 'بحث')}
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={tx(locale, 'Patient, code, médecin, examen, région ou texte…', 'المريض، الرمز، الطبيب، الفحص، المنطقة أو نص التقرير…')}
            className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm font-medium text-slate-800"
          />
        </label>
        <label className="grid gap-2 text-xs font-extrabold text-slate-700">
          {tx(locale, 'Statut', 'الحالة')}
          <select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as 'all' | 'completed' | 'reviewed')}
            className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm"
          >
            <option value="all">{tx(locale, 'Tous', 'الكل')}</option>
            <option value="completed">{tx(locale, 'Terminé', 'مكتمل')}</option>
            <option value="reviewed">{tx(locale, 'Revu par le médecin', 'راجعه الطبيب')}</option>
          </select>
        </label>
      </section>

      {loading ? (
        <section role="status" aria-live="polite" className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm font-semibold text-slate-600">
          {tx(locale, 'Chargement des comptes rendus…', 'جارٍ تحميل التقارير…')}
        </section>
      ) : orders.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <p className="text-base font-extrabold text-brand-deep">
            {tx(locale, 'Aucun compte rendu textuel disponible', 'لا توجد أي تقارير نصية متاحة')}
          </p>
          <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-slate-500">
            {tx(
              locale,
              'Les comptes rendus terminés ou revus apparaîtront ici dès qu’un texte sera enregistré.',
              'ستظهر هنا التقارير المكتملة أو المراجعة من الطبيب فور تسجيل نص التقرير.',
            )}
          </p>
        </section>
      ) : filtered.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <p className="text-base font-extrabold text-brand-deep">
            {tx(locale, 'Aucun résultat pour ces filtres', 'لا توجد نتائج لهذه عوامل التصفية')}
          </p>
        </section>
      ) : (
        <div className="grid gap-6">
          {groups.map(([key, group]) => (
            <section key={key} aria-label={formatDateKey(key, locale)}>
              <div className="mb-3 flex items-center gap-3">
                <h2 className="text-sm font-black text-brand-deep">{formatDateKey(key, locale)}</h2>
                <span className="h-px flex-1 bg-slate-200" />
                <span className="text-xs font-bold text-slate-500">{group.length}</span>
              </div>
              <div className="grid gap-3">
                {group.map((order) => {
                  const [modalityFr, modalityAr] = modalityNames[order.modality] ?? [order.modality, order.modality];
                  return (
                    <article key={order.id} className="group rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_4px_18px_rgba(16,54,84,0.035)] transition hover:border-sky-200 hover:shadow-[0_8px_24px_rgba(16,54,84,0.07)]">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-extrabold uppercase tracking-[0.12em] text-sky-700">
                            {tx(locale, modalityFr, modalityAr)}
                          </p>
                          <h3 className="mt-1 text-lg font-black text-brand-deep">
                            {order.body_region}
                          </h3>
                          <p className="mt-2 text-sm text-slate-600">
                            {tx(locale, 'Patient', 'المريض')} : {order.patient_name}
                            <span dir="ltr" className="ms-2 font-bold text-slate-500">{order.patient_code}</span>
                          </p>
                          <p className="mt-1 text-sm text-slate-600">
                            {tx(locale, 'Médecin', 'الطبيب')} : {order.doctor_name}
                          </p>
                        </div>
                        <span className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-extrabold ${
                          order.status === 'reviewed'
                            ? 'border-slate-300 bg-slate-100 text-slate-700'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        }`}>
                          {order.status === 'reviewed'
                            ? tx(locale, 'Revu par le médecin', 'راجعه الطبيب')
                            : tx(locale, 'Terminé', 'مكتمل')}
                        </span>
                      </div>
                      <p className="mt-4 line-clamp-3 whitespace-pre-wrap rounded-xl bg-slate-50 p-4 text-sm leading-7 text-slate-700">
                        {order.report}
                      </p>
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                        <time className="text-xs font-semibold text-slate-500" dateTime={order.created_at}>
                          {formatTimestamp(order.created_at, locale)}
                        </time>
                        <button
                          type="button"
                          onClick={(event) => openReport(order, event.currentTarget)}
                          className="focus-ring min-h-10 rounded-xl border border-sky-200 bg-sky-50 px-4 text-xs font-black text-brand-deep transition hover:border-sky-300 hover:bg-sky-100"
                        >
                          {tx(locale, 'Afficher le rapport', 'عرض التقرير')}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {selected && (
        <div className="no-print fixed inset-0 z-[70] grid place-items-center bg-slate-950/45 p-3 backdrop-blur-[2px] sm:p-6" role="presentation">
          <section
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="radiology-report-title"
            className="max-h-[calc(100vh-24px)] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white shadow-2xl"
          >
            <header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-slate-200 bg-white px-5 py-4 sm:px-7">
              <div>
                <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-sky-700">
                  {tx(locale, 'Compte rendu textuel', 'تقرير نصي')}
                </p>
                <h2 id="radiology-report-title" className="mt-1 text-xl font-black text-brand-deep">
                  {selected.body_region}
                </h2>
              </div>
              <button type="button" onClick={closeReport} aria-label={tx(locale, 'Fermer', 'إغلاق')} className="focus-ring grid h-10 w-10 shrink-0 place-items-center rounded-xl text-slate-500 hover:bg-slate-100">
                <span aria-hidden="true" className="text-2xl leading-none">×</span>
              </button>
            </header>

            <div className="grid gap-5 px-5 py-5 sm:px-7">
              <dl className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2">
                <div>
                  <dt className="text-xs font-bold text-slate-500">{tx(locale, 'Patient', 'المريض')}</dt>
                  <dd className="mt-1 font-black text-brand-deep">{selected.patient_name}</dd>
                  <dd className="mt-0.5 text-sm font-bold text-slate-600" dir="ltr">{selected.patient_code}</dd>
                </div>
                <div>
                  <dt className="text-xs font-bold text-slate-500">{tx(locale, 'Médecin prescripteur', 'الطبيب الموصي')}</dt>
                  <dd className="mt-1 font-black text-brand-deep">{selected.doctor_name}</dd>
                </div>
                <div>
                  <dt className="text-xs font-bold text-slate-500">{tx(locale, 'Examen', 'الفحص')}</dt>
                  <dd className="mt-1 text-sm font-bold text-slate-700">
                    {tx(locale, modalityNames[selected.modality]?.[0] ?? selected.modality, modalityNames[selected.modality]?.[1] ?? selected.modality)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-bold text-slate-500">{tx(locale, 'Date', 'التاريخ')}</dt>
                  <dd className="mt-1 text-sm font-bold text-slate-700">{formatTimestamp(selected.created_at, locale)}</dd>
                </div>
              </dl>
              <article className="radiology-report-body whitespace-pre-wrap text-[15px] leading-8 text-slate-800">
                {selected.report}
              </article>
              <button type="button" onClick={printReport} className="no-print focus-ring min-h-11 rounded-xl bg-brand-dark px-5 text-sm font-black text-white hover:bg-brand-deep">
                {tx(locale, 'Imprimer le compte rendu', 'طباعة التقرير')}
              </button>
            </div>
          </section>
        </div>
      )}

      {selected && (
        <section className="radiology-report-print hidden" aria-label={tx(locale, 'Compte rendu à imprimer', 'تقرير للطباعة')}>
          <header className="border-b border-slate-300 pb-5">
            <p className="text-sm font-bold">Doctor DZ · Radiologie</p>
            <h2 className="mt-3 text-2xl font-black">{selected.body_region}</h2>
          </header>
          <dl className="mt-5 grid grid-cols-2 gap-4 text-sm">
            <div><dt className="font-bold text-slate-500">{tx(locale, 'Patient', 'المريض')}</dt><dd className="mt-1 font-black">{selected.patient_name} · {selected.patient_code}</dd></div>
            <div><dt className="font-bold text-slate-500">{tx(locale, 'Médecin prescripteur', 'الطبيب الموصي')}</dt><dd className="mt-1 font-black">{selected.doctor_name}</dd></div>
            <div><dt className="font-bold text-slate-500">{tx(locale, 'Examen', 'الفحص')}</dt><dd className="mt-1">{tx(locale, modalityNames[selected.modality]?.[0] ?? selected.modality, modalityNames[selected.modality]?.[1] ?? selected.modality)}</dd></div>
            <div><dt className="font-bold text-slate-500">{tx(locale, 'Date', 'التاريخ')}</dt><dd className="mt-1">{formatTimestamp(selected.created_at, locale)}</dd></div>
          </dl>
          <article className="radiology-report-body mt-8 whitespace-pre-wrap text-[12pt] leading-[1.8]">
            {selected.report}
          </article>
        </section>
      )}
    </div>
  );
}
