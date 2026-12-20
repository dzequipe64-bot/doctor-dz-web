'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  getAuth,
  getMultiFactorResolver,
  multiFactor,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  TotpMultiFactorGenerator,
  type MultiFactorResolver,
  type User,
} from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { requireSupabaseClient } from '@/lib/supabase';
import AdminOperations from './operations';
import { TriageNote, type TriageFlag, type TriageSummary } from './triage';
import DeletionRequests from './deletion-requests';
import FacilitiesAdmin from './facilities';

type AdminSection = 'overview' | 'verifications' | 'facilities' | 'users' | 'finance' | 'content' | 'reports' | 'audit';
type ProfileStatus = 'ready' | 'pending' | 'blocked';
type Verification = {
  id: string;
  user_id: string;
  category: string;
  license_number: string;
  license_type: string;
  submitted_at: string;
  responsible_person_name: string | null;
  contact_phone: string | null;
  center_wilaya: string | null;
  commune: string | null;
  street_address: string | null;
  equipment_summary: string | null;
  applicant: { user_id: string; full_name: string; email: string | null; category: string } | null;
  triage: TriageFlag | null;
};
type AdminUser = {
  user_id: string;
  full_name: string;
  email: string | null;
  category: string;
  status: ProfileStatus;
  created_at: string;
};
type AuditEntry = {
  id: string;
  actor_id: string;
  action: string;
  target_id: string;
  metadata: Record<string, unknown>;
  created_at: string;
};
type Dashboard = {
  overview: {
    total_users: number;
    pending_users: number;
    blocked_users: number;
    pending_verifications: number;
    result_status_counts: { visible: number; hidden: number; declined: number };
  };
  triage_summary?: TriageSummary;
  verifications: Verification[];
  audit: AuditEntry[];
};
type SessionState = 'checking' | 'signed-out' | 'auth-error' | 'not-admin' | 'totp-required' | 'ready';
type TotpSecret = Awaited<ReturnType<typeof TotpMultiFactorGenerator.generateSecret>>;

const sectionLabels: Record<AdminSection, string> = {
  overview: 'نظرة عامة',
  verifications: 'طلبات التحقق',
  facilities: 'المؤسسات الصحية',
  users: 'المستخدمون',
  finance: 'الاشتراكات والمدفوعات',
  content: 'المحتوى والدليل',
  reports: 'التقارير',
  audit: 'سجل التدقيق',
};
const categoryLabels: Record<string, string> = {
  patient: 'مريض',
  doctor: 'طبيب',
  lab: 'مختبر',
  pharmacy: 'صيدلية',
  doctor_staff: 'موظف عيادة',
  radiology: 'مركز أشعة',
  clinic: 'عيادة خاصة',
  hospital: 'مستشفى',
};
const statusLabels: Record<ProfileStatus, string> = {
  ready: 'نشط',
  pending: 'قيد المراجعة',
  blocked: 'متوقف',
};

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'تعذر إكمال العملية. حاول مجدداً.';
}

function normalizeTotpCode(value: string) {
  return value
    .replace(/[٠-٩۰-۹]/g, (digit) => {
      const code = digit.charCodeAt(0);
      return String(code - (code >= 0x06f0 ? 0x06f0 : 0x0660));
    })
    .replace(/\D/g, '')
    .slice(0, 6);
}

