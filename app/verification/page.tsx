'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { invokeFirebaseFunction, requireSupabaseClient } from '@/lib/supabase';

type VerificationStatus = {
  status: 'pending' | 'approved' | 'rejected';
  review_reason: string | null;
  submitted_at: string;
  category: string;
} | null;

const categoryNames: Record<string, string> = { doctor: 'طبيب', lab: 'مختبر', pharmacy: 'صيدلية' };
const documentGuidance: Record<string, { type: string; placeholder: string; note: string }> = {
  doctor: {
    type: 'نوع وثيقة ممارسة الطب',
    placeholder: 'مثال: رخصة ممارسة الطب أو شهادة التسجيل المهني',
    note: 'أرفق رخصة ممارسة الطب أو وثيقة التسجيل المهني التي تثبت صفتك كطبيب.',
  },
  lab: {
    type: 'نوع ترخيص المختبر',
    placeholder: 'مثال: رخصة استغلال المختبر أو اعتماد النشاط',
    note: 'أرفق رخصة استغلال المختبر أو وثيقة اعتماد النشاط باسم الجهة المهنية.',
  },
  pharmacy: {
    type: 'نوع ترخيص الصيدلية',
    placeholder: 'مثال: رخصة استغلال الصيدلية أو اعتماد النشاط',
    note: 'أرفق رخصة استغلال الصيدلية أو وثيقة اعتماد النشاط باسم الصيدلية.',
  },
};

function Notice({ children, kind = 'info' }: { children: React.ReactNode; kind?: 'info' | 'error' | 'success' }) {
  const colors = {
    info: 'border-sky-200 bg-sky-50 text-sky-950',
    error: 'border-rose-200 bg-rose-50 text-rose-900',
    success: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  };
  return <div role={kind === 'error' ? 'alert' : 'status'} className={`rounded-xl border p-4 text-sm leading-7 ${colors[kind]}`}>{children}</div>;
}

