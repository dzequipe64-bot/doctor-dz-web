'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { invokeFirebaseFunction, requireSupabaseClient } from '@/lib/supabase';
import { tx, useRadiologyWorkspace } from '../workspace';

type PacsConfiguration = {
  dicomweb_base_url: string | null;
  ae_title: string | null;
  status: 'not_configured' | 'configured' | 'test_failed' | 'connected';
  last_test_at: string | null;
  last_test_status: number | null;
  last_test_message: string | null;
};

export default function RadiologyPacsStatusPage() {
  const workspace = useRadiologyWorkspace();
  const { locale } = workspace;
  const direction = locale === 'ar' ? 'rtl' : 'ltr';
  const [configuration, setConfiguration] = useState<PacsConfiguration | null>(null);
  const [configurationLoaded, setConfigurationLoaded] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [aeTitle, setAeTitle] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function loadConfiguration() {
    setLoading(true);
    setConfigurationLoaded(false);
    setError('');
    try {
      const { data, error: requestError } = await requireSupabaseClient()
        .rpc('get_radiology_pacs_configuration');
      if (requestError) throw new Error(requestError.message);
      if (!data || typeof data !== 'object') {
        throw new Error(tx(locale, 'Réponse PACS invalide.', 'استجابة إعداد PACS غير صالحة.'));
      }
      const next = data as PacsConfiguration;
      setConfiguration(next);
      setConfigurationLoaded(true);
      setBaseUrl(next.dicomweb_base_url ?? '');
      setAeTitle(next.ae_title ?? '');
    } catch (caught) {
      setConfiguration(null);
      setConfigurationLoaded(false);
      setError(caught instanceof Error
        ? caught.message
        : tx(locale, 'Impossible de charger la configuration PACS.', 'تعذر تحميل إعداد PACS.'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (workspace.profile) void loadConfiguration();
  }, [workspace.profile]);

  async function saveConfiguration(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const trimmedUrl = baseUrl.trim();
      if (trimmedUrl.length < 8 || trimmedUrl.length > 500 || !/^https:\/\/[^\s<>]+$/i.test(trimmedUrl) || trimmedUrl.includes('@')) {
        throw new Error(tx(locale, 'Entrez une URL DICOMweb HTTPS valide.', 'أدخل رابط DICOMweb صالحاً يبدأ بـ HTTPS.'));
      }
      const trimmedAe = aeTitle.trim();
      if (trimmedAe && trimmedAe.length > 16) {
        throw new Error(tx(locale, 'Le titre AE doit contenir 1 à 16 caractères.', 'يجب أن يتكون عنوان AE من 1 إلى 16 حرفاً.'));
      }
      const { data, error: requestError } = await requireSupabaseClient().rpc(
        'save_radiology_pacs_configuration',
        {
          p_dicomweb_base_url: trimmedUrl,
          p_ae_title: trimmedAe || null,
        },
      );
      if (requestError) throw new Error(requestError.message);
      if (!data || typeof data !== 'object') {
        throw new Error(tx(locale, 'Réponse d’enregistrement invalide.', 'استجابة الحفظ غير صالحة.'));
      }
      setConfiguration(data as PacsConfiguration);
      setBaseUrl(trimmedUrl);
      setAeTitle(trimmedAe);
      setMessage(tx(locale, 'Configuration PACS enregistrée. Aucun test n’a encore été effectué.', 'تم حفظ إعداد PACS. لم يُجرَ أي اختبار بعد.'));
    } catch (caught) {
      setError(caught instanceof Error
        ? caught.message
        : tx(locale, 'Impossible d’enregistrer la configuration PACS.', 'تعذر حفظ إعداد PACS.'));
    } finally {
      setSaving(false);
    }
  }

  async function testConnection() {
    if (!workspace.user) return;
    setTesting(true);
    setError('');
    setMessage('');
    try {
      const trimmedUrl = baseUrl.trim();
      if (!trimmedUrl) throw new Error(tx(locale, 'Enregistrez d’abord une URL DICOMweb.', 'احفظ رابط DICOMweb أولاً.'));
      const { data, error: invokeError } = await invokeFirebaseFunction(workspace.user, 'test-radiology-pacs', {
        body: { p_dicomweb_base_url: trimmedUrl },
      });
      if (invokeError) {
        const payload = invokeError.context instanceof Response
          ? await invokeError.context.clone().json().catch(() => null) as { error?: string } | null
          : null;
        throw new Error(payload?.error || invokeError.message || tx(locale, 'Test PACS impossible.', 'تعذر اختبار PACS.'));
      }
      if (!data || typeof data !== 'object') {
        throw new Error(tx(locale, 'Réponse du test PACS invalide.', 'استجابة اختبار PACS غير صالحة.'));
      }
      await loadConfiguration();
      setMessage(data.ok
        ? tx(locale, 'Test terminé : le point HTTPS répond.', 'انتهى الاختبار: نقطة HTTPS تستجيب.')
        : tx(locale, 'Test terminé : aucune connexion DICOM n’a été confirmée.', 'انتهى الاختبار: لم يُؤكَّد أي اتصال DICOM.'));
    } catch (caught) {
      setError(caught instanceof Error
        ? caught.message
        : tx(locale, 'Test PACS impossible.', 'تعذر اختبار PACS.'));
      await loadConfiguration();
    } finally {
      setTesting(false);
    }
  }

  const status = loading || !configurationLoaded
    ? 'unknown'
    : configuration?.status ?? 'not_configured';
  const statusLabel = status === 'connected'
    ? tx(locale, 'Point HTTPS accessible', 'نقطة HTTPS متاحة')
    : status === 'test_failed'
      ? tx(locale, 'Test échoué', 'فشل الاختبار')
      : status === 'configured'
        ? tx(locale, 'Configuré', 'معدّ')
        : status === 'unknown'
          ? tx(locale, 'Statut indisponible', 'الحالة غير متاحة')
          : tx(locale, 'Non configuré', 'غير مُعدّ');
  const badgeClass = status === 'connected'
    ? 'bg-emerald-50 text-emerald-800 ring-emerald-200'
    : status === 'test_failed'
      ? 'bg-rose-50 text-rose-800 ring-rose-200'
      : status === 'configured'
        ? 'bg-sky-50 text-sky-800 ring-sky-200'
        : 'bg-slate-100 text-slate-700 ring-slate-200';
  const unavailableFeatures = [
    tx(locale, 'Téléversement d’études', 'رفع الدراسات'),
    tx(locale, 'Recherche d’études', 'البحث عن الدراسات'),
    tx(locale, 'Téléchargement d’études', 'تنزيل الدراسات'),
    tx(locale, 'Affichage d’études', 'عرض الدراسات'),
    tx(locale, 'Lecture DICOM', 'قراءة DICOM'),
    tx(locale, 'Synchronisation automatique', 'المزامنة التلقائية'),
  ];

  return (
    <div dir={direction} lang={locale} className="space-y-5">
      <header className="relative overflow-hidden rounded-2xl border border-sky-100 bg-white px-5 py-5 shadow-[0_8px_28px_rgba(16,54,84,0.055)] sm:px-7">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 end-0 hidden w-44 opacity-50 sm:block"
          style={{
            backgroundImage:
              'linear-gradient(rgba(79,195,247,.16) 1px, transparent 1px), linear-gradient(90deg, rgba(79,195,247,.16) 1px, transparent 1px)',
            backgroundSize: '18px 18px',
            maskImage: 'linear-gradient(to left, black, transparent)',
          }}
        />
        <div className="relative flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.16em] text-sky-800">
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <rect x="3.5" y="4" width="17" height="16" rx="2" />
                <path d="M7 8h10M7 12h3M14 12h3M7 16h10" strokeLinecap="round" />
              </svg>
              PACS / DICOM
            </div>
            <h1 className="mt-2 text-[26px] font-black leading-tight tracking-tight text-brand-deep sm:text-[32px]">
              {tx(locale, 'Configuration PACS', 'إعداد PACS')}
            </h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
              {tx(
                locale,
                'Préparez l’accès HTTPS DICOMweb pour ce centre vérifié. Aucun statut ni aucune donnée d’études n’est supposé.',
                'جهّز وصول DICOMweb عبر HTTPS لهذا المركز الموثّق. لا يُفترض وجود حالة أو بيانات دراسات غير مؤكدة.',
              )}
            </p>
          </div>
          <span className={`relative shrink-0 rounded-full px-3 py-1.5 text-[11px] font-extrabold ring-1 ring-inset ${badgeClass}`}>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 rounded-full ${
                  status === 'connected'
                    ? 'bg-emerald-500'
                    : status === 'test_failed'
                      ? 'bg-rose-500'
                      : status === 'configured'
                        ? 'bg-sky-500'
                        : 'bg-slate-400'
                }`}
              />
              {statusLabel}
            </span>
          </span>
        </div>
      </header>

      {(error || message) && (
        <div
          role={error ? 'alert' : 'status'}
          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-semibold ${
            error
              ? 'border-rose-200 bg-rose-50 text-rose-900'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          <p>{error || message}</p>
          {error && (
            <button
              type="button"
              onClick={() => void loadConfiguration()}
              className="focus-ring min-h-9 shrink-0 rounded-lg border border-rose-300 bg-white px-3 text-xs font-bold"
            >
              {tx(locale, 'Réessayer', 'إعادة المحاولة')}
            </button>
          )}
        </div>
      )}

      {loading ? (
        <section role="status" aria-live="polite" className="grid gap-5 xl:grid-cols-[minmax(0,1.18fr)_minmax(280px,0.82fr)]">
          <div className="min-h-[420px] animate-pulse rounded-2xl border border-slate-200 bg-white p-6">
            <div className="h-4 w-28 rounded bg-slate-100" />
            <div className="mt-4 h-7 w-44 rounded bg-slate-100" />
            <div className="mt-7 h-24 rounded-xl bg-slate-50" />
            <div className="mt-7 grid gap-4">
              <div className="h-16 rounded-xl bg-slate-50" />
              <div className="h-16 rounded-xl bg-slate-50" />
            </div>
          </div>
          <div className="min-h-[260px] animate-pulse rounded-2xl border border-slate-200 bg-slate-50" />
          <span className="sr-only">{tx(locale, 'Chargement de la configuration PACS…', 'جارٍ تحميل إعداد PACS…')}</span>
        </section>
      ) : (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1.18fr)_minmax(280px,0.82fr)]">
          <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_4px_18px_rgba(16,54,84,0.035)] sm:p-6">
            <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-5">
              <div>
                <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-500">
                  {tx(locale, 'Statut actuel', 'الحالة الحالية')}
                </p>
                <h2 className="mt-1.5 text-xl font-black text-brand-deep">{statusLabel}</h2>
              </div>
              <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-sky-100 bg-sky-50 text-brand-dark" aria-hidden="true">
                <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.7">
                  <path d="M4 7.5h16M4 16.5h16M7 4v16M17 4v16" strokeLinecap="round" />
                  <circle cx="12" cy="12" r="3.5" />
                </svg>
              </div>
            </div>

            <dl className="mt-5 grid gap-0 overflow-hidden rounded-xl border border-slate-200/90 bg-slate-50/70 text-sm">
              <div className="grid grid-cols-[minmax(90px,0.38fr)_minmax(0,0.62fr)] items-start gap-3 border-b border-slate-200/80 px-4 py-3">
                <dt className="text-xs font-bold text-slate-500">{tx(locale, 'Dernier test', 'آخر اختبار')}</dt>
                <dd className="text-end font-bold text-slate-800" dir="ltr">
                  {configuration?.last_test_at
                    ? new Date(configuration.last_test_at).toLocaleString(locale === 'ar' ? 'ar-DZ' : 'fr-DZ')
                    : tx(locale, 'Jamais', 'لم يُجرَ')}
                </dd>
              </div>
              <div className="grid grid-cols-[minmax(90px,0.38fr)_minmax(0,0.62fr)] items-start gap-3 border-b border-slate-200/80 px-4 py-3">
                <dt className="text-xs font-bold text-slate-500">{tx(locale, 'Statut HTTP', 'حالة HTTP')}</dt>
                <dd className="text-end font-bold text-slate-800" dir="ltr">{configuration?.last_test_status ?? '—'}</dd>
              </div>
              {configuration?.last_test_message && (
                <div className="grid grid-cols-[minmax(90px,0.38fr)_minmax(0,0.62fr)] items-start gap-3 px-4 py-3">
                  <dt className="text-xs font-bold text-slate-500">{tx(locale, 'Résumé', 'ملخص')}</dt>
                  <dd className="text-end text-xs font-semibold leading-5 text-slate-700" dir="ltr">{configuration.last_test_message}</dd>
                </div>
              )}
            </dl>

            <form onSubmit={saveConfiguration} className="mt-6 grid gap-4">
              <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_150px]">
                <label className="grid gap-2 text-xs font-extrabold text-slate-700">
                  {tx(locale, 'URL de base DICOMweb', 'عنوان DICOMweb الأساسي')}
                  <input
                    type="url"
                    value={baseUrl}
                    onChange={(event) => setBaseUrl(event.target.value)}
                    minLength={8}
                    maxLength={500}
                    pattern="https://.+"
                    required
                    autoComplete="url"
                    dir="ltr"
                    placeholder="https://pacs.example.dz/dicom-web"
                    className="focus-ring min-h-11 w-full rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold"
                  />
                </label>
                <label className="grid gap-2 text-xs font-extrabold text-slate-700">
                  {tx(locale, 'Titre AE', 'عنوان AE')}
                  <input
                    type="text"
                    value={aeTitle}
                    onChange={(event) => setAeTitle(event.target.value)}
                    maxLength={16}
                    dir="ltr"
                    placeholder="CENTRE_DZ"
                    className="focus-ring min-h-11 w-full rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold"
                  />
                  <span className="text-[10px] font-medium text-slate-400">{tx(locale, 'Optionnel', 'اختياري')}</span>
                </label>
              </div>
              <div className="sticky bottom-3 z-10 -mx-1 mt-1 flex flex-wrap items-center gap-2 rounded-xl border border-slate-100 bg-white/95 p-1.5 backdrop-blur sm:static sm:border-0 sm:p-0">
                <button
                  type="submit"
                  disabled={saving || testing}
                  className="focus-ring min-h-11 flex-1 rounded-xl bg-brand-dark px-5 text-sm font-bold text-white transition hover:bg-brand-deep disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none"
                >
                  {saving ? tx(locale, 'Enregistrement…', 'جارٍ الحفظ…') : tx(locale, 'Enregistrer', 'حفظ')}
                </button>
                <button
                  type="button"
                  onClick={() => void testConnection()}
                  disabled={
                    saving
                    || testing
                    || !baseUrl.trim()
                    || !configurationLoaded
                    || baseUrl.trim() !== (configuration?.dicomweb_base_url ?? '')
                  }
                  className="focus-ring min-h-11 flex-1 rounded-xl border border-sky-200 bg-sky-50 px-5 text-sm font-bold text-brand-deep transition hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none"
                >
                  {testing ? tx(locale, 'Test en cours…', 'جارٍ الاختبار…') : tx(locale, 'Tester la connexion', 'اختبار الاتصال')}
                </button>
              </div>
            </form>
          </section>

          <aside className="relative overflow-hidden rounded-2xl border border-slate-200/90 bg-[#f8fbfd] p-5">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-28 opacity-50"
              style={{
                backgroundImage:
                  'linear-gradient(rgba(79,195,247,.12) 1px, transparent 1px), linear-gradient(90deg, rgba(79,195,247,.12) 1px, transparent 1px)',
                backgroundSize: '16px 16px',
                maskImage: 'linear-gradient(to top, black, transparent)',
              }}
            />
            <div className="relative">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-500">
                    {tx(locale, 'Périmètre actuel', 'النطاق الحالي')}
                  </p>
                  <h2 className="mt-1.5 text-lg font-extrabold text-slate-800">
                    {tx(locale, 'Fonctions indisponibles', 'الوظائف غير المتاحة')}
                  </h2>
                </div>
                <span className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10px] font-black text-slate-400">
                  DICOM
                </span>
              </div>
              <p className="mt-3 text-sm leading-6 text-slate-600">
                {tx(
                  locale,
                  'Cette page prépare uniquement une configuration HTTPS. Elle ne confirme pas une intégration DICOM/DICOMweb.',
                  'تجهّز هذه الصفحة إعداد HTTPS فقط ولا تؤكد تكاملاً فعلياً مع DICOM/DICOMweb.',
                )}
              </p>
              <ul className="mt-5 grid gap-2.5 text-sm text-slate-600">
                {unavailableFeatures.map((label) => (
                  <li key={label} className="flex items-center gap-2.5 border-b border-slate-200/70 pb-2.5 last:border-0 last:pb-0">
                    <span aria-hidden="true" className="grid h-5 w-5 shrink-0 place-items-center rounded-md border border-slate-200 bg-white text-slate-400">
                      <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.5">
                        <path d="M4 8h8" strokeLinecap="round" />
                      </svg>
                    </span>
                    {label}
                  </li>
                ))}
              </ul>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
