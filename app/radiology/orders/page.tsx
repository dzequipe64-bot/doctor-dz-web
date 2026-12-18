'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { RadiologyAttachments, useRadiologyAttachments, type RadiologyAttachment } from '@/app/components/radiology-attachments';
import { requireSupabaseClient } from '@/lib/supabase';
import { tx, useRadiologyWorkspace, type RadiologyLocale } from '../workspace';
import { ClinicExamOrders } from '@/app/components/clinic-exam-orders';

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
  requested: ['Nouvelle demande', 'طلب جديد'],
  accepted: ['Acceptée', 'مقبول'],
  scheduled: ['Planifiée', 'موعد محدد'],
  in_progress: ['En cours', 'قيد الإنجاز'],
  completed: ['Terminée', 'مكتمل'],
  rejected: ['Refusée', 'مرفوض'],
  canceled: ['Annulée', 'ملغى'],
  reviewed: ['Vue par le médecin', 'راجعه الطبيب'],
};

function OrderStatus({ status, locale }: { status: string; locale: RadiologyLocale }) {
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
    <span className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-extrabold ${tones[status] ?? 'border-slate-200 bg-slate-100 text-slate-700'}`}>
      {tx(locale, fr, ar)}
    </span>
  );
}

function OrderCard({
  order,
  locale,
  saving,
  files,
  onFilesChange,
  onSubmit,
}: {
  order: RadiologyOrder;
  locale: RadiologyLocale;
  saving: boolean;
  files: RadiologyAttachment[];
  onFilesChange: () => Promise<void>;
  onSubmit: (event: FormEvent<HTMLFormElement>, order: RadiologyOrder) => void;
}) {
  const nextStatuses = order.status === 'requested' ? ['accepted', 'rejected']
    : order.status === 'accepted' ? ['in_progress']
      : order.status === 'scheduled' ? ['in_progress', 'canceled']
      : order.status === 'in_progress' ? ['completed'] : [];
  const [modalityFr, modalityAr] = modalityNames[order.modality] ?? [order.modality, order.modality];

  return (
    <article className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_4px_18px_rgba(16,54,84,0.035)] sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-black text-brand-deep">
            {tx(locale, modalityFr, modalityAr)} · {order.body_region}
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            {tx(locale, 'Patient', 'المريض')}: {order.patient_name}
            <span dir="ltr"> · {order.patient_code}</span>
          </p>
          <p className="mt-1 text-sm text-slate-600">
            {tx(locale, 'Médecin', 'الطبيب')}: {order.doctor_name} ·{' '}
            {order.priority === 'urgent' ? tx(locale, 'Urgent', 'عاجل') : tx(locale, 'Normal', 'عادي')}
          </p>
          <p className="mt-2 text-xs text-slate-500">
            {tx(locale, 'Reçue', 'تاريخ الطلب')}:{' '}
            {new Intl.DateTimeFormat(locale === 'fr' ? 'fr-DZ-u-nu-latn' : 'ar-DZ-u-nu-latn', {
              dateStyle: 'medium',
              timeStyle: 'short',
            }).format(new Date(order.created_at))}
          </p>
        </div>
        <OrderStatus status={order.status} locale={locale} />
      </div>

      <p className="mt-4 whitespace-pre-wrap rounded-xl bg-slate-50 p-4 text-sm leading-7 text-slate-700">
        {order.indication}
      </p>
      {order.scheduled_at && (
        <div className="mt-3 flex flex-wrap gap-2 text-sm text-slate-600">
          <p>
            {tx(locale, 'Date de l’examen', 'موعد الفحص')}:{' '}
            {new Intl.DateTimeFormat(locale === 'fr' ? 'fr-DZ-u-nu-latn' : 'ar-DZ-u-nu-latn', {
              dateStyle: 'medium',
              timeStyle: 'short',
              timeZone: 'Africa/Algiers',
            }).format(new Date(order.scheduled_at))}
          </p>
          {order.scheduled_duration_minutes ? (
            <span className="rounded-full bg-sky-50 px-2.5 py-1 text-xs font-bold text-sky-800">
              {order.scheduled_duration_minutes} {tx(locale, 'min', 'دقيقة')}
            </span>
          ) : (
            <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-900">
              {tx(locale, 'Durée inconnue', 'المدة غير معروفة')}
            </span>
          )}
        </div>
      )}
      {order.report && (
        <div className="mt-3 rounded-xl border border-emerald-100 bg-emerald-50 p-4">
          <strong className="text-sm">{tx(locale, 'Compte rendu textuel', 'التقرير النصي')}</strong>
          <p className="mt-1 whitespace-pre-wrap text-sm leading-7">{order.report}</p>
        </div>
      )}
      <RadiologyAttachments
        orderId={order.id}
        files={files}
        canEdit={order.status === 'in_progress' || order.status === 'completed'}
        onChange={onFilesChange}
        translate={(fr, ar) => tx(locale, fr, ar)}
      />
      {nextStatuses.length > 0 && (
        <form onSubmit={(event) => onSubmit(event, order)} className="mt-5 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2">
          <label className="grid gap-2 text-sm font-bold text-slate-700">
            {tx(locale, 'Action à appliquer', 'الإجراء')}
            <select name="status" defaultValue={nextStatuses[0]} className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-white px-3">
              {nextStatuses.map((status) => {
                const [fr, ar] = statusNames[status] ?? [status, status];
                return <option key={status} value={status}>{tx(locale, fr, ar)}</option>;
              })}
            </select>
          </label>
          <label className="grid gap-2 text-sm font-bold text-slate-700 sm:col-span-2">
            {tx(locale, 'Compte rendu textuel (obligatoire pour terminer)', 'تقرير نصي (إلزامي عند الإكمال)')}
            <textarea name="report" maxLength={6000} rows={4} className="focus-ring rounded-xl border border-slate-200 bg-white px-3 py-2 leading-6" />
          </label>
          <button
            type="submit"
            disabled={saving}
            className="focus-ring min-h-11 rounded-xl bg-brand-dark px-5 font-bold text-white transition hover:bg-brand-deep disabled:cursor-not-allowed disabled:opacity-50 sm:col-span-2"
          >
            {saving ? tx(locale, 'Enregistrement…', 'جارٍ الحفظ…') : tx(locale, 'Enregistrer la mise à jour', 'حفظ تحديث الطلب')}
          </button>
        </form>
      )}
    </article>
  );
}

export default function RadiologyOrdersPage() {
  const workspace = useRadiologyWorkspace();
  const { locale } = workspace;
  const [orders, setOrders] = useState<RadiologyOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const { attachments, reload: reloadAttachments } = useRadiologyAttachments(Boolean(workspace.profile));

  async function loadOrders() {
    setLoading(true);
    setError('');
    try {
      const { data, error: requestError } = await requireSupabaseClient().rpc('get_radiology_center_orders');
      if (requestError) throw new Error(requestError.message);
      setOrders(Array.isArray(data) ? data as RadiologyOrder[] : []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : tx(locale, 'Impossible de charger les demandes.', 'تعذر تحميل طلبات الأشعة.'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (workspace.profile) void loadOrders();
  }, [workspace.profile]);

  async function updateOrder(event: FormEvent<HTMLFormElement>, order: RadiologyOrder) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const status = String(form.get('status') ?? '');
    const report = String(form.get('report') ?? '');
    if (status === 'completed' && report.trim().length < 2) {
      setError(tx(locale, 'Saisissez le compte rendu avant de terminer la demande.', 'أدخل نص تقرير الأشعة قبل إكمال الطلب.'));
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
        p_report: report.trim() || null,
      });
      if (requestError) throw new Error(requestError.message);
      setNotice(tx(locale, 'Demande mise à jour.', 'تم تحديث طلب الأشعة.'));
      await loadOrders();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : tx(locale, 'Impossible de mettre à jour la demande.', 'تعذر تحديث طلب الأشعة.'));
    } finally {
      setSavingId('');
    }
  }

  return (
    <div dir={locale === 'ar' ? 'rtl' : 'ltr'} lang={locale}>
      <header className="mb-6">
        <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-sky-800">
          {tx(locale, 'Flux opérationnel', 'سير العمل')}
        </p>
        <h1 className="mt-2 text-3xl font-black tracking-tight text-brand-deep">
          {tx(locale, 'Demandes d’examen', 'طلبات الفحوصات')}
        </h1>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
          {tx(locale, 'Seules les demandes autorisées par le patient et attribuées à votre centre sont affichées. Les autres informations du dossier médical restent masquées.', 'تظهر فقط الطلبات المصرح بها من المريض والمسندة إلى مركزك. تبقى بقية معلومات الملف الطبي مخفية.')}
        </p>
      </header>

      <div className="mb-5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
        {tx(locale, 'Vous pouvez joindre des PDF et des images (JPG, PNG) à une demande en cours ou terminée. Les fichiers DICOM ne sont pas encore pris en charge.', 'يمكنك إرفاق ملفات PDF وصور JPG وPNG بالطلب وهو قيد الإنجاز أو مكتمل. لا يدعم النظام بعد رفع ملفات DICOM.')}
      </div>
      {notice && <p role="status" aria-live="polite" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900">{notice}</p>}
      {error && (
        <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900" role="alert">
          <p className="font-semibold">{error}</p>
          {!loading && !savingId && (
            <button type="button" onClick={() => void loadOrders()} className="focus-ring mt-2 min-h-9 rounded-lg border border-rose-300 bg-white px-3 text-xs font-bold">
              {tx(locale, 'Recharger les demandes', 'إعادة تحميل الطلبات')}
            </button>
          )}
        </div>
      )}
      <ClinicExamOrders locale={locale} />

      {loading ? (
        <section role="status" aria-live="polite" className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm font-semibold text-slate-600">
          {tx(locale, 'Chargement des demandes…', 'جارٍ تحميل الطلبات…')}
        </section>
      ) : orders.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <p className="text-base font-extrabold text-brand-deep">{tx(locale, 'Aucune demande attribuée', 'لا توجد طلبات مسندة')}</p>
          <p className="mt-2 text-sm text-slate-500">{tx(locale, 'Les demandes autorisées et adressées à votre centre apparaîtront ici.', 'ستظهر هنا الطلبات المصرح بها والمسندة إلى مركزك.')}</p>
        </section>
      ) : (
        <section className="grid gap-4" aria-label={tx(locale, 'Demandes d’examen attribuées au centre', 'طلبات الفحوصات المسندة إلى المركز')} aria-busy={loading}>
          {orders.map((order) => (
            <OrderCard
              key={order.id}
              order={order}
              locale={locale}
              saving={savingId === order.id}
              files={attachments}
              onFilesChange={reloadAttachments}
              onSubmit={(event, currentOrder) => void updateOrder(event, currentOrder)}
            />
          ))}
        </section>
      )}
    </div>
  );
}
