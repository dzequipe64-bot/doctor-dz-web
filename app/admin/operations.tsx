'use client';

import { useEffect, useState } from 'react';
import { getAuth } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { requireSupabaseClient } from '@/lib/supabase';
import { algerianWilayas } from '@/lib/wilayas';
import { TriageNote, type TriageFlag } from './triage';

type Section = 'finance' | 'content' | 'reports';
type Plan = { id: string; plan_key: string; name: string; description: string; audience: 'patient_advanced' | 'professional_advertising' | 'doctor' | 'pharmacy' | 'lab' | 'radiology'; duration_months: 1 | 6 | 12; price_dzd: number; promo_price_dzd: number | null; enabled: boolean };
type AdminUser = { user_id: string; full_name: string; category: string; status: string; wilaya: string | null; specialty: string | null; directory_visible: boolean };
type Banner = { id: string; title: string; body: string; destination_url: string; active: boolean; starts_at: string | null; ends_at: string | null };
type ManualPaymentRequest = {
  id: string;
  submitted_at: string;
  user: { full_name: string; email: string; category: string; wilaya: string | null } | null;
  amount_dzd: number | null;
  plan: { name: string } | null;
  triage?: TriageFlag | null;
};
type SubscriptionGrantUser = { user_id: string; full_name: string; email: string | null; category: 'doctor' | 'pharmacy' | 'lab' | 'radiology' };

async function invoke(body: Record<string, unknown>) {
  const app = getFirebaseApp();
  const user = app ? getAuth(app).currentUser : null;
  if (!user) throw new Error('انتهت جلسة الدخول. سجّل الدخول مجدداً.');
  const token = await user.getIdToken();
  const { data, error } = await requireSupabaseClient().functions.invoke('admin-operations', {
    body,
    headers: { Authorization: `Bearer ${token}` },
  });
  if (error || data?.error) {
    if (error?.context instanceof Response) {
      const payload = await error.context.json().catch(() => ({})) as { error?: string };
      throw new Error(payload.error ?? error.message);
    }
    throw new Error(data?.error ?? error?.message ?? 'تعذر إكمال العملية.');
  }
  return data;
}