export default function VerificationPage() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState('');
  const [profileStatus, setProfileStatus] = useState('');
  const [submission, setSubmission] = useState<VerificationStatus>(null);
  const [statusError, setStatusError] = useState('');
  const [licenseNumber, setLicenseNumber] = useState('');
  const [licenseType, setLicenseType] = useState('');
  const [document, setDocument] = useState<File | null>(null);
  const documentRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const refresh = async (activeUser: User) => {
    const supabase = requireSupabaseClient();
    const { data: profile, error: profileError } = await supabase
      .from('profiles').select('app_role, category, status').eq('user_id', activeUser.uid).maybeSingle();
    if (profileError) throw new Error('تعذر تحميل ملف الحساب المهني.');
    if (!profile) throw new Error('لم يُعثر على ملف Doctor DZ لهذا الحساب.');
    setCategory(profile.category);
    setProfileStatus(profile.status);
    setStatusError('');
    try {
      const { data, error: statusRequestError } = await invokeFirebaseFunction(activeUser, 'admin-operations', {
        body: { action: 'verification-status' },
      });
      if (statusRequestError) {
        let detail = statusRequestError.message;
        if (statusRequestError.context instanceof Response) {
          try {
            const payload = await statusRequestError.context.json() as { error?: string };
            detail = payload.error ?? detail;
          } catch {
            // Keep the function error when the response has no JSON details.
          }
        }
        throw new Error(detail);
      }
      if (data?.error) throw new Error(String(data.error));
      setSubmission((data?.submission ?? null) as VerificationStatus);
    } catch (caught) {
      setSubmission(null);
      setStatusError(caught instanceof Error ? caught.message : 'تعذر تحميل حالة طلب التحقق.');
    }
  };

  useEffect(() => {
    const app = getFirebaseApp();
    if (!app) {
      setError('إعداد تسجيل الدخول غير مكتمل.');
      setLoading(false);
      return;
    }
    let active = true;
    const unsubscribe = onAuthStateChanged(getAuth(app), async (nextUser) => {
      setUser(nextUser);
      setError('');
      if (!nextUser) {
        setLoading(false);
        setSubmission(null);
        setStatusError('');
        return;
      }
      setLoading(true);
      try {
        await refresh(nextUser);
      } catch (caught) {
        if (active) setError(caught instanceof Error ? caught.message : 'تعذر تحميل حالة التحقق.');
      } finally {
        if (active) setLoading(false);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user || !document) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const token = await user.getIdToken();
      const form = new FormData();
      form.set('license_number', licenseNumber.trim());
      form.set('license_type', licenseType.trim());
      form.set('document', document);
      const { data, error: requestError } = await requireSupabaseClient().functions.invoke('admin-operations', {
        body: form,
        headers: { Authorization: `Bearer ${token}` },
      });
      if (requestError) {
        let detail = requestError.message;
        if (requestError.context instanceof Response) {
          try {
            const payload = await requestError.context.json() as { error?: string };
            detail = payload.error || detail;
          } catch {
            // Fall back to the function error message.
          }
        }
        throw new Error(detail);
      }
      if (data?.error) throw new Error(data.error);
      setMessage('تم استلام طلبك بأمان. ستظهر حالة المراجعة هنا بعد إرسال القرار.');
      setLicenseNumber('');
      setLicenseType('');
      setDocument(null);
      const picker = documentRef.current;
      if (picker) picker.value = '';
      await refresh(user);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر إرسال طلب التحقق.');
    } finally {
      setBusy(false);
    }
  };
  const canSubmit = category in categoryNames && profileStatus === 'pending' && submission?.status !== 'pending';
  const guidance = documentGuidance[category];
  const date = submission?.submitted_at
    ? new Intl.DateTimeFormat('ar-DZ', { dateStyle: 'long' }).format(new Date(submission.submitted_at))
    : '';

  return (
    <main className="verification-root min-h-screen px-4 py-10 sm:py-16">
      <div className="verification-shell">
        <header className="verification-header">
          <Link className="verification-brand" href="/"><span>DZ</span><strong>Doctor DZ</strong></Link>
          <span className="verification-private"><span /> بياناتك المهنية خاصة</span>
        </header>
        <section className="verification-card">
          <div className="verification-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3 20 6v5c0 5-3.3 8.5-8 10-4.7-1.5-8-5-8-10V6z" /><path d="m9 12 2 2 4-4" /></svg>
          </div>
          <p className="verification-kicker">الاعتماد المهني</p>
          <h1>إرسال مستند التحقق</h1>
          <p className="verification-intro">أرسل رقم الترخيص ووثيقته لإتمام مراجعة الحساب. لن تُعرض هذه الوثيقة إلا لمسؤول مخوّل عبر رابط خاص قصير الصلاحية.</p>

          {loading ? <Notice>جارٍ التحقق من الحساب…</Notice> : !user ? (
            <div className="verification-state">
              <Notice>سجّل الدخول أولاً إلى حسابك المهني لإرسال مستند التحقق.</Notice>
              <Link className="verification-action" href="/auth">الانتقال إلى تسجيل الدخول</Link>
            </div>
          ) : error ? (
            <div className="verification-state"><Notice kind="error">{error}</Notice></div>
          ) : (
            <div className="verification-state">
              {category in categoryNames && <div className="verification-category"><span>الفئة المهنية</span><strong>{categoryNames[category]}</strong></div>}
              {message && <Notice kind="success">{message}</Notice>}
              {error && <Notice kind="error">{error}</Notice>}
              {statusError && (
                <Notice kind="error">
                  تعذر تحميل حالة الطلب: {statusError} يمكنك إرسال الوثيقة الآن؛ سيتحقق الخادم من وجود طلب قيد المراجعة قبل قبول الإرسال.
                </Notice>
              )}
              {submission?.status === 'pending' && (
                <Notice>طلبك قيد المراجعة منذ {date}. لا حاجة لإرساله مرة أخرى؛ يمكنك العودة لاحقاً لمتابعة الحالة.</Notice>
              )}
              {submission?.status === 'approved' && <Notice kind="success">تم اعتماد حسابك المهني. يمكنك متابعة استخدام خدمات Doctor DZ.</Notice>}
              {submission?.status === 'rejected' && (
                <Notice kind="error">
                  <strong>لم يُعتمد الطلب السابق.</strong>
                  {submission.review_reason && <span> السبب: {submission.review_reason}</span>}
                  <span> أرسل مستنداً مصححاً لبدء مراجعة جديدة.</span>
                </Notice>
              )}
              {!categoryNames[category] && <Notice kind="error">هذا النموذج متاح لحسابات الأطباء والمختبرات والصيدليات فقط.</Notice>}
              {profileStatus === 'blocked' && <Notice kind="error">الحساب متوقف حالياً. تواصل مع الدعم قبل إرسال مستندات أخرى.</Notice>}
              {profileStatus === 'ready' && submission?.status !== 'approved' && <Notice kind="success">الحساب نشط بالفعل ولا يحتاج إلى مستند تحقق جديد.</Notice>}
              {canSubmit && (
                <form className="verification-form" onSubmit={submit}>
                  <p className="text-sm leading-7 text-slate-600">{guidance?.note}</p>
                  <label htmlFor="license-type">{guidance?.type ?? 'نوع الترخيص أو الجهة المانحة'}</label>
                  <input id="license-type" value={licenseType} onChange={(event) => setLicenseType(event.target.value)} maxLength={100} required placeholder={guidance?.placeholder ?? 'أدخل نوع الترخيص'} />
                  <label htmlFor="license-number">رقم الترخيص</label>
                  <input id="license-number" value={licenseNumber} onChange={(event) => setLicenseNumber(event.target.value)} maxLength={80} required placeholder="أدخل الرقم كما يظهر في الوثيقة" />
                  <label htmlFor="license-document">صورة الوثيقة أو ملف PDF</label>
                  <input
                    id="license-document"
                    ref={(element) => { documentRef.current = element; }}
                    type="file"
                    accept="application/pdf,image/jpeg,image/png"
                    required
                    onChange={(event) => {
                      const selected = event.target.files?.[0] ?? null;
                      if (selected && selected.size > 5 * 1024 * 1024) {
                        setDocument(null);
                        event.target.value = '';
                        setError('حجم المستند يتجاوز الحد الأقصى البالغ ٥ ميغابايت.');
                        return;
                      }
                      if (selected && !['application/pdf', 'image/jpeg', 'image/png'].includes(selected.type)) {
                        setDocument(null);
                        event.target.value = '';
                        setError('الصيغ المقبولة للمستند هي PDF وJPG وPNG.');
                        return;
                      }
                      setError('');
                      setDocument(selected);
                    }}
                  />
                  <small>الحد الأقصى ٥ ميغابايت. الصيغ المقبولة: PDF وJPG وPNG.</small>
                  <button type="submit" className="verification-action" disabled={busy || !document}>{busy ? 'جارٍ الإرسال…' : 'إرسال للمراجعة الآمنة'}</button>
                </form>
              )}
            </div>
          )}
          <footer className="verification-footer"><Link href="/">الرئيسية</Link><Link href="/admin">دخول لوحة الإدارة</Link><span>لا نطلب أو نعرض نتائجك الطبية ضمن التحقق المهني.</span></footer>
        </section>
      </div>
    </main>
  );
}
