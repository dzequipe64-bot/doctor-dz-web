'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { requireSupabaseClient } from '@/lib/supabase';
import { tx, useRadiologyWorkspace } from '../workspace';

type CenterProfile = {
  full_name: string;
  status: string;
  category: string;
  professional_code: string | null;
  wilaya: string | null;
  commune: string | null;
  street_address: string | null;
  center_phone: string | null;
  center_public_description: string | null;
  center_website: string | null;
};

export default function RadiologyProfilePage() {
  const workspace = useRadiologyWorkspace();
  const { locale } = workspace;
  const direction = locale === 'ar' ? 'rtl' : 'ltr';
  const [profile, setProfile] = useState<CenterProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [phone, setPhone] = useState('');
  const [description, setDescription] = useState('');
  const [website, setWebsite] = useState('');

  async function loadProfile() {
    setLoading(true);
    setError('');
    try {
      const { data, error: requestError } = await requireSupabaseClient()
        .rpc('get_radiology_center_profile');
      if (requestError) throw new Error(requestError.message);
      if (!data || typeof data !== 'object') {
        throw new Error(tx(locale, 'Réponse de profil invalide.', 'استجابة ملف المركز غير صالحة.'));
      }
      const next = data as CenterProfile;
      setProfile(next);
      setPhone(next.center_phone ?? '');
      setDescription(next.center_public_description ?? '');
      setWebsite(next.center_website ?? '');
    } catch (caught) {
      setProfile(null);
      setError(caught instanceof Error
        ? caught.message
        : tx(locale, 'Impossible de charger le profil.', 'تعذر تحميل ملف المركز.'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (workspace.profile) void loadProfile();
  }, [workspace.profile]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (website.trim() && !/^https:\/\/[^\s<>]+$/i.test(website.trim())) {
        throw new Error(tx(locale, 'Le site doit commencer par https://.', 'يجب أن يبدأ موقع المركز بـ https://.'));
      }
      const { data, error: requestError } = await requireSupabaseClient().rpc(
        'update_radiology_center_profile',
        {
          p_center_phone: phone,
          p_center_public_description: description,
          p_center_website: website,
        },
      );
      if (requestError) throw new Error(requestError.message);
      if (!data || typeof data !== 'object') {
        throw new Error(tx(locale, 'Réponse d’enregistrement invalide.', 'استجابة حفظ الملف غير صالحة.'));
      }
      await loadProfile();
      setMessage(tx(locale, 'Profil professionnel enregistré.', 'تم حفظ الملف المهني للمركز.'));
    } catch (caught) {
      setError(caught instanceof Error
        ? caught.message
        : tx(locale, 'Impossible d’enregistrer le profil.', 'تعذر حفظ ملف المركز.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div dir={direction} lang={locale} className="space-y-6">
      <header>
        <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-sky-800">
          {tx(locale, 'Identité professionnelle', 'الهوية المهنية')}
        </p>
        <h1 className="mt-2 text-3xl font-black tracking-tight text-brand-deep">
          {tx(locale, 'Profil du centre', 'ملف المركز')}
        </h1>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
          {tx(
            locale,
            'Consultez les données vérifiées de votre centre et mettez à jour ses informations professionnelles publiques.',
            'اطلع على بيانات مركزك الموثقة وحدّث معلوماته المهنية العامة.',
          )}
        </p>
      </header>

      {(error || message) && (
        <div
          role={error ? 'alert' : 'status'}
          className={`rounded-2xl border p-4 text-sm font-semibold ${
            error
              ? 'border-rose-200 bg-rose-50 text-rose-900'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          <p>{error || message}</p>
          {error && (
            <button
              type="button"
              onClick={() => void loadProfile()}
              className="focus-ring mt-3 min-h-9 rounded-lg border border-rose-300 bg-white px-3 text-xs font-bold"
            >
              {tx(locale, 'Réessayer', 'إعادة المحاولة')}
            </button>
          )}
        </div>
      )}

      {loading ? (
        <section role="status" className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          {tx(locale, 'Chargement du profil…', 'جارٍ تحميل ملف المركز…')}
        </section>
      ) : !profile ? (
        <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <p className="font-bold text-slate-700">
            {tx(locale, 'Profil non disponible', 'ملف المركز غير متاح')}
          </p>
          <p className="mt-1 text-sm text-slate-500">
            {tx(locale, 'Aucune donnée vérifiée n’est accessible.', 'لا توجد بيانات موثقة متاحة للمركز.')}
          </p>
        </section>
      ) : (
        <div className="grid gap-5 xl:grid-cols-[minmax(260px,0.78fr)_minmax(0,1.22fr)]">
          <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_4px_18px_rgba(16,54,84,0.035)] sm:p-6">
            <div className="flex items-start justify-between gap-4">
              <div className="grid h-12 w-12 place-items-center rounded-2xl bg-sky-100 text-lg font-black text-brand-deep" aria-hidden="true">
                RC
              </div>
              <span className="rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-extrabold text-emerald-800 ring-1 ring-inset ring-emerald-200">
                {tx(locale, 'Vérifié', 'موثّق')}
              </span>
            </div>
            <h2 className="mt-5 text-xl font-black text-brand-deep">{profile.full_name}</h2>
            <dl className="mt-5 grid gap-4 text-sm">
              <div>
                <dt className="text-xs font-bold text-slate-500">{tx(locale, 'Code professionnel', 'الرمز المهني')}</dt>
                <dd className="mt-1 font-extrabold text-slate-800" dir="ltr">{profile.professional_code ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-xs font-bold text-slate-500">{tx(locale, 'Wilaya', 'الولاية')}</dt>
                <dd className="mt-1 font-semibold text-slate-800">{profile.wilaya ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-xs font-bold text-slate-500">{tx(locale, 'Adresse vérifiée', 'العنوان الموثق')}</dt>
                <dd className="mt-1 leading-6 text-slate-700">
                  {[profile.commune, profile.street_address].filter(Boolean).join(' · ') || '—'}
                </dd>
              </div>
            </dl>
          </section>

          <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_4px_18px_rgba(16,54,84,0.035)] sm:p-6">
            <h2 className="text-lg font-extrabold text-brand-deep">
              {tx(locale, 'Informations professionnelles', 'المعلومات المهنية')}
            </h2>
            <form onSubmit={submit} className="mt-5 grid gap-4">
              <label className="grid gap-2 text-sm font-bold text-slate-700">
                {tx(locale, 'Téléphone du centre', 'هاتف المركز')}
                <input
                  type="tel"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  minLength={6}
                  maxLength={32}
                  autoComplete="tel"
                  dir="ltr"
                  placeholder="+213 ..."
                  className="focus-ring min-h-11 rounded-xl border border-slate-200 px-4"
                />
              </label>
              <label className="grid gap-2 text-sm font-bold text-slate-700">
                {tx(locale, 'Description publique', 'الوصف العام')}
                <textarea
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  maxLength={500}
                  rows={5}
                  placeholder={tx(locale, 'Présentation courte du centre…', 'تعريف مختصر بالمركز…')}
                  className="focus-ring resize-y rounded-xl border border-slate-200 px-4 py-3 leading-6"
                />
                <span className="text-right text-xs font-medium text-slate-400" dir="ltr">
                  {description.length}/500
                </span>
              </label>
              <label className="grid gap-2 text-sm font-bold text-slate-700">
                {tx(locale, 'Site web', 'الموقع الإلكتروني')}
                <input
                  type="url"
                  value={website}
                  onChange={(event) => setWebsite(event.target.value)}
                  maxLength={500}
                  pattern="https://.+"
                  autoComplete="url"
                  dir="ltr"
                  placeholder="https://example.dz"
                  className="focus-ring min-h-11 rounded-xl border border-slate-200 px-4"
                />
              </label>
              <div className="flex flex-wrap items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => void loadProfile()}
                  disabled={busy}
                  className="focus-ring min-h-11 rounded-xl border border-slate-200 px-4 text-sm font-bold text-slate-700 disabled:opacity-50"
                >
                  {tx(locale, 'Annuler', 'إلغاء')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="focus-ring min-h-11 rounded-xl bg-brand-dark px-5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busy
                    ? tx(locale, 'Enregistrement…', 'جارٍ الحفظ…')
                    : tx(locale, 'Enregistrer', 'حفظ')}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