async function invokeAdmin(body: Record<string, unknown>) {
  const app = getFirebaseApp();
  const user = app ? getAuth(app).currentUser : null;
  if (!user) throw new Error('انتهت جلسة الدخول. سجّل الدخول مجدداً.');
  const token = await user.getIdToken();
  const { data, error } = await requireSupabaseClient().functions.invoke('admin-operations', {
    body,
    headers: { Authorization: `Bearer ${token}` },
  });
  if (error) {
    let detail = error.message;
    if (error.context instanceof Response) {
      try {
        const payload = await error.context.json() as { error?: string };
        detail = payload.error || detail;
      } catch {
        // Keep the function error when the response has no JSON detail.
      }
    }
    throw new Error(detail);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

function Icon({ name }: { name: string }) {
  const paths: Record<string, React.ReactNode> = {
    overview: <><path d="M4 13h6V4H4z" /><path d="M14 20h6v-7h-6z" /><path d="M14 10h6V4h-6z" /><path d="M4 20h6v-3H4z" /></>,
    verifications: <><path d="M8 4h8l3 3v13H5V4z" /><path d="M8 12l2.5 2.5L16 9" /></>,
    users: <><circle cx="9" cy="8" r="3" /><path d="M3.5 20a5.5 5.5 0 0 1 11 0M16 11a3 3 0 1 0 0-6M17 15a5 5 0 0 1 3.5 5" /></>,
    audit: <><path d="M5 4h14v16H5z" /><path d="M8 8h8M8 12h8M8 16h5" /></>,
    finance: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18M7 15h4" /></>,
    content: <><path d="M4 5h16v14H4z" /><path d="M8 9h8M8 13h5" /></>,
    reports: <><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></>,
    shield: <><path d="M12 3 20 6v5c0 5-3.3 8.5-8 10-4.7-1.5-8-5-8-10V6z" /><path d="m9 12 2 2 4-4" /></>,
    refresh: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5.6 9a7 7 0 0 1 11.8-2L20 12M4 12l2.6 5a7 7 0 0 0 11.8-2" /></>,
  };
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">{paths[name] ?? paths.overview}</svg>;
}

function Notice({ kind = 'error', children }: { kind?: 'error' | 'success' | 'info'; children: React.ReactNode }) {
  const colors = {
    error: 'border-rose-200 bg-rose-50 text-rose-900',
    success: 'border-emerald-200 bg-emerald-50 text-emerald-900',
    info: 'border-sky-200 bg-sky-50 text-sky-950',
  };
  return <div role={kind === 'error' ? 'alert' : 'status'} aria-live="polite" className={`rounded-xl border px-4 py-3 text-sm leading-7 ${colors[kind]}`}>{children}</div>;
}

function LoadingMark() {
  return <span aria-hidden="true" className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-l-transparent motion-reduce:animate-none" />;
}

function stamp(value: string) {
  return new Intl.DateTimeFormat('ar-DZ-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

export default function AdminConsole({ redirectAfterMfa = false }: { redirectAfterMfa?: boolean }) {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [sessionState, setSessionState] = useState<SessionState>(redirectAfterMfa ? 'signed-out' : 'checking');
  const [authRetryVersion, setAuthRetryVersion] = useState(0);
  const [section, setSection] = useState<AdminSection>('overview');
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [facilityAlertCount, setFacilityAlertCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [resolver, setResolver] = useState<MultiFactorResolver | null>(null);
  const [resolverFactorUid, setResolverFactorUid] = useState('');
  const [totpSecret, setTotpSecret] = useState<TotpSecret | null>(null);
  const [enrollCode, setEnrollCode] = useState('');
  const [userQuery, setUserQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [targetAdminId, setTargetAdminId] = useState('');

  useEffect(() => {
    const app = getFirebaseApp();
    if (!app) {
      setError('إعداد Firebase غير مكتمل. أضف إعدادات الواجهة العامة ثم أعد تشغيل التطبيق.');
      setSessionState('signed-out');
      return;
    }
    const unsubscribe = onAuthStateChanged(getAuth(app), async (nextUser) => {
      setUser(nextUser);
      setDashboard(null);
      setUsers([]);
      setError('');
      if (!nextUser) {
        setSessionState('signed-out');
        return;
      }
      setSessionState('checking');
      try {
        const token = await nextUser.getIdTokenResult(true);
        if (token.claims.admin !== true) {
          setSessionState('not-admin');
          return;
        }
        const firebaseClaim = token.claims.firebase as Record<string, unknown> | undefined;
        setSessionState(firebaseClaim?.sign_in_second_factor === 'totp' ? 'ready' : 'totp-required');
      } catch (caught) {
        setError(getErrorMessage(caught));
        setSessionState('auth-error');
      }
    });
    return unsubscribe;
  }, [authRetryVersion]);

  useEffect(() => {
    if (redirectAfterMfa && sessionState === 'ready') router.replace('/admin');
  }, [redirectAfterMfa, router, sessionState]);

  const loadDashboard = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const data = await invokeAdmin({ action: 'dashboard' }) as Dashboard;
      setDashboard(data);
    } catch (caught) {
      setError(getErrorMessage(caught));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (sessionState === 'ready' && !redirectAfterMfa) void loadDashboard();
  }, [redirectAfterMfa, sessionState, loadDashboard]);

  useEffect(() => {
    if (sessionState !== 'ready' || redirectAfterMfa) return;
    const poll = () => {
      void invokeAdmin({ action: 'facility-alerts' })
        .then((data) => setFacilityAlertCount(Number((data as { alerts?: { unseen?: number } }).alerts?.unseen ?? 0)))
        .catch(() => undefined);
    };
    poll();
    const timer = window.setInterval(poll, 60000);
    return () => window.clearInterval(timer);
  }, [redirectAfterMfa, sessionState]);

  const loadUsers = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const data = await invokeAdmin({
        action: 'users',
        query: userQuery,
        role: roleFilter,
        status: statusFilter,
      }) as { users: AdminUser[] };
      setUsers(data.users);
    } catch (caught) {
      setError(getErrorMessage(caught));
    } finally {
      setBusy(false);
    }
  }, [roleFilter, statusFilter, userQuery]);

  const perform = async (body: Record<string, unknown>, successText: string) => {
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await invokeAdmin(body);
      setSuccess(successText);
      await loadDashboard();
      if (section === 'users') await loadUsers();
    } catch (caught) {
      setError(getErrorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const navItems = useMemo(() => ([
    { id: 'overview' as const, icon: 'overview' },
    { id: 'verifications' as const, icon: 'verifications' },
    { id: 'facilities' as const, icon: 'shield' },
    { id: 'users' as const, icon: 'users' },
    { id: 'finance' as const, icon: 'finance' },
    { id: 'content' as const, icon: 'content' },
    { id: 'reports' as const, icon: 'reports' },
    { id: 'audit' as const, icon: 'audit' },
  ]), []);

  const signIn = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const app = getFirebaseApp();
    if (!app) return;
    setBusy(true);
    setError('');
    try {
      await signInWithEmailAndPassword(getAuth(app), email.trim(), password);
      setPassword('');
    } catch (caught) {
      const authError = caught as { code?: string };
      if (authError.code === 'auth/multi-factor-auth-required') {
        try {
          const nextResolver = getMultiFactorResolver(getAuth(app), caught as never);
          const totpHint = nextResolver.hints.find((hint) => hint.factorId === TotpMultiFactorGenerator.FACTOR_ID);
          if (!totpHint) throw new Error('لا يوجد عامل TOTP مسجل لهذا الحساب. تواصل مع مسؤول النظام.');
          setResolver(nextResolver);
          setResolverFactorUid(totpHint.uid);
        } catch (resolverError) {
          setError(getErrorMessage(resolverError));
        }
      } else {
        setError('تعذر تسجيل الدخول. تحقق من البريد وكلمة المرور أو استخدم بوابة الدخول المعتادة.');
      }
    } finally {
      setBusy(false);
    }
  };

  const finishTotpSignIn = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!resolver || !totpCode.trim()) return;
    setBusy(true);
    setError('');
    try {
      const assertion = TotpMultiFactorGenerator.assertionForSignIn(resolverFactorUid, totpCode.trim());
      await resolver.resolveSignIn(assertion);
      setTotpCode('');
      setResolver(null);
      if (redirectAfterMfa) router.replace('/admin');
    } catch {
      setError('رمز المصادقة غير صحيح أو انتهت صلاحيته. أدخل الرمز الحالي من تطبيق المصادقة.');
    } finally {
      setBusy(false);
    }
  };

  const startEnrollment = async () => {
    if (!user) return;
    setBusy(true);
    setError('');
    try {
      const token = await user.getIdTokenResult(true);
      if (Date.now() - Date.parse(token.authTime) > 600_000) {
        setError('انتهت صلاحية جلسة الدخول الحديثة. سجّل الخروج وأعد الدخول قبل إعداد TOTP.');
        return;
      }
      const session = await multiFactor(user).getSession();
      const secret = await TotpMultiFactorGenerator.generateSecret(session);
      setTotpSecret(secret);
    } catch {
      setError('تعذر بدء تسجيل المصادقة الثنائية. تحقق من تفعيل TOTP في Firebase Identity Platform.');
    } finally {
      setBusy(false);
    }
  };

  const confirmEnrollment = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user || !totpSecret || !enrollCode.trim()) return;
    setBusy(true);
    setError('');
    try {
      const assertion = TotpMultiFactorGenerator.assertionForEnrollment(totpSecret, enrollCode.trim());
      await multiFactor(user).enroll(assertion, 'Doctor DZ Admin');
      setTotpSecret(null);
      setEnrollCode('');
      setSuccess('تم تسجيل عامل TOTP. سجّل الخروج ثم أعد الدخول باستخدام الرمز لتفعيل لوحة الإدارة.');
      await user.getIdToken(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تسجيل عامل المصادقة. تحقق من الرمز الحالي وحاول مجدداً.');
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    const app = getFirebaseApp();
    if (app) await getAuth(app).signOut();
    setResolver(null);
    setTotpSecret(null);
    setSuccess('');
  };

  const openLicense = async (submissionId: string) => {
    try {
      const result = await invokeAdmin({ action: 'verification-document', submission_id: submissionId }) as { url: string };
      window.open(result.url, '_blank', 'noopener,noreferrer');
    } catch (caught) {
      setError(getErrorMessage(caught));
    }
  };

  const statusAction = (item: AdminUser) => {
    const blocked = item.status !== 'blocked';
    const message = blocked
      ? `هل تريد إيقاف حساب ${item.full_name}؟ ستُحفظ حالته الحالية لاستعادتها عند إلغاء الإيقاف.`
      : `هل تريد إعادة تفعيل حساب ${item.full_name} إلى حالته السابقة؟`;
    if (!window.confirm(message)) return;
    void perform({ action: 'set-user-status', user_id: item.user_id, blocked }, blocked ? 'تم إيقاف الحساب وتسجيل الإجراء.' : 'تمت استعادة حالة الحساب وتسجيل الإجراء.');
  };

  const review = (entry: Verification, decision: 'approved' | 'rejected') => {
    const reason = (document.getElementById(`reason-${entry.id}`) as HTMLTextAreaElement | null)?.value.trim() ?? '';
    if (decision === 'rejected' && reason.length < 3) {
      setError('اكتب سبباً واضحاً للرفض قبل المتابعة.');
      return;
    }
    const action = decision === 'approved' ? 'اعتماد هذا الطلب وتفعيل الحساب المهني؟' : 'رفض الطلب وحفظ السبب للمستخدم؟';
    if (!window.confirm(action)) return;
    void perform({ action: 'review-verification', submission_id: entry.id, decision, reason }, decision === 'approved' ? 'تم اعتماد الطلب وتفعيل الحساب.' : 'تم رفض الطلب وحفظ سبب القرار.');
  };

  const statusFromError = sessionState === 'signed-out' ? error : '';

  return (
    <main className="admin-root min-h-screen">
      <div className="admin-topline" />
      <div className="admin-frame">
        {sessionState === 'checking' ? (
          <section className="admin-gate" aria-live="polite"><LoadingMark /><p>جارٍ التحقق من جلسة الإدارة…</p></section>
        ) : sessionState === 'signed-out' ? (
          <section className="admin-gate">
            <div className="admin-gate-mark"><Icon name="shield" /></div>
            <p className="admin-eyebrow">DOCTOR DZ · OPERATIONS</p>
            <h1>دخول الإدارة</h1>
            <p className="admin-gate-copy">مساحة تشغيل محمية. تتطلب جميع العمليات صلاحية إدارة موثقة وتحققاً حديثاً عبر تطبيق المصادقة.</p>
            {statusFromError && <Notice>{statusFromError}</Notice>}
            {resolver ? (
              <form onSubmit={finishTotpSignIn} className="admin-auth-form">
                <label htmlFor="signin-totp">رمز المصادقة الحالي</label>
                <input id="signin-totp" dir="ltr" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={totpCode} onChange={(event) => { setError(''); setTotpCode(normalizeTotpCode(event.target.value)); }} onInvalid={() => setError('أدخل رمز المصادقة كاملاً، 6 أرقام.')} required />
                <button className="admin-primary" disabled={busy}>{busy ? <LoadingMark /> : 'التحقق والدخول'}</button>
              </form>
            ) : (
              <form onSubmit={signIn} className="admin-auth-form">
                <label htmlFor="admin-email">البريد الإلكتروني</label>
                <input id="admin-email" type="email" dir="ltr" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} required />
                <label htmlFor="admin-password">كلمة المرور</label>
                <input id="admin-password" dir="ltr" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required />
                <button className="admin-primary" disabled={busy}>{busy ? <LoadingMark /> : 'متابعة آمنة'}</button>
              </form>
            )}
            {error && !statusFromError && <Notice>{error}</Notice>}
            <Link className="admin-return" href="/">العودة إلى Doctor DZ</Link>
          </section>
        ) : sessionState === 'not-admin' ? (
          <section className="admin-gate">
            <div className="admin-gate-mark"><Icon name="shield" /></div>
            <p className="admin-eyebrow">مساحة مقيّدة</p>
            <h1>هذا الحساب غير مخوّل للإدارة</h1>
            <p className="admin-gate-copy">لا تمنح واجهة المتصفح أي صلاحيات. تُدار صلاحية الإدارة حصراً من جهة الخادم بواسطة مسؤول مخوّل.</p>
            <button type="button" className="admin-secondary" onClick={() => void logout()}>تسجيل الخروج</button>
            <Link className="admin-return" href="/">العودة إلى Doctor DZ</Link>
          </section>
        ) : sessionState === 'auth-error' ? (
          <section className="admin-gate">
            <div className="admin-gate-mark"><Icon name="shield" /></div>
            <p className="admin-eyebrow">تعذر استكمال التحقق</p>
            <h1>لم تكتمل مزامنة صلاحيات الإدارة</h1>
            {error && <Notice>{error}</Notice>}
            <div className="admin-gate-actions">
              <button type="button" className="admin-primary" onClick={() => {
                setError('');
                setSessionState('checking');
                setAuthRetryVersion((version) => version + 1);
              }}>إعادة المحاولة دون تسجيل الدخول مجدداً</button>
              <button type="button" className="admin-secondary" onClick={() => void logout()}>تسجيل الخروج</button>
            </div>
          </section>
        ) : sessionState === 'totp-required' ? (
          <section className="admin-gate">
            <div className="admin-gate-mark"><Icon name="shield" /></div>
            <p className="admin-eyebrow">حماية الحساب الإداري</p>
            <h1>يلزم تفعيل المصادقة عبر TOTP</h1>
            <p className="admin-gate-copy">لن تُحمّل بيانات الإدارة قبل تسجيل عامل TOTP وإعادة تسجيل الدخول به. احتفظ بمفتاح الإعداد في تطبيق مصادقة موثوق ولا تشاركه.</p>
            {!totpSecret ? (
              <button type="button" className="admin-primary" onClick={() => void startEnrollment()} disabled={busy}>{busy ? <LoadingMark /> : 'إعداد تطبيق المصادقة'}</button>
            ) : (
              <form className="admin-auth-form" onSubmit={confirmEnrollment}>
                <label htmlFor="totp-secret">مفتاح الإعداد اليدوي</label>
                <code id="totp-secret" className="admin-secret" dir="ltr">{totpSecret.secretKey}</code>
                <p className="admin-help">أضف مفتاحاً يدوياً في تطبيق المصادقة، ثم أدخل الرمز ذي الستة أرقام لإكمال التفعيل.</p>
                <label htmlFor="totp-enroll-code">رمز التحقق</label>
                <input id="totp-enroll-code" dir="ltr" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={enrollCode} onChange={(event) => setEnrollCode(event.target.value)} required />
                <button className="admin-primary" disabled={busy}>{busy ? <LoadingMark /> : 'تأكيد التسجيل'}</button>
              </form>
            )}
            {error && <Notice>{error}</Notice>}
            {success && <Notice kind="success">{success}</Notice>}
            <button type="button" className="admin-return-button" onClick={() => void logout()}>تسجيل الخروج</button>
          </section>
        ) : (
          <div className="admin-shell">
            <aside className="admin-sidebar">
              <Link className="admin-brand" href="/" aria-label="Doctor DZ الصفحة الرئيسية">
                <span className="admin-brand-mark dz-logo-mark"><img src="/logo-mark.png" alt="" /></span>
                <span><strong>Doctor DZ</strong><small>إدارة المنصة</small></span>
              </Link>
              <div className="admin-sidebar-label">مساحة العمل</div>
              <nav aria-label="أقسام الإدارة" className="admin-nav">
                {navItems.map((item) => (
                  <button key={item.id} type="button" aria-current={section === item.id ? 'page' : undefined} onClick={() => {
                    setSection(item.id);
                    setError('');
                    if (item.id === 'users') void loadUsers();
                  }} className={`admin-nav-item ${section === item.id ? 'is-active' : ''}`}>
                    <Icon name={item.icon} /><span>{sectionLabels[item.id]}</span>
                    {item.id === 'facilities' && facilityAlertCount > 0 ? <span className="admin-nav-count">{facilityAlertCount}</span> : null}
                    {item.id === 'verifications' && dashboard?.overview.pending_verifications ? <span className="admin-nav-count">{dashboard.overview.pending_verifications}</span> : null}
                  </button>
                ))}
              </nav>
              <div className="admin-sidebar-foot">
                <span className="admin-secure-dot" />
                <span><strong>جلسة محمية</strong><small>تسجيل TOTP موثّق</small></span>
              </div>
            </aside>

            <section className="admin-workspace">
              <header className="admin-header">
                <div>
                  <p className="admin-eyebrow">لوحة التشغيل · Doctor DZ</p>
                  <h1>{sectionLabels[section]}</h1>
                </div>
                <div className="admin-header-actions">
                  <span className="admin-session-badge"><span className="admin-secure-dot" /> جلسة موثّقة</span>
                  <button className="admin-icon-button" type="button" title="تحديث البيانات" aria-label="تحديث البيانات" onClick={() => {
                    void loadDashboard();
                    if (section === 'users') void loadUsers();
                  }} disabled={busy}><Icon name="refresh" /></button>
                  <button type="button" className="admin-avatar" onClick={() => void logout()} title="تسجيل الخروج" aria-label="تسجيل الخروج">{(user?.email?.[0] ?? 'م').toLocaleUpperCase('ar')}</button>
                </div>
              </header>

              <div className="admin-main">
                {error && <Notice>{error}</Notice>}
                {error.includes('تسجيل دخول حديثاً') && (
                  <p className="admin-gate-copy">
                    عمليات الإدارة الحساسة تتطلب دخولاً حديثاً (آخر ساعة) بالرمز. لن يُغلق حسابك تلقائياً: اضغط الزر عند الاستعداد لإعادة الدخول.{' '}
                    <button type="button" className="admin-primary" onClick={() => void logout()}>إعادة تسجيل الدخول</button>
                  </p>
                )}
                {success && <Notice kind="success">{success}</Notice>}
                {busy && !dashboard && <div className="admin-loading"><LoadingMark /> جارٍ تحميل البيانات…</div>}

                {section === 'overview' && (
                  <>
                    <section className="admin-welcome">
                      <div>
                        <span className="admin-welcome-kicker">إشراف موثوق · وصول محدود</span>
                        <h2>تشغيل آمن، وخصوصية محفوظة.</h2>
                        <p>تابع التحقق وإدارة الحسابات ومؤشرات الخدمة. لا تعرض هذه اللوحة محتوى النتائج الطبية أو ملفات المرضى.</p>
                      </div>
                      <div className="admin-welcome-stamp"><Icon name="shield" /><span>معلومات<br />تشغيلية فقط</span></div>
                    </section>

                    <section aria-label="مؤشرات المنصة" className="admin-metrics">
                      {[
                        { label: 'مستخدمون مسجلون', value: dashboard?.overview.total_users, hint: 'ملفات الحسابات', accent: 'blue' },
                        { label: 'طلبات تحقق معلّقة', value: dashboard?.overview.pending_verifications, hint: 'بانتظار مراجعة يدوية', accent: 'amber' },
                        { label: 'حسابات متوقفة', value: dashboard?.overview.blocked_users, hint: 'تغيير إداري مسجل', accent: 'red' },
                      ].map((metric) => (
                        <article className={`admin-metric admin-metric-${metric.accent}`} key={metric.label}>
                          <span className="admin-metric-label">{metric.label}</span>
                          <strong>{metric.value ?? '—'}</strong>
                          <span className="admin-metric-hint">{metric.hint}</span>
                        </article>
                      ))}
                    </section>

                    <div className="admin-content-grid">
                      <section className="admin-panel admin-queue-panel">
                        <div className="admin-panel-heading">
                          <div><span className="admin-section-index">01 / مراجعة</span><h2>طلبات التحقق الأخيرة</h2></div>
                          <button type="button" className="admin-text-button" onClick={() => setSection('verifications')}>عرض الطابور ←</button>
                        </div>
                        {dashboard?.verifications.length ? (
                          <div className="admin-queue-list">
                            {dashboard.verifications.slice(0, 4).map((entry) => (
                              <article className="admin-queue-item" key={entry.id}>
                                <div className="admin-queue-avatar">{(entry.applicant?.full_name?.[0] ?? '؟').toLocaleUpperCase('ar')}</div>
                                <div className="admin-queue-person"><strong>{entry.applicant?.full_name ?? 'ملف غير متاح'}</strong><span>{categoryLabels[entry.category] ?? entry.category} · {entry.license_type}</span></div>
                                <time dir="ltr">{stamp(entry.submitted_at)}</time>
                                <button type="button" className="admin-icon-button" aria-label={`مراجعة ${entry.applicant?.full_name ?? 'الطلب'}`} onClick={() => setSection('verifications')}>←</button>
                              </article>
                            ))}
                          </div>
                        ) : (
                          <div className="admin-empty-inline"><span>✓</span><div><strong>{dashboard ? 'لا توجد طلبات معلّقة' : 'لا توجد بيانات بعد'}</strong><p>ستظهر الطلبات المرسلة للمراجعة هنا.</p></div></div>
                        )}
                      </section>

                      <section className="admin-panel admin-monitor-panel">
                        <div className="admin-panel-heading"><div><span className="admin-section-index">02 / مراقبة</span><h2>حالة ملفات النتائج</h2></div><span className="admin-count-caption">أعداد فقط</span></div>
                        <p className="admin-monitor-note">مؤشرات حجم حسب حالة السجل؛ لا تُحمّل أسماء المرضى أو محتوى النتائج أو الملفات الطبية.</p>
                        <div className="admin-result-counts">
                          {[
                            ['مرئية', dashboard?.overview.result_status_counts.visible, 'result-visible'],
                            ['مخفية', dashboard?.overview.result_status_counts.hidden, 'result-hidden'],
                            ['مرفوضة', dashboard?.overview.result_status_counts.declined, 'result-declined'],
                          ].map(([label, value, color]) => (
                            <div className="admin-result-count" key={label as string}><span className={`admin-result-dot ${color}`} /><span>{label}</span><strong>{value ?? '—'}</strong></div>
                          ))}
                        </div>
                      </section>
                    </div>

                    <section className="admin-panel admin-recent-audit">
                      <div className="admin-panel-heading"><div><span className="admin-section-index">03 / أثر موثق</span><h2>آخر إجراءات الإدارة</h2></div><button type="button" className="admin-text-button" onClick={() => setSection('audit')}>سجل كامل ←</button></div>
                      {dashboard?.audit.length ? <AuditList entries={dashboard.audit.slice(0, 5)} /> : <div className="admin-empty-inline"><div><strong>{dashboard ? 'لا توجد إجراءات مسجلة' : 'لا توجد بيانات بعد'}</strong><p>سيظهر سجل التدقيق بعد تنفيذ إجراء إداري.</p></div></div>}
                    </section>
                  </>
                )}

                {section === 'verifications' && (
                  <section className="admin-panel admin-full-panel">
                    <div className="admin-panel-heading">
                      <div><span className="admin-section-index">التحقق المهني</span><h2>مراجعة المستندات</h2></div>
                      <span className="admin-quiet-chip">{dashboard?.overview.pending_verifications ?? '—'} طلب معلّق</span>
                    </div>
                    {dashboard?.triage_summary && dashboard.triage_summary.total > 0 && (
                      <p className="admin-monitor-note">
                        ملخص الفحص الآلي: {dashboard.triage_summary.ok} بلا ملاحظات · {dashboard.triage_summary.warn} تحتاج انتباهاً · {dashboard.triage_summary.block} لا تُعتمد قبل مراجعة خاصة. لا يُعتمد أي طلب تلقائياً.
                      </p>
                    )}
                    <p className="admin-monitor-note">تُفتح وثيقة الترخيص برابط خاص صالح لمدة دقيقة. اعتمد المعلومات المهنية فقط؛ لا توجد ملفات نتائج طبية في هذا القسم.</p>
                    {dashboard?.verifications.length ? (
                      <div className="admin-verification-list">
                        {dashboard.verifications.map((entry) => (
                          <article className="admin-verification-card" key={entry.id}>
                            <div className="admin-verification-top">
                              <div>
                                <span className={`admin-role-chip role-${entry.category}`}>{categoryLabels[entry.category] ?? entry.category}</span>
                                <h3>{entry.applicant?.full_name ?? 'مستخدم غير متاح'}</h3>
                                <p>{entry.applicant?.email ?? 'لا يوجد بريد مسجل'} <span aria-hidden="true">·</span> {entry.license_type}</p>
                              </div>
                              <time dir="ltr">{stamp(entry.submitted_at)}</time>
                            </div>
                            <div className="admin-license-strip">
                              <span>رقم الترخيص</span><code dir="ltr">{entry.license_number}</code>
                              <button type="button" className="admin-secondary small" onClick={() => void openLicense(entry.id)}>فتح المستند الآمن</button>
                            </div>
                            <TriageNote flag={entry.triage} />
                            {entry.category === 'radiology' && (
                              <div className="mt-3 grid gap-2 rounded-xl border border-sky-100 bg-sky-50/50 p-3 text-sm leading-7 text-slate-700">
                                <strong>بيانات مركز الأشعة</strong>
                                <span><b>اسم المركز:</b> {entry.applicant?.full_name ?? 'غير متاح'}</span>
                                <span><b>الشخص المسؤول:</b> {entry.responsible_person_name ?? 'غير متاح'} · <b>التواصل:</b> <span dir="ltr">{entry.contact_phone ?? 'غير متاح'}</span></span>
                                <span><b>الموقع:</b> {[entry.center_wilaya, entry.commune, entry.street_address].filter(Boolean).join('، ') || 'غير متاح'}</span>
                                {entry.equipment_summary && <span><b>ملخص معلوماتي للأجهزة:</b> {entry.equipment_summary}</span>}
                              </div>
                            )}
                            <label className="admin-reason-field" htmlFor={`reason-${entry.id}`}>سبب القرار عند الرفض</label>
                            <textarea id={`reason-${entry.id}`} rows={2} maxLength={500} placeholder="مثال: صورة غير واضحة؛ أعد رفع نسخة مقروءة من الترخيص." />
                            <div className="admin-review-actions">
                              <button type="button" className="admin-approve" disabled={busy} onClick={() => review(entry, 'approved')}>اعتماد وتفعيل</button>
                              <button type="button" className="admin-reject" disabled={busy} onClick={() => review(entry, 'rejected')}>رفض مع السبب</button>
                            </div>
                          </article>
                        ))}
                      </div>
                    ) : <div className="admin-empty"><span>✓</span><h3>{dashboard ? 'الطابور خالٍ حالياً' : 'تعذر تحميل الطابور'}</h3><p>{dashboard ? 'ستظهر طلبات الأطباء والمختبرات والصيدليات ومراكز الأشعة بعد إرسالها.' : 'حدّث الصفحة أو راجع اتصال الخدمة.'}</p></div>}
                  </section>
                )}

                {section === 'users' && (
                  <>
                    <section className="admin-panel admin-full-panel">
                      <div className="admin-panel-heading"><div><span className="admin-section-index">دليل الحسابات</span><h2>بحث وإدارة المستخدمين</h2></div><span className="admin-quiet-chip">50 نتيجة كحد أقصى</span></div>
                      <form className="admin-user-filters" onSubmit={(event) => { event.preventDefault(); void loadUsers(); }}>
                        <label className="admin-search-field"><span>بحث بالاسم أو البريد</span><input value={userQuery} onChange={(event) => setUserQuery(event.target.value)} placeholder="اكتب الاسم أو البريد الإلكتروني" /></label>
                        <label><span>الفئة</span><select value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)}><option value="">كل الفئات</option>{Object.entries(categoryLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
                        <label><span>الحالة</span><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="">كل الحالات</option>{Object.entries(statusLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
                        <button type="submit" className="admin-primary compact" disabled={busy}>{busy ? <LoadingMark /> : 'بحث'}</button>
                      </form>
                      {users.length ? (
                        <div className="admin-user-list">
                          {users.map((item) => (
                            <article className="admin-user-row" key={item.user_id}>
                              <div className="admin-queue-avatar">{(item.full_name[0] ?? 'م').toLocaleUpperCase('ar')}</div>
                              <div className="admin-user-main"><strong>{item.full_name}</strong><span>{item.email ?? 'لا يوجد بريد'} · <code dir="ltr">{item.user_id}</code></span></div>
                              <span className={`admin-role-chip role-${item.category}`}>{categoryLabels[item.category] ?? item.category}</span>
                              <span className={`admin-status-chip status-${item.status}`}>{statusLabels[item.status]}</span>
                              <button type="button" className={item.status === 'blocked' ? 'admin-approve small' : 'admin-reject small'} disabled={busy} onClick={() => statusAction(item)}>{item.status === 'blocked' ? 'إلغاء الإيقاف' : 'إيقاف الحساب'}</button>
                            </article>
                          ))}
                        </div>
                      ) : <div className="admin-empty"><h3>{busy ? 'جارٍ البحث…' : 'لا توجد نتائج مطابقة'}</h3><p>استخدم مرشحات الفئة والحالة لتضييق البحث.</p></div>}
                    </section>

                    <DeletionRequests invoke={invokeAdmin} />

                    <section className="admin-panel admin-role-management">
                      <div><span className="admin-section-index">صلاحيات حساسة</span><h2>إدارة دور الإدارة</h2></div>
                      <p>تُمنح الصلاحية لحساب جاهز فقط، وتُحفظ في Firebase Custom Claims. سيُطلب من المسؤول الجديد إعداد TOTP قبل الوصول للعمليات المحمية. لا يمكن تغيير صلاحية الجلسة الحالية.</p>
                      <form className="admin-grant-form" onSubmit={(event) => { event.preventDefault(); if (targetAdminId.trim()) void perform({ action: 'grant-admin', user_id: targetAdminId.trim() }, 'تم منح صلاحية الإدارة وتسجيل الإجراء.'); }}>
                        <label htmlFor="target-admin-id">معرّف مستخدم Firebase</label>
                        <input id="target-admin-id" dir="ltr" autoComplete="off" value={targetAdminId} onChange={(event) => setTargetAdminId(event.target.value)} placeholder="Firebase UID" />
                        <button type="submit" className="admin-primary compact" disabled={busy || !targetAdminId.trim()}>منح صلاحية</button>
                        <button type="button" className="admin-reject compact" disabled={busy || !targetAdminId.trim()} onClick={() => {
                          if (window.confirm('إزالة صلاحية الإدارة عن هذا المستخدم؟')) void perform({ action: 'revoke-admin', user_id: targetAdminId.trim() }, 'تمت إزالة صلاحية الإدارة وتسجيل الإجراء.');
                        }}>إزالة الصلاحية</button>
                      </form>
                      <div className="admin-security-note"><Icon name="shield" /><span>لا تمنح دور الإدارة إلا لهوية موثوقة تمت مراجعتها خارج التطبيق.</span></div>
                    </section>
                  </>
                )}

                {section === 'facilities' && <FacilitiesAdmin invoke={invokeAdmin} />}

                {(section === 'finance' || section === 'content' || section === 'reports') && (
                  <AdminOperations section={section} />
                )}

                {section === 'audit' && (
                  <section className="admin-panel admin-full-panel">
                    <div className="admin-panel-heading"><div><span className="admin-section-index">شفافية داخلية</span><h2>سجل التدقيق الإداري</h2></div><span className="admin-quiet-chip">أحدث 20 إجراء</span></div>
                    <p className="admin-monitor-note">يحتوي السجل على هوية المنفّذ والهدف ونوع الإجراء وبيانات وصفية تشغيلية محدودة فقط.</p>
                    {dashboard?.audit.length ? <AuditList entries={dashboard.audit} /> : <div className="admin-empty"><h3>{dashboard ? 'لا توجد إجراءات مسجلة' : 'تعذر تحميل السجل'}</h3><p>ستظهر الإجراءات الإدارية هنا بعد تسجيلها.</p></div>}
                  </section>
                )}
              </div>
              <footer className="admin-footer"><span>Doctor DZ · إدارة المنصة</span><span>لا وصول إداري إلى محتوى النتائج الطبية</span></footer>
            </section>
          </div>
        )}
      </div>
    </main>
  );
}

function AuditList({ entries }: { entries: AuditEntry[] }) {
  const actionNames: Record<string, string> = {
    'verification.approved': 'اعتماد تحقق مهني',
    'verification.rejected': 'رفض طلب تحقق',
    'user.blocked': 'إيقاف حساب',
    'user.unblocked': 'إعادة حساب',
    'admin.role.granted': 'منح دور الإدارة',
    'admin.role.revoked': 'إزالة دور الإدارة',
    'plan.created': 'إنشاء خطة اشتراك',
    'plan.updated': 'تعديل خطة اشتراك',
    'subscription.canceled': 'إلغاء اشتراك',
    'subscription.manually_granted': 'منح أو تمديد اشتراك إدارياً',
    'refund.recorded': 'تسجيل إحالة استرداد',
    'content.created': 'نشر محتوى عام',
    'content.updated': 'تعديل محتوى عام',
    'content.deleted': 'حذف محتوى عام',
    'directory.updated': 'تعديل ظهور ملف في الدليل',
    'manual-payment.approved': 'اعتماد إثبات تحويل وتفعيل اشتراك',
    'manual-payment.rejected': 'رفض إثبات تحويل',
    'account.erased': 'تنفيذ حذف حساب',
    'facility.approve': 'اعتماد مؤسسة صحية',
    'facility.reject': 'رفض مؤسسة صحية',
    'facility.request_documents': 'طلب وثائق من مؤسسة صحية',
    'facility.suspend': 'إيقاف مؤسسة صحية',
    'facility.reactivate': 'إعادة تفعيل مؤسسة صحية',
    'facility.reopen': 'إعادة فتح ملف مؤسسة صحية',
  };
  return (
    <div className="admin-audit-list">
      {entries.map((entry) => (
        <article className="admin-audit-row" key={entry.id}>
          <span className="admin-audit-mark"><Icon name="audit" /></span>
          <div><strong>{actionNames[entry.action] ?? 'إجراء إداري'}</strong><span>المنفّذ <code dir="ltr">{entry.actor_id}</code> <i>←</i> الهدف <code dir="ltr">{entry.target_id}</code></span></div>
          <time dir="ltr">{stamp(entry.created_at)}</time>
        </article>
      ))}
    </div>
  );
}
