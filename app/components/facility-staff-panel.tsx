'use client';

import { useFacilityLocale } from '@/lib/facility-i18n';
import { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { facilityRequest, formatDate, staffRoleLabels, type StaffList } from '@/lib/facility';
import { Notice } from '../phase2-ui';
import { CopyCode } from './copy-code';

export function FacilityStaffPanel({ user }: { user: User }) {
  const { t } = useFacilityLocale();
  const [staff, setStaff] = useState<StaffList | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('doctor');
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const data = await facilityRequest<{ staff: StaffList }>(user, { action: 'staff-list' });
      setStaff(data.staff);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('تعذر تحميل الفريق.'));
    }
  }, [user]);

  useEffect(() => { void load(); }, [load]);

  const act = async (payload: Record<string, unknown>) => {
    setBusy(true);
    setError('');
    try {
      const data = await facilityRequest<{ invite?: { token: string } }>(user, payload);
      if (data.invite) setLink(`${window.location.origin}/staff/accept-facility?token=${data.invite.token}`);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('تعذر تنفيذ العملية.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-4 rounded-[24px] border border-sky-100 bg-white p-6 shadow-sm" aria-labelledby="staff-title">
      <h2 id="staff-title" className="text-lg font-black text-brand-deep">{t('الفريق والصلاحيات')}</h2>
      {error && <Notice>{error}</Notice>}
      <form className="grid gap-3 sm:grid-cols-[1fr_auto_auto]" onSubmit={(event) => { event.preventDefault(); void act({ action: 'staff-invite', email, role }); setEmail(''); }}>
        <input type="email" required dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t('البريد الإلكتروني للموظف')} className="rounded-2xl border border-slate-200 px-4 py-3" />
        <select value={role} onChange={(e) => setRole(e.target.value)} className="rounded-2xl border border-slate-200 px-4 py-3" aria-label={t('الدور')}>
          {Object.entries(staffRoleLabels).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
        </select>
        <button disabled={busy} className="focus-ring min-h-11 rounded-full bg-brand-dark px-5 font-bold text-white disabled:opacity-60">{t('دعوة')}</button>
      </form>
      {link && (
        <Notice kind="success">
          {t('رابط الدعوة (صالح 48 ساعة، لمرة واحدة). أرسله للموظف بنفسك؛ لا يُرسل بريداً تلقائياً:')}
          <span className="mt-2 block"><CopyCode code={link} label={t('رابط الدعوة')} copyLabel={t('نسخ')} copiedLabel={t('تم النسخ')} /></span>
        </Notice>
      )}
      {staff && staff.invites.length > 0 && (
        <ul className="space-y-2 text-sm">
          {staff.invites.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-2 rounded-2xl border border-amber-100 bg-amber-50 px-4 py-2">
              <span>{t('دعوة معلّقة:')} {item.email} — {t(staffRoleLabels[item.role] ?? item.role)} ({t('حتى')} {formatDate(item.expires_at)})</span>
              <button disabled={busy} onClick={() => void act({ action: 'staff-revoke', invite_id: item.id })} className="font-bold text-rose-700">{t('إلغاء')}</button>
            </li>
          ))}
        </ul>
      )}
      {staff && (
        <ul className="space-y-2 text-sm">
          {staff.members.length === 0 && <li className="text-slate-500">{t('لا يوجد موظفون بعد.')}</li>}
          {staff.members.map((member) => (
            <li key={member.id} className="flex items-center justify-between gap-2 rounded-2xl border border-slate-100 px-4 py-2">
              <span>{member.name} — {t(staffRoleLabels[member.role] ?? member.role)}{member.status === 'disabled' ? ` (${t('موقوف)')}` : ''}</span>
              {member.status === 'active' && (
                <button disabled={busy} onClick={() => void act({ action: 'staff-revoke', member_id: member.id })} className="font-bold text-rose-700">{t('إزالة')}</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
