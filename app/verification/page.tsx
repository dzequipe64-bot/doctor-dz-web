'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { invokeFirebaseFunction, requireSupabaseClient } from '@/lib/supabase';
import { algerianWilayas } from '@/lib/wilayas';
import { useCommuneOptions } from '@/app/components/commune-select';

type VerificationStatus = {
  status: 'pending' | 'approved' | 'rejected';
  review_reason: string | null;
  submitted_at: string;
  category: string;
} | null;

const categoryNames: Record<string, string> = { doctor: 'طبيب', lab: 'مختبر', pharmacy: 'صيدلية', radiology: 'مركز أشعة' };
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
  radiology: {
    type: 'نوع ترخيص مركز الأشعة',
    placeholder: 'مثال: رخصة استغلال مركز الأشعة أو اعتماد النشاط',
    note: 'أرفق رخصة استغلال مركز الأشعة أو وثيقة اعتماد النشاط باسم الجهة المهنية.',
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
  const [centerName, setCenterName] = useState('');
  const [profileWilaya, setProfileWilaya] = useState('');
  const [responsibleName, setResponsibleName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [centerWilaya, setCenterWilaya] = useState('');
  const [commune, setCommune] = useState('');
  const communeChoices = useCommuneOptions(centerWilaya, commune);
  const [streetAddress, setStreetAddress] = useState('');
  const [equipmentSummary, setEquipmentSummary] = useState('');
  const [document, setDocument] = useState<File | null>(null);
  const documentRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const refresh = async (activeUser: User) => {
    const supabase = requireSupabaseClient();
    const { data: profile, error: profileError } = await supabase
      .from('profiles').select('app_role, category, status, full_name, wilaya').eq('user_id', activeUser.uid).maybeSingle();
    if (profileError) throw new Error('تعذر تحميل ملف الحساب المهني.');
    if (!profile) throw new Error('لم يُعثر على ملف Doctor DZ لهذا الحساب.');
    setCategory(profile.category);
    setProfileStatus(profile.status);
    setCenterName(profile.full_name ?? '');
    setProfileWilaya(profile.wilaya ?? '');
    setCenterWilaya((current) => current || profile.wilaya || '');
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
      if (category === 'radiology') {
        form.set('responsible_person_name', responsibleName.trim());
        form.set('contact_phone', contactPhone.trim());
        form.set('center_wilaya', centerWilaya.trim());
        form.set('commune', commune.trim());
        form.set('street_address', streetAddress.trim());
        form.set('equipment_summary', equipmentSummary.trim());
      }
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
      setResponsibleName('');
      setContactPhone('');
      setCommune('');
      setStreetAddress('');
      setEquipmentSummary('');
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
    ? new Intl.DateTimeFormat('ar-DZ-u-nu-latn', { dateStyle: 'long' }).format(new Date(submission.submitted_at))
    : '';

  return (
    <main className="verification-root min-h-screen px-4 py-10 sm:py-16">
      <div className="verification-shell">
        <header className="verification-header">
          <Link className="verification-brand" href="/"><span className="dz-logo-mark"><img src="/logo-mark.png" alt="" /></span><strong>Doctor DZ</strong></Link>
          <span className="verification-private"><span /> بياناتك المهنية خاصة</span>
        </header>
        <section className="verification-card">
          <div className="verification-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3 20 6v5c0 5-3.3 8.5-8 10-4.7-1.5-8-5-8-10V6z" /><path d="m9 12 2 2 4-4" /></svg>
          </div>
          <p className="verification-kicker">الاعتماد المهني</p>
          <h1>إرسال مستند التحقق</h1>
          <p className="verification-intro">أرسل رقم الترخيص ووثيقته لإتمام مراجعة الحساب. لن تُعرض هذه الوثيقة إلا لمسؤول مخوّل عبر رابط خاص قصير الصلاحية.</p>
          <p className="verification-intro">حسابك محفوظ على هذا الجهاز: يمكنك إغلاق الصفحة والعودة لمتابعة التوثيق دون إعادة التسجيل.</p>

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
              {submission?.status === 'approved' && (
                <Notice kind="success">
                  تم اعتماد حسابك المهني. يمكنك متابعة استخدام خدمات Doctor DZ.
                  {category === 'radiology' && (
                    <> <Link className="font-black underline underline-offset-4" href="/radiology">الانتقال إلى بوابة مركز الأشعة</Link></>
                  )}
                </Notice>
              )}
              {submission?.status === 'rejected' && (
                <Notice kind="error">
                  <strong>لم يُعتمد الطلب السابق.</strong>
                  {submission.review_reason && <span> السبب: {submission.review_reason}</span>}
                  <span> أرسل مستنداً مصححاً لبدء مراجعة جديدة.</span>
                </Notice>
              )}
              {(category === 'clinic' || category === 'hospital') && (
                <Notice>
                  {category === 'clinic'
                    ? <>تم إنشاء حساب العيادة. أكمل ملف المؤسسة ووثائقها من <Link className="font-black underline underline-offset-4" href="/clinic">صفحة العيادة</Link>؛ لا يلزم إرسال مستند من هذه الصفحة.</>
                    : <>تم إنشاء حساب المستشفى. أكمل ملف المؤسسة ووثائقها من <Link className="font-black underline underline-offset-4" href="/hospital">صفحة المستشفى</Link>؛ لا يلزم إرسال مستند من هذه الصفحة.</>}
                </Notice>
              )}
              {!categoryNames[category] && category !== 'clinic' && category !== 'hospital' && <Notice kind="error">هذا النموذج متاح للحسابات المهنية المعتمدة فقط.</Notice>}
              {profileStatus === 'blocked' && <Notice kind="error">الحساب متوقف حالياً. تواصل مع الدعم قبل إرسال مستندات أخرى.</Notice>}
              {profileStatus === 'ready' && submission?.status !== 'approved' && <Notice kind="success">الحساب نشط بالفعل ولا يحتاج إلى مستند تحقق جديد.</Notice>}
              {canSubmit && (
                <form className="verification-form" onSubmit={submit}>
                  <p className="text-sm leading-7 text-slate-600">{guidance?.note}</p>
                  {category === 'radiology' && (
                    <>
                      <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
                        <span className="block text-xs font-bold text-slate-500">اسم المركز المسجّل</span>
                        <strong>{centerName || 'غير متاح'}</strong>
                      </div>
                      <label htmlFor="responsible-name">اسم الشخص المسؤول</label>
                      <input id="responsible-name" value={responsibleName} onChange={(event) => setResponsibleName(event.target.value)} maxLength={160} required placeholder="الاسم الكامل لمسؤول المركز" />
                      <label htmlFor="contact-phone">هاتف الاتصال المسؤول</label>
                      <input id="contact-phone" value={contactPhone} onChange={(event) => setContactPhone(event.target.value)} maxLength={32} minLength={6} required type="tel" autoComplete="tel" placeholder="+213 5xx xx xx xx" />
                      <label htmlFor="center-wilaya">ولاية المركز</label>
                      <select id="center-wilaya" value={centerWilaya} onChange={(event) => { setCenterWilaya(event.target.value); setCommune(''); }} required>
                        <option value="">اختر الولاية</option>
                        {algerianWilayas.map((item) => <option key={item} value={item}>{item}</option>)}
                      </select>
                      {profileWilaya && centerWilaya !== profileWilaya && (
                        <small>ستُحدّث هذه الولاية بيانات موقع حساب المركز المهني.</small>
                      )}
                      <label htmlFor="center-commune">البلدية</label>
                      <select id="center-commune" value={commune} onChange={(event) => setCommune(event.target.value)} disabled={communeChoices.disabled} required>
                        <option value="">{communeChoices.placeholder}</option>
                        {communeChoices.options.map((item) => <option key={item} value={item}>{item}</option>)}
                      </select>
                      <label htmlFor="street-address">عنوان الشارع</label>
                      <input id="street-address" value={streetAddress} onChange={(event) => setStreetAddress(event.target.value)} maxLength={300} required placeholder="الحي، اسم الشارع، رقم المؤسسة إن وجد" />
                      <label htmlFor="equipment-summary">ملخص معلوماتي للأجهزة (اختياري)</label>
                      <textarea id="equipment-summary" value={equipmentSummary} onChange={(event) => setEquipmentSummary(event.target.value)} maxLength={500} rows={3} placeholder="ملخص موجز فقط؛ لا يُنشئ هذا الحقل جرداً للأجهزة." />
                    </>
                  )}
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
                        setError('حجم المستند يتجاوز الحد الأقصى البالغ 5 ميغابايت.');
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
                  <small>الحد الأقصى 5 ميغابايت. الصيغ المقبولة: PDF وJPG وPNG.</small>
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
