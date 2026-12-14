'use client';

import { useEffect, useState } from 'react';
import { requireSupabaseClient } from '@/lib/supabase';
import { tx, useRadiologyWorkspace } from '../workspace';

type StaffEntry = {
  id: string;
  staff_id: string | null;
  full_name: string | null;
  email: string | null;
  permissions: string[];
  status: 'active' | 'revoked' | 'pending' | 'expired' | 'redeemed';
  created_at: string;
  revoked_at: string | null;
  expires_at?: string;
};

type Invitation = {
  token: string;
  email: string;
  expires_at: string;
  permissions: string[];
};

export default function RadiologyTeamPage() {
  const workspace = useRadiologyWorkspace();
  const { locale } = workspace;
  const [entries, setEntries] = useState<StaffEntry[]>([]);
  const [email, setEmail] = useState('');
  const [permissions, setPermissions] = useState<string[]>(['orders']);
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function loadTeam() {
    setLoading(true);
    setError('');
    try {
      const { data, error: requestError } = await requireSupabaseClient().rpc('get_radiology_staff_members');
      if (requestError) throw new Error(requestError.message);
      setEntries(Array.isArray(data) ? data as StaffEntry[] : []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : tx(locale, 'Impossible de charger l’équipe.', 'تعذر تحميل فريق المركز.'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (workspace.profile) void loadTeam();
  }, [workspace.profile]);

  async function createInvitation(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    setInvitation(null);
    try {
      const { data, error: requestError } = await requireSupabaseClient().rpc(
        'create_radiology_staff_invitation',
        { p_email: email.trim(), p_permissions: permissions },
      );
      if (requestError) throw new Error(requestError.message);
      if (!data || typeof data !== 'object' || typeof data.token !== 'string' ||
          typeof data.email !== 'string' || typeof data.expires_at !== 'string') {
        throw new Error(tx(locale, 'Réponse de création d’invitation invalide.', 'استجابة إنشاء الدعوة غير صالحة.'));
      }
      setInvitation({
        token: data.token,
        email: data.email,
        expires_at: data.expires_at,
        permissions: Array.isArray(data.permissions) ? data.permissions as string[] : permissions,
      });
      setEmail('');
      setMessage(tx(
        locale,
        'Invitation privée créée pour 48 heures.',
        'تم إنشاء دعوة خاصة لمدة 48 ساعة.',
      ));
      await loadTeam();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : tx(locale, 'Impossible de créer l’invitation.', 'تعذر إنشاء دعوة الموظف.'));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(memberId: string) {
    if (!window.confirm(tx(
      locale,
      'Révoquer cette adhésion ?',
      'هل تريد إيقاف عضوية هذا الموظف؟',
    ))) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { error: requestError } = await requireSupabaseClient().rpc(
        'revoke_radiology_staff_membership',
        { p_membership_id: memberId },
      );
      if (requestError) throw new Error(requestError.message);
      setMessage(tx(locale, 'Adhésion révoquée.', 'تم إيقاف عضوية الموظف.'));
      await loadTeam();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : tx(locale, 'Impossible de révoquer l’adhésion.', 'تعذر إيقاف عضوية الموظف.'));
    } finally {
      setBusy(false);
    }
  }

  async function copyInvitation() {
    if (!invitation) return;
    const link = `${window.location.origin}/staff/accept-radiology?token=${encodeURIComponent(invitation.token)}`;
    try {
      await navigator.clipboard.writeText(link);
      setMessage(tx(locale, 'Lien privé copié.', 'تم نسخ رابط الدعوة الخاص.'));
    } catch {
      setError(tx(locale, 'Copie impossible. Vous pouvez copier le lien dans le champ.', 'تعذر النسخ التلقائي. انسخ الرابط من الحقل.'));
    }
  }

  function togglePermission(permission: 'appointments' | 'orders') {
    setPermissions((current) => current.includes(permission)
      ? current.filter((item) => item !== permission)
      : [...current, permission]);
  }

  return (
    <div dir={locale === 'ar' ? 'rtl' : 'ltr'} lang={locale}>
      <header className="mb-7">
        <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-sky-800">
          {tx(locale, 'Gestion du centre', 'إدارة المركز')}
        </p>
        <h1 className="mt-2 text-3xl font-black tracking-tight text-brand-deep">
          {tx(locale, 'Équipe du centre', 'فريق المركز')}
        </h1>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
          {tx(
            locale,
            'Invitez uniquement des collaborateurs autorisés. Les permissions sont limitées aux rendez-vous et aux demandes d’imagerie.',
            'ادعُ فقط الموظفين المصرح لهم. صلاحيات الأشعة محدودة بالمواعيد وطلبات الفحوصات.',
          )}
        </p>
      </header>

      {(error || message) && (
        <div className={`mb-5 rounded-2xl border p-4 text-sm font-semibold ${error ? 'border-rose-200 bg-rose-50 text-rose-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`} role={error ? 'alert' : 'status'}>
          <p>{error || message}</p>
          {error && (
            <button type="button" onClick={() => void loadTeam()} className="focus-ring mt-3 min-h-9 rounded-lg border border-rose-300 bg-white px-3 text-xs font-bold">
              {tx(locale, 'Réessayer', 'إعادة المحاولة')}
            </button>
          )}
        </div>
      )}

      <section className="mb-5 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_4px_18px_rgba(16,54,84,0.035)] sm:p-6">
        <h2 className="text-lg font-extrabold text-brand-deep">{tx(locale, 'Inviter un collaborateur', 'دعوة موظف')}</h2>
        <form onSubmit={createInvitation} className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_auto]">
          <label className="grid gap-2 text-sm font-bold text-slate-700">
            {tx(locale, 'E-mail Firebase', 'بريد Firebase')}
            <input required type="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)}
              className="focus-ring min-h-11 rounded-xl border border-slate-200 px-4" autoComplete="email" dir="ltr" />
          </label>
          <fieldset className="grid content-end gap-2 text-sm font-bold text-slate-700">
            <legend>{tx(locale, 'Permissions', 'الصلاحيات')}</legend>
            <div className="flex flex-wrap gap-2">
              {(['appointments', 'orders'] as const).map((permission) => (
                <label key={permission} className="flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 px-3">
                  <input type="checkbox" checked={permissions.includes(permission)} onChange={() => togglePermission(permission)} />
                  {permission === 'appointments'
                    ? tx(locale, 'Rendez-vous', 'المواعيد')
                    : tx(locale, 'Demandes', 'الطلبات')}
                </label>
              ))}
            </div>
          </fieldset>
          <button type="submit" disabled={busy || permissions.length === 0}
            className="focus-ring min-h-11 rounded-xl bg-brand-dark px-5 font-bold text-white disabled:cursor-not-allowed disabled:opacity-50 lg:col-span-2">
            {busy ? tx(locale, 'Création…', 'جارٍ الإنشاء…') : tx(locale, 'Créer une invitation', 'إنشاء دعوة')}
          </button>
        </form>

        {invitation && (
          <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4">
            <p className="font-bold text-amber-950">{tx(locale, 'Invitation pour', 'دعوة إلى')} {invitation.email}</p>
            <p className="mt-1 text-xs text-amber-900">
              {tx(locale, 'Expiration', 'انتهاء الصلاحية')}: {new Date(invitation.expires_at).toLocaleString(locale === 'fr' ? 'fr-DZ' : 'ar-DZ')}
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-[auto_minmax(0,1fr)]">
              <button type="button" onClick={() => void copyInvitation()} className="focus-ring min-h-10 rounded-xl bg-white px-4 text-sm font-bold text-brand-deep">
                {tx(locale, 'Copier le lien', 'نسخ رابط الدعوة')}
              </button>
              <input readOnly value={`${window.location.origin}/staff/accept-radiology?token=${encodeURIComponent(invitation.token)}`}
                className="min-h-10 rounded-xl border border-amber-200 bg-white px-3 text-xs" dir="ltr" />
            </div>
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_4px_18px_rgba(16,54,84,0.035)] sm:p-6">
        <h2 className="text-lg font-extrabold text-brand-deep">{tx(locale, 'Membres et invitations', 'أعضاء ودعوات المركز')}</h2>
        {loading ? (
          <p role="status" className="py-8 text-center text-sm text-slate-500">{tx(locale, 'Chargement…', 'جارٍ التحميل…')}</p>
        ) : entries.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-7 text-center">
            <p className="font-bold text-slate-700">{tx(locale, 'Aucun membre pour le moment', 'لا يوجد موظفون مرتبطون بالمركز حالياً')}</p>
            <p className="mt-1 text-sm text-slate-500">{tx(locale, 'Créez une première invitation limitée.', 'أنشئ أول دعوة بصلاحيات محدودة.')}</p>
          </div>
        ) : (
          <ul className="mt-4 divide-y divide-slate-100" aria-label={tx(locale, 'Liste réelle de l’équipe', 'قائمة فريق المركز الحقيقية')}>
            {entries.map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
                <div className="min-w-0">
                  <p className="font-bold text-slate-900">{entry.full_name ?? entry.email ?? entry.staff_id ?? '—'}</p>
                  {entry.email && <p className="text-sm text-slate-500" dir="ltr">{entry.email}</p>}
                  <p className="mt-1 text-xs text-slate-500">
                    {tx(locale, 'Permissions', 'الصلاحيات')}: {entry.permissions.join(', ')} ·{' '}
                    {entry.status === 'active'
                      ? tx(locale, 'Actif', 'نشط')
                      : entry.status === 'pending'
                        ? tx(locale, 'Invitation en attente', 'دعوة معلّقة')
                        : entry.status === 'expired'
                          ? tx(locale, 'Invitation expirée', 'دعوة منتهية')
                          : entry.status === 'redeemed'
                            ? tx(locale, 'Acceptée', 'مقبولة')
                            : tx(locale, 'Révoqué', 'موقوف')}
                  </p>
                </div>
                {entry.status === 'active' && entry.staff_id && (
                  <button type="button" disabled={busy} onClick={() => void revoke(entry.id)}
                    className="focus-ring min-h-10 rounded-xl border border-rose-200 px-4 text-sm font-bold text-rose-800 disabled:opacity-50">
                    {tx(locale, 'Révoquer', 'إيقاف العضوية')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
