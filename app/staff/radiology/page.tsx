'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Notice, PageFrame, SignInPrompt, useVerifiedProfile } from '@/app/phase2-ui';
import { requireSupabaseClient } from '@/lib/supabase';

type RadiologyStaffOrder = {
  id: string;
  center_id: string;
  patient_name: string | null;
  patient_code: string | null;
  doctor_name: string | null;
  modality: string;
  body_region: string;
  indication: string;
  priority: 'normal' | 'urgent';
  status: 'scheduled' | 'in_progress';
  scheduled_at: string | null;
  scheduled_duration_minutes: number | null;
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

export default function RadiologyStaffWorkspacePage() {
  const auth = useVerifiedProfile('radiology_staff');
  const [locale, setLocale] = useState<'fr' | 'ar'>('ar');
  const [orders, setOrders] = useState<RadiologyStaffOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadOrders() {
    setLoading(true);
    setError('');
    try {
      const { data, error: requestError } = await requireSupabaseClient().rpc('get_radiology_staff_orders');
      if (requestError) throw new Error(requestError.message);
      setOrders(Array.isArray(data) ? data as RadiologyStaffOrder[] : []);
    } catch (caught) {
      setError(caught instanceof Error
        ? caught.message
        : tx('Impossible de charger les demandes radiologie.', 'تعذر تحميل طلبات الأشعة.'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (auth.profile) void loadOrders();
  }, [auth.profile]);

  async function updateOrder(event: FormEvent<HTMLFormElement>, order: RadiologyStaffOrder) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const status = String(form.get('status') ?? '');
    const report = String(form.get('report') ?? '');
    if (status === 'completed' && report.trim().length < 2) {
      setError(tx('Saisissez le compte rendu avant de terminer l’examen.', 'أدخل نص تقرير الأشعة قبل إكمال الطلب.'));
      return;
    }
    setBusyId(order.id);
    setError('');
    setNotice('');
    try {
      const { error: requestError } = await requireSupabaseClient().rpc('update_radiology_staff_order', {
        p_order_id: order.id,
        p_status: status,
        p_report: status === 'completed' ? report.trim() : null,
      });
      if (requestError) throw new Error(requestError.message);
      setNotice(status === 'completed'
        ? tx('Examen terminé et compte rendu enregistré.', 'تم إكمال الفحص وحفظ التقرير النصي.')
        : status === 'canceled'
          ? tx('Examen programmé annulé.', 'تم إلغاء الفحص المجدول.')
          : tx('Examen d’imagerie démarré.', 'تم بدء فحص الأشعة.'));
      await loadOrders();
    } catch (caught) {
      setError(caught instanceof Error
        ? caught.message
        : tx('Impossible de mettre à jour la demande radiologie.', 'تعذر تحديث طلب الأشعة.'));
    } finally {
      setBusyId('');
    }
  }

  function tx(fr: string, ar: string) {
    return locale === 'ar' ? ar : fr;
  }

  return (
    <PageFrame active="radiology_staff" navActive="radiology_staff">
      {auth.loading && <Notice kind="info">{tx('Vérification de la permission du collaborateur…', 'جارٍ التحقق من صلاحية موظف الأشعة…')}</Notice>}
      {!auth.loading && !auth.user && <SignInPrompt message={tx('Connectez-vous via le lien d’invitation du centre de radiologie.', 'سجّل الدخول من خلال رابط دعوة مركز الأشعة.')} />}
      {(auth.error || error) && <Notice kind={error ? 'error' : 'info'}>{error || auth.error}</Notice>}
      {auth.profile && (
        <main dir={locale === 'ar' ? 'rtl' : 'ltr'} className="mx-auto max-w-5xl">
          <header className="mb-7">
            <div className="flex gap-2">
              <button type="button" aria-pressed={locale === 'fr'} onClick={() => setLocale('fr')} className={`min-h-9 rounded-lg border px-3 text-xs font-bold ${locale === 'fr' ? 'border-brand-dark bg-brand-dark text-white' : 'border-slate-200 bg-white text-slate-700'}`}>FR</button>
              <button type="button" aria-pressed={locale === 'ar'} onClick={() => setLocale('ar')} className={`min-h-9 rounded-lg border px-3 text-xs font-bold ${locale === 'ar' ? 'border-brand-dark bg-brand-dark text-white' : 'border-slate-200 bg-white text-slate-700'}`}>العربية</button>
            </div>
            <p className="kicker mt-5">{tx('Espace d’exécution radiologie', 'مساحة تنفيذ الأشعة')}</p>
            <h1 className="mt-3 text-3xl font-black text-brand-deep">{tx('Demandes du centre de radiologie', 'طلبات مركز الأشعة')}</h1>
            <p className="mt-2 max-w-3xl leading-7 text-slate-600">
              {tx(
                'Cette espace affiche uniquement les demandes programmées ou en cours du centre. Vous pouvez démarrer, compléter avec un compte rendu textuel ou annuler un rendez-vous programmé.',
                'تعرض هذه المساحة الطلبات المجدولة وقيد الإنجاز للمركز فقط. يمكن بدء الفحص أو إكماله بتقرير نصي أو إلغاء موعد مجدول.',
              )}
            </p>
          </header>

          {notice && <p role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900">{notice}</p>}

          {loading ? (
            <Notice kind="info">{tx('Chargement des demandes…', 'جارٍ تحميل طلبات الأشعة…')}</Notice>
          ) : orders.length === 0 ? (
            <section className="soft-card rounded-3xl p-8 text-center">
              <p className="text-base font-extrabold text-brand-deep">{tx('Aucun travail programmé ou en cours', 'لا توجد أعمال مجدولة أو قيد الإنجاز')}</p>
              <p className="mt-2 text-sm text-slate-500">{tx('Seules les demandes autorisées de votre centre apparaîtront ici.', 'ستظهر طلبات مركزك المصرح بها فقط.')}</p>
            </section>
          ) : (
            <section className="grid gap-4" aria-label="طلبات الأشعة الصالحة للتنفيذ">
              {orders.map((order) => {
                const [modalityFr, modalityAr] = modalityNames[order.modality] ?? [order.modality, order.modality];
                const allowedStatuses = order.status === 'scheduled'
                  ? ['in_progress', 'canceled']
                  : ['completed'];
                return (
                  <article key={order.id} className="soft-card rounded-2xl p-5 sm:p-6">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 className="text-lg font-black text-brand-deep">{tx(modalityFr, modalityAr)} · {order.body_region}</h2>
                        <p className="mt-2 text-sm text-slate-600">
                          {tx('Patient', 'المريض')}: {order.patient_name ?? tx('Patient', 'مريض')} <span dir="ltr">· {order.patient_code ?? '—'}</span>
                        </p>
                        <p className="mt-1 text-sm text-slate-600">
                          {tx('Médecin', 'الطبيب')}: {order.doctor_name ?? '—'} · {order.priority === 'urgent' ? tx('Urgent', 'عاجل') : tx('Normal', 'عادي')}
                        </p>
                        {order.scheduled_at && (
                          <p className="mt-2 text-xs text-slate-500">
                            {tx('Date de l’examen', 'موعد الفحص')}: {new Date(order.scheduled_at).toLocaleString(locale === 'fr' ? 'fr-DZ-u-nu-latn' : 'ar-DZ-u-nu-latn')} · {order.scheduled_duration_minutes ?? '—'} {tx('min', 'دقيقة')}
                          </p>
                        )}
                      </div>
                      <span className={`rounded-full border px-3 py-1 text-xs font-extrabold ${order.status === 'in_progress' ? 'border-teal-200 bg-teal-50 text-teal-900' : 'border-sky-200 bg-sky-50 text-sky-900'}`}>
                        {order.status === 'in_progress' ? tx('En cours', 'قيد الإنجاز') : tx('Programmé', 'مجدول')}
                      </span>
                    </div>
                    <p className="mt-4 whitespace-pre-wrap rounded-xl bg-slate-50 p-4 text-sm leading-7 text-slate-700">{order.indication}</p>

                    <form onSubmit={(event) => void updateOrder(event, order)} className="mt-5 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2">
                      <label className="grid gap-2 text-sm font-bold text-slate-700">
                        {tx('Action', 'الإجراء')}
                        <select name="status" defaultValue={allowedStatuses[0]} className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-white px-3">
                          {allowedStatuses.map((status) => (
                            <option key={status} value={status}>
                              {status === 'in_progress'
                                ? tx('Démarrer l’examen', 'بدء الفحص')
                                : status === 'completed'
                                  ? tx('Terminer l’examen', 'إكمال الفحص')
                                  : tx('Annuler le rendez-vous', 'إلغاء الموعد')}
                            </option>
                          ))}
                        </select>
                      </label>
                      {order.status === 'in_progress' && (
                        <label className="grid gap-2 text-sm font-bold text-slate-700 sm:col-span-2">
                          {tx('Compte rendu radiologique textuel (obligatoire pour terminer)', 'تقرير الأشعة النصي (إلزامي عند الإكمال)')}
                          <textarea name="report" required minLength={2} maxLength={6000} rows={5}
                            className="focus-ring rounded-xl border border-slate-200 bg-white px-3 py-2 leading-6" />
                        </label>
                      )}
                      <button type="submit" disabled={busyId === order.id}
                        className="focus-ring min-h-11 rounded-xl bg-brand-dark px-5 font-bold text-white disabled:cursor-not-allowed disabled:opacity-50 sm:col-span-2">
                        {busyId === order.id
                          ? tx('Enregistrement…', 'جارٍ الحفظ…')
                          : tx('Mettre à jour la demande', 'تحديث طلب الأشعة')}
                      </button>
                    </form>
                  </article>
                );
              })}
            </section>
          )}

          {!loading && (
            <button type="button" onClick={() => void loadOrders()} className="focus-ring mt-5 min-h-10 rounded-xl border border-slate-200 px-4 text-sm font-bold text-brand-deep">
              {tx('Recharger', 'إعادة التحميل')}
            </button>
          )}
        </main>
      )}
    </PageFrame>
  );
}