function notice(message: string, error: boolean) {
  return <p role={error ? 'alert' : 'status'} className={`rounded-xl border px-4 py-3 text-sm leading-7 ${error ? 'border-rose-200 bg-rose-50 text-rose-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>{message}</p>;
}

function money(value: number) { return `${new Intl.NumberFormat('ar-DZ-u-nu-latn').format(value)} دج`; }
function localDateTime(value: string | null) { return value ? new Date(value).toLocaleString('ar-DZ-u-nu-latn') : '—'; }
function dayString(date: Date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; }
function statusName(value: string) {
  return ({
    pending: 'قيد الدفع',
    processing: 'قيد المعالجة',
    paid: 'مدفوع',
    failed: 'فشل الدفع',
    canceled: 'ملغى',
    active: 'نشط',
    expired: 'منتهي',
    recorded: 'سُجل المرجع',
    completed: 'مكتمل خارجياً',
  } as Record<string, string>)[value] ?? value;
}

export default function AdminOperations({ section }: { section: Section }) {
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);
  const [nonce, setNonce] = useState(0);
  useEffect(() => { setError(''); setSuccess(''); }, [section]);
  const run = async (operation: () => Promise<void>, successText: string) => {
    setBusy(true); setError(''); setSuccess('');
    try { await operation(); setSuccess(successText); setNonce((value) => value + 1); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'تعذر إكمال العملية.'); }
    finally { setBusy(false); }
  };
  return <div className="admin-operation-stack">
    {error && notice(error, true)}{success && notice(success, false)}
    {section === 'finance' && <FinancePanel nonce={nonce} busy={busy} run={run} reload={() => setNonce((value) => value + 1)} />}
    {section === 'content' && <ContentPanel nonce={nonce} busy={busy} run={run} />}
    {section === 'reports' && <ReportsPanel nonce={nonce} />}
  </div>;
}

function FinancePanel({ nonce, busy, run, reload }: { nonce: number; busy: boolean; run: (fn: () => Promise<void>, text: string) => Promise<void>; reload: () => void }) {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [attempts, setAttempts] = useState<Record<string, unknown>[]>([]);
  const [subscriptions, setSubscriptions] = useState<Record<string, unknown>[]>([]);
  const [refunds, setRefunds] = useState<Record<string, unknown>[]>([]);
  const [manualPayments, setManualPayments] = useState<ManualPaymentRequest[]>([]);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [appliedFilters, setAppliedFilters] = useState({ query: '', status: '' });
  const [editing, setEditing] = useState<Plan | null>(null);
  const [refundPayment, setRefundPayment] = useState('');
  const [refundStatus, setRefundStatus] = useState('recorded');
  const [refundReference, setRefundReference] = useState('');
  const [refundNote, setRefundNote] = useState('');
  const [loadError, setLoadError] = useState('');
  const [loadingData, setLoadingData] = useState(true);
  const [grantSearch, setGrantSearch] = useState('');
  const [grantCandidates, setGrantCandidates] = useState<SubscriptionGrantUser[]>([]);
  const [selectedGrantUser, setSelectedGrantUser] = useState<SubscriptionGrantUser | null>(null);
  const [grantPlanId, setGrantPlanId] = useState('');
  const [grantReason, setGrantReason] = useState('');
  const [grantSearchBusy, setGrantSearchBusy] = useState(false);
  const [grantSearchError, setGrantSearchError] = useState('');
  useEffect(() => {
    let active = true;
    setLoadingData(true);
    setLoadError('');
    void Promise.all([
      invoke({ action: 'finance-data', query: appliedFilters.query, status: appliedFilters.status }),
      invoke({ action: 'manual-payment-queue' }),
    ]).then(([data, queueData]) => {
      if (!active) return;
      setPlans(data.plans); setAttempts(data.attempts); setSubscriptions(data.subscriptions); setRefunds(data.refunds);
      setManualPayments(queueData.requests);
    }).catch((caught) => {
      if (active) setLoadError(caught instanceof Error ? caught.message : String(caught));
    }).finally(() => { if (active) setLoadingData(false); });
    return () => { active = false; };
  }, [nonce, appliedFilters]);

  const savePlan = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const price = Number(form.get('price'));
    const promo = String(form.get('promo') ?? '').trim();
    const plan = {
      action: 'save-plan',
      plan_id: editing?.id ?? null,
      plan_key: String(form.get('plan_key') ?? '').trim(),
      name: String(form.get('name') ?? '').trim(),
      description: String(form.get('description') ?? '').trim(),
      audience: String(form.get('audience') ?? ''),
      duration_months: Number(form.get('duration')),
      price_dzd: price,
      promo_price_dzd: promo ? Number(promo) : null,
      enabled: form.get('enabled') === 'on',
    };
    if (!Number.isSafeInteger(price) || price < 1 || (promo && (!Number.isSafeInteger(Number(promo)) || Number(promo) < 1 || Number(promo) > price))) {
      setLoadError('أدخل أسعاراً صحيحة بالدينار؛ السعر الترويجي لا يتجاوز السعر الأساسي.'); return;
    }
    void run(async () => { await invoke(plan); setEditing(null); }, editing ? 'تم تحديث الخطة مع تسجيل التدقيق.' : 'تم إنشاء الخطة مع تسجيل التدقيق.');
  };

  const searchGrantUsers = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setGrantSearchError('');
    setGrantCandidates([]);
    setSelectedGrantUser(null);
    setGrantSearchBusy(true);
    try {
      const data = await invoke({ action: 'subscription-user-search', query: grantSearch });
      setGrantCandidates(data.users);
      if (!data.users.length) setGrantSearchError('لا توجد حسابات مهنية موثقة تطابق البحث.');
    } catch (caught) {
      setGrantSearchError(caught instanceof Error ? caught.message : 'تعذر البحث عن الحساب.');
    } finally {
      setGrantSearchBusy(false);
    }
  };

  const grantSubscription = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const plan = plans.find((candidate) => candidate.id === grantPlanId && candidate.enabled &&
      ['doctor', 'pharmacy', 'lab', 'radiology'].includes(candidate.audience));
    if (!selectedGrantUser || !plan || grantReason.trim().length < 3) {
      setGrantSearchError('اختر حساباً مهنياً وخطة متاحة، واكتب سبب المنح.');
      return;
    }
    if (!window.confirm(`منح ${plan.name} إلى ${selectedGrantUser.full_name}؟ ستُضاف المدة بعد أي اشتراك نشط قائم.`)) return;
    void run(async () => {
      await invoke({
        action: 'grant-subscription',
        user_id: selectedGrantUser.user_id,
        plan_id: plan.id,
        reason: grantReason.trim(),
      });
      setSelectedGrantUser(null);
      setGrantCandidates([]);
      setGrantSearch('');
      setGrantReason('');
    }, 'تم منح الاشتراك أو تمديده مع تسجيل التدقيق. لا يُسجل كإيراد مدفوع.');
  };

  return <>
    <section className="admin-panel admin-full-panel">
      <div className="admin-panel-heading"><div><span className="admin-section-index">كتالوج الخدمة</span><h2>الخطط والأسعار</h2></div><span className="admin-quiet-chip">{loadingData || loadError ? '\u2014' : plans.length}</span></div>
      <p className="admin-monitor-note">الخطة المعطلة تبقى محفوظة للعمليات التاريخية ولا يمكن اختيارها لمنح اشتراك إداري.</p>
      <form key={editing?.id ?? 'new-plan'} className="admin-entity-form" onSubmit={savePlan}>
        <label>معرّف الخطة<input name="plan_key" required minLength={3} maxLength={80} pattern="[a-z0-9_-]+" defaultValue={editing?.plan_key ?? ''} /></label>
        <label>الاسم<input name="name" required minLength={2} maxLength={120} defaultValue={editing?.name ?? ''} /></label>
        <label>الفئة<select name="audience" defaultValue={editing?.audience ?? 'doctor'}><option value="doctor">الطبيب</option><option value="pharmacy">الصيدلية</option><option value="lab">المخبر</option><option value="radiology">مركز الأشعة</option><option value="patient_advanced">مزايا المريض (خطة سابقة)</option><option value="professional_advertising">المختبر/الصيدلية (خطة سابقة)</option></select></label>
        <label>المدة<select name="duration" defaultValue={editing?.duration_months === 12 ? 12 : 1}><option value={1}>شهر</option><option value={12}>سنة</option></select></label>
        <label>السعر الأساسي (دج)<input name="price" type="number" min={1} max={100000000} step={1} required defaultValue={editing?.price_dzd ?? ''} /></label>
        <label>السعر الترويجي (اختياري)<input name="promo" type="number" min={1} max={100000000} step={1} defaultValue={editing?.promo_price_dzd ?? ''} /></label>
        <label className="admin-form-wide">الوصف<input name="description" maxLength={1000} defaultValue={editing?.description ?? ''} /></label>
        <label className="admin-form-checkbox"><input name="enabled" type="checkbox" defaultChecked={editing?.enabled ?? true} /> متاحة للعامة</label>
        <div className="admin-form-actions"><button className="admin-primary compact" disabled={busy}>{editing ? 'حفظ التعديلات' : 'إضافة الخطة'}</button>{editing && <button type="button" className="admin-secondary" onClick={() => setEditing(null)}>إلغاء</button>}</div>
      </form>
      {loadError && notice(loadError, true)}
      {loadingData && <p role="status" className="admin-empty-inline">جارٍ تحميل الخطط والسجلات المالية…</p>}
      <div className="admin-record-list">{plans.map((plan) => <article className="admin-record" key={plan.id}>
        <div><strong>{plan.name}</strong><span>{({ doctor: 'للطبيب', pharmacy: 'للصيدلية', lab: 'للمخبر', radiology: 'لمركز الأشعة', patient_advanced: 'للمريض (سابق)', professional_advertising: 'للمهنيين (سابق)' })[plan.audience]} · {plan.duration_months === 1 ? 'شهري' : plan.duration_months === 6 ? '6 أشهر' : 'سنوي'} · {money(plan.promo_price_dzd ?? plan.price_dzd)}</span></div>
        <span className={`admin-status-chip ${plan.enabled ? 'status-ready' : 'status-blocked'}`}>{plan.enabled ? 'منشورة' : 'معطلة'}</span>
        <button className="admin-secondary small" type="button" onClick={() => setEditing(plan)}>تعديل</button>
      </article>)}</div>
    </section>
    <section className="admin-panel admin-full-panel">
      <div className="admin-panel-heading"><div><span className="admin-section-index">تحويل CCP / بريدي موب</span><h2>إثباتات الدفع قيد المراجعة</h2></div><span className="admin-quiet-chip">{manualPayments.length} طلب</span></div>
      <p className="admin-monitor-note">لا يُفعّل الاشتراك إلا بعد مطابقة التحويل واعتماد القرار. إثبات الدفع خاص ولا يُتاح إلا عبر رابط مؤقت للمسؤول.</p>
      {manualPayments.length ? <div className="admin-record-list">{manualPayments.map((request) =>
        <ManualPaymentReview key={request.id} request={request} busy={busy} run={run} />
      )}</div> : !loadingData && !loadError ? <p className="admin-empty-inline">لا توجد إثباتات تحويل بانتظار المراجعة.</p> : null}
    </section>
    <section className="admin-panel admin-full-panel">
      <div className="admin-panel-heading"><div><span className="admin-section-index">إجراء إداري موثق</span><h2>منح اشتراك أو تمديده</h2></div><span className="admin-quiet-chip">للمهنيين الموثقين</span></div>
      <p className="admin-monitor-note">اختر حساب طبيب أو مخبر أو صيدلية بحالة نشطة. إذا كان لديه اشتراك جارٍ، تبدأ المدة الجديدة بعد نهايته. المنح لا ينشئ دفعة أو إيراداً مدفوعاً.</p>
      <form className="admin-user-filters admin-grant-search" onSubmit={searchGrantUsers}>
        <label className="admin-search-field"><span>البحث بالاسم أو البريد أو معرّف المستخدم</span><input value={grantSearch} onChange={(event) => setGrantSearch(event.target.value)} minLength={2} maxLength={100} required /></label>
        <button type="submit" className="admin-primary compact" disabled={grantSearchBusy}>{grantSearchBusy ? 'جارٍ البحث…' : 'بحث'}</button>
      </form>
      {grantSearchError && <p role="alert" className="admin-grant-feedback">{grantSearchError}</p>}
      {grantCandidates.length > 0 && <div className="admin-grant-candidates" aria-label="الحسابات المهنية المطابقة">
        {grantCandidates.map((candidate) => <button
          type="button"
          key={candidate.user_id}
          className={`admin-grant-candidate${selectedGrantUser?.user_id === candidate.user_id ? ' is-selected' : ''}`}
          onClick={() => { setSelectedGrantUser(candidate); setGrantSearchError(''); }}
        >
          <strong>{candidate.full_name}</strong>
          <span>{candidate.email ?? candidate.user_id} · {({ doctor: 'طبيب', lab: 'مخبر', pharmacy: 'صيدلية', radiology: 'مركز أشعة' })[candidate.category]}</span>
        </button>)}
      </div>}
      {selectedGrantUser && <form className="admin-entity-form admin-grant-subscription" onSubmit={grantSubscription}>
        <div className="admin-grant-selected admin-form-wide">
          <span>الحساب المحدد</span>
          <strong>{selectedGrantUser.full_name}</strong>
          <code>{selectedGrantUser.user_id}</code>
          <button type="button" className="admin-secondary small" onClick={() => setSelectedGrantUser(null)}>تغيير الحساب</button>
        </div>
        <label>الخطة<select required value={grantPlanId} onChange={(event) => setGrantPlanId(event.target.value)}>
          <option value="">اختر خطة مهنية متاحة</option>
          {plans.filter((plan) => plan.enabled && plan.audience === selectedGrantUser.category).map((plan) => <option key={plan.id} value={plan.id}>{plan.name} · {money(plan.promo_price_dzd ?? plan.price_dzd)}</option>)}
        </select></label>
        <label className="admin-form-wide">سبب المنح أو التمديد<textarea required minLength={3} maxLength={500} rows={3} value={grantReason} onChange={(event) => setGrantReason(event.target.value)} placeholder="سبب تشغيلي واضح للمراجعة في سجل التدقيق" /></label>
        <div className="admin-form-actions admin-form-wide"><button className="admin-primary compact" disabled={busy || !grantPlanId || grantReason.trim().length < 3}>منح الاشتراك / تمديده</button></div>
      </form>}
    </section>
    <section className="admin-panel admin-full-panel">
      <div className="admin-panel-heading"><div><span className="admin-section-index">سجلات موثوقة</span><h2>المدفوعات والاشتراكات</h2></div><span className="admin-quiet-chip">آخر 100 سجل</span></div>
      <form className="admin-user-filters" onSubmit={(event) => { event.preventDefault(); setAppliedFilters({ query, status }); reload(); }}>
        <label className="admin-search-field"><span>بحث بالاسم أو البريد أو معرّف المستخدم</span><input value={query} onChange={(event) => setQuery(event.target.value)} maxLength={100} /></label>
        <label><span>الحالة</span><select value={status} onChange={(event) => setStatus(event.target.value)}><option value="">الكل</option>{['pending', 'processing', 'paid', 'failed', 'canceled', 'active', 'expired'].map((value) => <option key={value} value={value}>{statusName(value)}</option>)}</select></label>
        <button className="admin-primary compact">تطبيق</button>
      </form>
      <h3 className="admin-subheading">محاولات الدفع</h3>
      {attempts.length ? <div className="admin-record-list">{attempts.map((attempt) => <article className="admin-record admin-record-wrap" key={String(attempt.id)}>
        <div><strong>{(attempt.user as { full_name?: string } | null)?.full_name ?? 'مستخدم'}</strong><span>{(attempt.plan as { name?: string } | null)?.name ?? 'خطة غير متاحة'} · {money(Number(attempt.amount_dzd))} · {localDateTime(String(attempt.created_at))}</span></div>
        <span className="admin-quiet-chip">{statusName(String(attempt.status))}</span>
        {attempt.status === 'paid' && <button type="button" className="admin-secondary small" onClick={() => setRefundPayment(String(attempt.id))}>تسجيل إحالة استرداد</button>}
      </article>)}</div> : !loadingData && !loadError ? <p className="admin-empty-inline">لا توجد محاولات مطابقة.</p> : null}
      {refundPayment && <form className="admin-entity-form admin-refund-form" onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await invoke({ action: 'record-refund', payment_attempt_id: refundPayment, external_status: refundStatus, reference: refundReference, note: refundNote });
          setRefundPayment(''); setRefundReference(''); setRefundNote('');
        }, 'تم حفظ سجل الإحالة الخارجية للاسترداد.');
      }}>
        <div className="admin-form-wide admin-manual-note">سجل مرجعي يدوي فقط؛ لا ينفّذ تحويل الأموال ولا يثبت عودتها.</div>
        <label>الحالة الخارجية<select value={refundStatus} onChange={(event) => setRefundStatus(event.target.value)}><option value="recorded">تم تسجيل المرجع</option><option value="pending">قيد المتابعة خارجياً</option><option value="completed">مكتمل خارجياً</option><option value="failed">تعذر خارجياً</option></select></label>
        <label>مرجع العملية الخارجية<input required maxLength={200} value={refundReference} onChange={(event) => setRefundReference(event.target.value)} /></label>
        <label className="admin-form-wide">ملاحظة تشغيلية<input maxLength={500} value={refundNote} onChange={(event) => setRefundNote(event.target.value)} /></label>
        <div className="admin-form-actions"><button className="admin-primary compact" disabled={busy}>حفظ السجل</button><button type="button" className="admin-secondary" onClick={() => setRefundPayment('')}>إلغاء</button></div>
      </form>}
      <h3 className="admin-subheading">الاشتراكات</h3>
      {subscriptions.length ? <div className="admin-record-list">{subscriptions.map((subscription) => <article className="admin-record admin-record-wrap" key={String(subscription.id)}>
        <div><strong>{(subscription.user as { full_name?: string } | null)?.full_name ?? 'مستخدم'}</strong><span>{(subscription.plan as { name?: string } | null)?.name ?? 'خطة'} · حتى {localDateTime(String(subscription.ends_at))} · {subscription.source === 'manual_grant' ? 'منحة إدارية' : 'مدفوع'}</span></div>
        <span className={`admin-status-chip ${subscription.status === 'active' ? 'status-ready' : 'status-blocked'}`}>{statusName(String(subscription.status))}</span>
        {subscription.status === 'active' && <button type="button" className="admin-reject small" disabled={busy} onClick={() => {
          if (window.confirm('إلغاء هذا الاشتراك النشط؟ لا يمكن إعادة تفعيله من لوحة الإدارة.')) {
            void run(async () => { await invoke({ action: 'cancel-subscription', subscription_id: subscription.id }); }, 'تم إلغاء الاشتراك وتسجيل الإجراء.');
          }
        }}>إلغاء الاشتراك</button>}
      </article>)}</div> : !loadingData && !loadError ? <p className="admin-empty-inline">لا توجد اشتراكات مطابقة.</p> : null}
      <h3 className="admin-subheading">إحالات الاسترداد اليدوية</h3>
      {refunds.length ? <div className="admin-record-list">{refunds.map((refund) => <article className="admin-record" key={String(refund.id)}>
        <div><strong>{String(refund.reference)}</strong><span>{statusName(String(refund.external_status))} · {String(refund.note || 'دون ملاحظة')} · {localDateTime(String(refund.created_at))}</span></div>
      </article>)}</div> : !loadingData && !loadError ? <p className="admin-empty-inline">لا توجد إحالات استرداد مسجلة.</p> : null}
    </section>
  </>;
}

function ManualPaymentReview({ request, busy, run }: {
  request: ManualPaymentRequest;
  busy: boolean;
  run: (fn: () => Promise<void>, text: string) => Promise<void>;
}) {
  const [proofUrl, setProofUrl] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const applicant = request.user;

  const loadProof = async () => {
    setError('');
    try {
      const data = await invoke({ action: 'manual-payment-proof', submission_id: request.id });
      setProofUrl(data.url);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر فتح إثبات التحويل.');
    }
  };

  const review = (decision: 'approved' | 'rejected') => {
    if (decision === 'rejected' && reason.trim().length < 3) {
      setError('اكتب سبب الرفض (3 أحرف على الأقل).');
      return;
    }
    const confirmation = decision === 'approved'
      ? 'هل تحققت من وصول المبلغ ومطابقة الإثبات؟ سيُفعّل الاشتراك فور الموافقة.'
      : 'هل تريد رفض إثبات التحويل؟ سيُرسل سبب الرفض للمستخدم.';
    if (!window.confirm(confirmation)) return;

    void run(async () => {
      await invoke({
        action: 'review-manual-payment',
        submission_id: request.id,
        decision,
        reason: decision === 'rejected' ? reason.trim() : null,
      });
      setProofUrl('');
      setReason('');
    }, decision === 'approved' ? 'تمت الموافقة وتفعيل الاشتراك مع تسجيل التدقيق.' : 'تم رفض الإثبات وحفظ السبب مع تسجيل التدقيق.');
  };

  return <article className="admin-record admin-record-wrap">
    <div>
      <strong>{applicant?.full_name ?? 'مستخدم'}</strong>
      <span>{applicant?.email ?? 'بريد غير متاح'} · {applicant?.category ?? '—'} · {applicant?.wilaya ?? 'ولاية غير محددة'}</span>
      <span>{request.plan?.name ?? 'خطة غير متاحة'} · {request.amount_dzd === null ? 'المبلغ غير متاح' : money(request.amount_dzd)} · {localDateTime(request.submitted_at)}</span>
    </div>
    <div className="admin-form-wide"><TriageNote flag={request.triage} /></div>
    <button type="button" className="admin-secondary small" disabled={busy} onClick={() => void loadProof()}>إنشاء رابط مؤقت للإثبات</button>
    {proofUrl && <a className="admin-secondary small" href={proofUrl} target="_blank" rel="noopener noreferrer">فتح الإثبات · صالح لدقيقة</a>}
    <label className="admin-form-wide">سبب الرفض<textarea value={reason} onChange={(event) => setReason(event.target.value)} minLength={3} maxLength={500} rows={2} placeholder="يظهر هذا السبب لصاحب الطلب" /></label>
    <button type="button" className="admin-reject small" disabled={busy} onClick={() => review('rejected')}>رفض الإثبات</button>
    <button type="button" className="admin-primary compact" disabled={busy} onClick={() => review('approved')}>موافقة وتفعيل الاشتراك</button>
    {error && <span className="admin-form-wide text-sm text-rose-800" role="alert">{error}</span>}
  </article>;
}

function ContentPanel({ nonce, busy, run }: { nonce: number; busy: boolean; run: (fn: () => Promise<void>, text: string) => Promise<void> }) {
  const [banners, setBanners] = useState<Banner[]>([]);
  const [professionals, setProfessionals] = useState<AdminUser[]>([]);
  const [editing, setEditing] = useState<Banner | null>(null);
  const [loadError, setLoadError] = useState('');
  useEffect(() => {
    void invoke({ action: 'content-data' }).then((data) => {
      setBanners(data.banners); setProfessionals(data.professionals); setLoadError('');
    }).catch((caught) => setLoadError(caught instanceof Error ? caught.message : 'تعذر تحميل المحتوى.'));
  }, [nonce]);
  return <>
    <section className="admin-panel admin-full-panel">
      <div className="admin-panel-heading"><div><span className="admin-section-index">محتوى عام نصي</span><h2>اللافتات والإعلانات</h2></div><span className="admin-quiet-chip">{banners.length} عنصر</span></div>
      <p className="admin-monitor-note">النص العادي فقط؛ الروابط يجب أن تستخدم HTTPS. لا تُقبل شيفرة HTML. أوقات النشر اختيارية وتُطبق من قاعدة البيانات.</p>
      <form key={editing?.id ?? 'new-banner'} className="admin-entity-form" onSubmit={(event) => {
        event.preventDefault(); const form = new FormData(event.currentTarget);
        const values = {
          action: 'save-banner', banner_id: editing?.id ?? null,
          title: String(form.get('title') ?? '').trim(), body: String(form.get('body') ?? '').trim(),
          destination_url: String(form.get('url') ?? '').trim(), active: form.get('active') === 'on',
          starts_at: form.get('starts_at') ? new Date(String(form.get('starts_at'))).toISOString() : null,
          ends_at: form.get('ends_at') ? new Date(String(form.get('ends_at'))).toISOString() : null,
        };
        if (!values.destination_url.startsWith('https://')) { setLoadError('يجب أن يبدأ رابط الوجهة بـ HTTPS.'); return; }
        void run(async () => { await invoke(values); setEditing(null); }, editing ? 'تم تحديث الإعلان.' : 'تم نشر الإعلان مع تسجيل التدقيق.');
      }}>
        <label>العنوان<input name="title" required minLength={2} maxLength={140} defaultValue={editing?.title ?? ''} /></label>
        <label className="admin-form-wide">النص<input name="body" required minLength={1} maxLength={1000} defaultValue={editing?.body ?? ''} /></label>
        <label className="admin-form-wide">رابط HTTPS<input name="url" type="url" required pattern="https://.+" maxLength={2048} dir="ltr" defaultValue={editing?.destination_url ?? ''} /></label>
        <label>يبدأ في<input name="starts_at" type="datetime-local" defaultValue={editing?.starts_at ? editing.starts_at.slice(0, 16) : ''} /></label>
        <label>ينتهي في<input name="ends_at" type="datetime-local" defaultValue={editing?.ends_at ? editing.ends_at.slice(0, 16) : ''} /></label>
        <label className="admin-form-checkbox"><input name="active" type="checkbox" defaultChecked={editing?.active ?? false} /> منشور</label>
        <div className="admin-form-actions"><button className="admin-primary compact" disabled={busy}>{editing ? 'حفظ' : 'إضافة محتوى'}</button>{editing && <button type="button" className="admin-secondary" onClick={() => setEditing(null)}>إلغاء</button>}</div>
      </form>
      {loadError && notice(loadError, true)}
      <div className="admin-record-list">{banners.map((banner) => <article className="admin-record admin-record-wrap" key={banner.id}>
        <div><strong>{banner.title}</strong><span>{banner.body} · {banner.destination_url} · {banner.active ? 'نشط' : 'متوقف'}</span></div>
        <button type="button" className="admin-secondary small" onClick={() => setEditing(banner)}>تعديل</button>
        <button type="button" className="admin-reject small" disabled={busy} onClick={() => {
          if (window.confirm('حذف هذا المحتوى العام نهائياً؟')) void run(async () => { await invoke({ action: 'delete-banner', banner_id: banner.id }); }, 'تم حذف المحتوى وتسجيل التدقيق.');
        }}>حذف</button>
      </article>)}</div>
    </section>
    <section className="admin-panel admin-full-panel">
      <div className="admin-panel-heading"><div><span className="admin-section-index">دليل الخدمات</span><h2>ظهور بيانات المهنيين</h2></div><span className="admin-quiet-chip">حقول عامة محدودة</span></div>
      <p className="admin-monitor-note">يُعرض الاسم والفئة والولاية والتخصص، وما أضافه المهني بنفسه في ملفه التعريفي (صورة وشعار وعنوان وهاتف وخدمات وتجارب). لا يُنشر بريد الحساب أو Firebase UID أو أي معلومة طبية. لا يظهر إلا الحساب المهني الموثّق.</p>
      {professionals.map((profile) => <DirectoryEditor key={profile.user_id} profile={profile} busy={busy} onSave={(values) => run(async () => {
        await invoke({ action: 'set-directory-profile', user_id: profile.user_id, ...values });
      }, 'تم تحديث بيانات الدليل وتسجيل الإجراء.')} />)}
      {!professionals.length && <p className="admin-empty-inline">لا توجد ملفات مهنية.</p>}
    </section>
  </>;
}

function DirectoryEditor({ profile, busy, onSave }: { profile: AdminUser; busy: boolean; onSave: (values: { visible: boolean; wilaya: string; specialty: string }) => Promise<void> }) {
  const [wilaya, setWilaya] = useState(profile.wilaya ?? '');
  const [specialty, setSpecialty] = useState(profile.specialty ?? '');
  const [visible, setVisible] = useState(profile.directory_visible);
  const label = profile.category === 'lab' ? 'مختبر' : profile.category === 'pharmacy' ? 'صيدلية' : profile.category === 'radiology' ? 'مركز أشعة' : 'طبيب';
  return <form className="admin-directory-row" onSubmit={(event) => { event.preventDefault(); void onSave({ visible, wilaya, specialty }); }}>
    <div className="admin-directory-ident"><strong>{profile.full_name}</strong><span>{label} · {profile.status === 'ready' ? 'موثّق' : 'غير موثّق'}</span></div>
    <label>الولاية<select value={wilaya} onChange={(event) => setWilaya(event.target.value)}><option value="">غير محددة</option>{algerianWilayas.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
    <label>التخصص<input maxLength={120} minLength={specialty ? 2 : undefined} value={specialty} onChange={(event) => setSpecialty(event.target.value)} /></label>
    <label className="admin-form-checkbox"><input type="checkbox" checked={visible} onChange={(event) => setVisible(event.target.checked)} /> نشر الملف</label>
    <button className="admin-primary compact" disabled={busy}>حفظ</button>
  </form>;
}

function ReportsPanel({ nonce }: { nonce: number }) {
  const [start, setStart] = useState(() => { const date = new Date(); date.setDate(date.getDate() - 30); return dayString(date); });
  const [end, setEnd] = useState(() => dayString(new Date()));
  const [report, setReport] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setBusy(true); setError('');
    try {
      const exclusiveEnd = new Date(`${end}T00:00:00.000Z`);
      exclusiveEnd.setUTCDate(exclusiveEnd.getUTCDate() + 1);
      const data = await invoke({ action: 'reports', start: new Date(`${start}T00:00:00.000Z`).toISOString(), end: exclusiveEnd.toISOString() });
      setReport(data.report);
    } catch (caught) { setReport(null); setError(caught instanceof Error ? caught.message : 'تعذر إعداد التقرير.'); }
    finally { setBusy(false); }
  };
  useEffect(() => { void load(); }, [nonce]);
  const conversion = report?.free_to_paid as { conversions: number; new_user_denominator: number; rate_percent: number } | undefined;
  const churn = report?.churn as { count: number; denominator: number; rate_percent: number; definition: string } | undefined;
  const revenue = report?.revenue_by_wilaya as { wilaya: string; revenue_dzd: number }[] | undefined;
  return <section className="admin-panel admin-full-panel">
    <div className="admin-panel-heading"><div><span className="admin-section-index">مؤشرات بلا بيانات فردية</span><h2>تقارير المنصة</h2></div><span className="admin-quiet-chip">حتى 366 يوماً</span></div>
    <p className="admin-monitor-note">الفترة بالتوقيت العالمي UTC، النهاية شاملة اليوم المحدد. الإلغاء/الانتهاء يُحتسب churn؛ المقام الاشتراكات النشطة عند البداية مضافاً إليها الاشتراكات الجديدة. التحويل يقيس حسابات الفترة التي دفعت خلالها.</p>
    <form className="admin-report-filters" onSubmit={(event) => { event.preventDefault(); void load(); }}>
      <label>من<input type="date" required value={start} onChange={(event) => setStart(event.target.value)} /></label>
      <label>إلى<input type="date" required value={end} onChange={(event) => setEnd(event.target.value)} /></label>
      <button className="admin-primary compact" disabled={busy}>{busy ? 'جارٍ الحساب…' : 'تحديث التقرير'}</button>
    </form>
    {error && notice(error, true)}
    {report && <>
      <div className="admin-metrics admin-report-metrics">
        <article className="admin-metric"><span className="admin-metric-label">مستخدمون جدد</span><strong>{String(report.new_users)}</strong><span className="admin-metric-hint">في الفترة المحددة</span></article>
        <article className="admin-metric"><span className="admin-metric-label">اشتراكات مدفوعة نشطة</span><strong>{String(report.active_paid_subscriptions)}</strong><span className="admin-metric-hint">حالياً</span></article>
        <article className="admin-metric"><span className="admin-metric-label">التحول من مجاني إلى مدفوع</span><strong>{conversion?.rate_percent ?? 0}%</strong><span className="admin-metric-hint">{conversion?.conversions ?? 0} من {conversion?.new_user_denominator ?? 0}</span></article>
        <article className="admin-metric"><span className="admin-metric-label">معدل التسرب</span><strong>{churn?.rate_percent ?? 0}%</strong><span className="admin-metric-hint">{churn?.count ?? 0} من {churn?.denominator ?? 0}</span></article>
      </div>
      <p className="admin-monitor-note">{churn?.definition}</p>
      <h3 className="admin-subheading">الإيرادات حسب الولاية · دج</h3>
      <div className="admin-revenue-list">{revenue?.map((row) => <div key={row.wilaya} className="admin-revenue-row"><span>{row.wilaya}</span><strong>{money(row.revenue_dzd)}</strong></div>)}
        {!revenue?.some((row) => row.wilaya === 'غير محدد') && <div className="admin-revenue-row"><span>غير محدد</span><strong>0 دج</strong></div>}
      </div>
    </>}
    {!report && !error && <p className="admin-empty-inline">اختر فترة لعرض المؤشرات المحسوبة.</p>}
  </section>;
}
