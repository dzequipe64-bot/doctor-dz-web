'use client';

import { useCallback, useEffect, useState } from 'react';

type Invoke = (body: Record<string, unknown>) => Promise<unknown>;
type Group = 'all' | 'clinic_private' | 'hospital_private' | 'hospital_public';
type Overview = {
  clinics_total: number; hospitals_total: number; clinics_pending: number; hospitals_pending: number;
  documents_required: number; approved: number; rejected: number; suspended: number;
};
type Row = {
  id: string; official_name: string; facility_type: string; wilaya: string | null; verification_status: string;
  access_status: string; submitted_at: string | null; owner_email: string | null;
  documents_total: number; documents_approved: number; required_not_approved: number;
};
type Doc = {
  id: string; doc_type: string; original_name: string; status: 'pending' | 'approved' | 'rejected';
  admin_comment: string | null; uploaded_at: string; expires_at: string | null;
};
type Detail = {
  facility: Record<string, string | number | boolean | null>;
  owner: { email: string | null; phone: string | null; full_name: string; status: string } | null;
  legal: Record<string, string> | null;
  public: Record<string, string> | null;
  director: Record<string, string> | null;
  services: Array<{ code: string; label: string; status: string; requires_authorization: boolean }>;
  requirements: Array<{ doc_type: string; label: string; required: boolean }>;
  documents: Doc[];
  history: Array<{ action: string; from_status: string | null; to_status: string | null; note: string | null; created_at: string }>;
};
type Requirement = { facility_type: string; doc_type: string; label: string; condition_note: string; required: boolean; enabled: boolean };

const typeLabels: Record<string, string> = {
  clinic_private: 'عيادة خاصة', hospital_private: 'مستشفى خاص', hospital_public: 'مستشفى عمومي',
};
const statusLabels: Record<string, string> = {
  DRAFT: 'مسودة', PENDING_REVIEW: 'قيد المراجعة', DOCUMENTS_REQUIRED: 'وثائق مطلوبة',
  APPROVED: 'معتمد', REJECTED: 'مرفوض', SUSPENDED: 'موقوف',
};
const docStatusLabels = { pending: 'بانتظار المراجعة', approved: 'مقبولة', rejected: 'مرفوضة' };
const serviceStatusLabels: Record<string, string> = {
  declared: 'مصرَّح بها', pending_authorization: 'بانتظار الترخيص', approved: 'مرخَّصة', rejected: 'مرفوضة',
};
const fieldLabels: Record<string, string> = {
  commercial_name: 'الاسم التجاري', facility_kind: 'النوع', address: 'العنوان', commune: 'البلدية',
  phone: 'الهاتف', contact_email: 'البريد المهني', website: 'الموقع', working_hours: 'أوقات العمل',
  bed_capacity: 'عدد الأسرّة', room_count: 'عدد الغرف', building_count: 'عدد المباني',
  technical_platform: 'المنصة التقنية', other_services: 'خدمات أخرى',
  legal_form: 'الشكل القانوني', company_name: 'التسمية الاجتماعية', owner_name: 'المالك',
  legal_representative: 'الممثل القانوني', general_director: 'المدير العام', headquarters_address: 'المقر الاجتماعي',
  commercial_register: 'السجل التجاري', nif: 'NIF', nis: 'NIS', other_identifiers: 'معرّفات أخرى',
  supervising_authority: 'الجهة الوصية', director_name: 'مدير المؤسسة', administrative_manager: 'المسؤول الإداري',
  it_manager: 'مسؤول الإعلام الآلي', requester_name: 'طالب الحساب', requester_title: 'صفته',
  requester_phone: 'هاتف الطالب', requester_email: 'بريد الطالب',
  full_name: 'الاسم', specialty: 'التخصص', order_number: 'رقم هيئة الأطباء', email: 'البريد', diploma: 'الشهادة',
};
const formatDate = (value: string | null) => value ? new Date(value).toLocaleDateString('ar-DZ-u-nu-latn') : '—';

function Pairs({ title, data, skip = [] }: { title: string; data: Record<string, string | number | boolean | null> | null; skip?: string[] }) {
  const entries = Object.entries(data ?? {}).filter(([key, value]) => fieldLabels[key] && !skip.includes(key) && value !== '' && value !== null);
  if (!entries.length) return null;
  return (
    <div className="admin-record-wrap">
      <h3 className="admin-subheading">{title}</h3>
      <dl className="admin-record-list">
        {entries.map(([key, value]) => (
          <div className="admin-record" key={key}><dt>{fieldLabels[key]}</dt><dd>{typeof value === 'boolean' ? (value ? 'نعم' : 'لا') : String(value)}</dd></div>
        ))}
      </dl>
    </div>
  );
}

export default function FacilitiesAdmin({ invoke }: { invoke: Invoke }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [group, setGroup] = useState<Group>('all');
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [note, setNote] = useState('');
  const [docComments, setDocComments] = useState<Record<string, string>>({});
  const [requirements, setRequirements] = useState<Requirement[] | null>(null);
  const [newReq, setNewReq] = useState({ facility_type: 'clinic_private', doc_type: '', label: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [alerts, setAlerts] = useState<{ unseen: number; latest: { id: string; facility_id: string; title: string; name: string; created_at: string; seen: boolean }[] } | null>(null);

  const loadAlerts = useCallback(async () => {
    try {
      const data = await invoke({ action: 'facility-alerts' }) as { alerts: NonNullable<typeof alerts> };
      setAlerts(data.alerts);
    } catch {
      // The alert banner is informational; the list below still works.
    }
  }, [invoke]);

  useEffect(() => {
    void loadAlerts();
    const timer = window.setInterval(() => void loadAlerts(), 60000);
    return () => window.clearInterval(timer);
  }, [loadAlerts]);

  const markAlertsSeen = async () => {
    try {
      await invoke({ action: 'facility-alerts-seen' });
      await loadAlerts();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحديث التنبيهات.');
    }
  };

  const loadList = useCallback(async () => {
    try {
      const [overviewData, listData] = await Promise.all([
        invoke({ action: 'facility-overview' }) as Promise<{ overview: Overview }>,
        invoke({ action: 'facility-list', group, status, search }) as Promise<{ facilities: Row[] }>,
      ]);
      setOverview(overviewData.overview);
      setRows(listData.facilities);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحميل المؤسسات.');
    }
  }, [invoke, group, status, search]);

  const loadDetail = useCallback(async (id: string) => {
    try {
      const data = await invoke({ action: 'facility-detail', facility_id: id }) as { detail: Detail };
      setDetail(data.detail);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحميل الملف.');
    }
  }, [invoke]);

  useEffect(() => { void loadList(); }, [loadList]);
  useEffect(() => { if (selected) void loadDetail(selected); else setDetail(null); }, [selected, loadDetail]);

  const run = async (body: Record<string, unknown>, success: string) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await invoke(body);
      setMessage(success);
      setNote('');
      if (selected) await loadDetail(selected);
      await loadList();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تنفيذ العملية.');
    } finally {
      setBusy(false);
    }
  };

  const decide = (decision: string, success: string) =>
    run({ action: 'facility-review', facility_id: selected, decision, note }, success);

  const openDocument = async (id: string) => {
    setError('');
    try {
      const data = await invoke({ action: 'facility-document-url', document_id: id }) as { url: string };
      window.open(data.url, '_blank', 'noopener,noreferrer');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر فتح الوثيقة.');
    }
  };

  const loadRequirements = async () => {
    try {
      const data = await invoke({ action: 'facility-requirements' }) as { requirements: Requirement[] };
      setRequirements(data.requirements);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحميل الوثائق المطلوبة.');
    }
  };

  const saveRequirement = async (req: Requirement) => {
    await run({ action: 'facility-save-requirement', ...req }, 'حُفظت قائمة الوثائق.');
    await loadRequirements();
  };

  const labelFor = (docType: string) => detail?.requirements.find((r) => r.doc_type === docType)?.label ?? docType;
  const facility = detail?.facility;
  const state = String(facility?.verification_status ?? '');

  const metrics: Array<[string, number | undefined]> = [
    ['عيادات خاصة', overview?.clinics_total], ['مستشفيات', overview?.hospitals_total],
    ['عيادات قيد المراجعة', overview?.clinics_pending], ['مستشفيات قيد المراجعة', overview?.hospitals_pending],
    ['وثائق مطلوبة', overview?.documents_required], ['معتمدة', overview?.approved],
    ['مرفوضة', overview?.rejected], ['موقوفة', overview?.suspended],
  ];

  return (
    <div className="admin-operation-stack">
      <section aria-label="مؤشرات المؤسسات الصحية" className="admin-metrics">
        {metrics.map(([label, value]) => (
          <article className="admin-metric" key={label}><span className="admin-metric-label">{label}</span><strong>{value ?? '—'}</strong></article>
        ))}
      </section>
      {alerts && alerts.unseen > 0 && (
        <section role="status" aria-live="polite" className="admin-panel admin-full-panel">
          <div className="admin-panel-heading"><h2>تنبيهات جديدة ({alerts.unseen})</h2></div>
          <ul>
            {alerts.latest.filter((item) => !item.seen).map((item) => (
              <li key={item.id}>
                <button type="button" className="admin-secondary" onClick={() => { setSelected(item.facility_id); void markAlertsSeen(); }}>{item.title}{item.name ? ` — ${item.name}` : ''}</button>
              </li>
            ))}
          </ul>
          <button type="button" className="admin-secondary" onClick={() => void markAlertsSeen()}>تحديد الكل كمقروء</button>
        </section>
      )}
      {error && <p role="alert" className="admin-monitor-note">{error}</p>}
      {message && <p role="status" className="admin-monitor-note">{message}</p>}

      <section className="admin-panel admin-full-panel">
        <div className="admin-panel-heading"><div><span className="admin-section-index">المؤسسات الصحية</span><h2>العيادات والمستشفيات</h2></div></div>
        <div className="admin-user-filters">
          {([['all', 'الكل'], ['clinic_private', 'عيادات خاصة'], ['hospital_private', 'مستشفيات خاصة'], ['hospital_public', 'مستشفيات عمومية']] as const).map(([key, label]) => (
            <button key={key} type="button" aria-pressed={group === key} className={group === key ? 'admin-primary' : 'admin-secondary'} onClick={() => { setGroup(key); setSelected(null); }}>{label}</button>
          ))}
          <select value={status} onChange={(e) => { setStatus(e.target.value); setSelected(null); }} aria-label="حالة التحقق">
            <option value="all">كل الحالات</option>
            {Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          <input className="admin-search-field" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="بحث بالاسم أو البريد" aria-label="بحث" />
        </div>
        {rows.length ? (
          <div className="admin-user-list">
            {rows.map((row) => (
              <article className="admin-user-row" key={row.id}>
                <div className="admin-user-main">
                  <strong>{row.official_name || 'ملف بلا اسم'}</strong>
                  <span>{typeLabels[row.facility_type]} · {row.wilaya ?? 'بلا ولاية'} · {row.owner_email ?? '—'} · أُرسل {formatDate(row.submitted_at)}</span>
                  <span>الوثائق المقبولة {row.documents_approved}/{row.documents_total}{row.required_not_approved > 0 ? ` · إلزامية غير مقبولة: ${row.required_not_approved}` : ''}</span>
                </div>
                <span className="admin-status-chip">{statusLabels[row.verification_status]}</span>
                <button type="button" className="admin-secondary" onClick={() => setSelected(row.id === selected ? null : row.id)}>{row.id === selected ? 'إغلاق' : 'فتح الملف'}</button>
              </article>
            ))}
          </div>
        ) : <p className="admin-monitor-note">لا توجد مؤسسات مطابقة.</p>}
      </section>

      {selected && detail && facility && (
        <section className="admin-panel admin-full-panel" aria-label="ملف المؤسسة">
          <div className="admin-panel-heading">
            <div><span className="admin-section-index">{typeLabels[String(facility.facility_type)]}</span><h2>{String(facility.official_name || 'ملف بلا اسم')}</h2></div>
            <span className="admin-status-chip">{statusLabels[state]} · الوصول: {String(facility.access_status)}</span>
          </div>
          {detail.owner && <p className="admin-monitor-note">صاحب الحساب: {detail.owner.full_name} · {detail.owner.email ?? 'بلا بريد'} · {detail.owner.phone ?? 'بلا هاتف'}</p>}
          {facility.review_note && <p className="admin-monitor-note">آخر ملاحظة إدارية: {String(facility.review_note)}</p>}
          <Pairs title="المعلومات العامة" data={facility as Record<string, string | number | boolean | null>} />
          <Pairs title="المعلومات القانونية" data={detail.legal} />
          <Pairs title="المعلومات الإدارية (مؤسسة عمومية)" data={detail.public} />
          <Pairs title="المدير التقني" data={detail.director} />

          <h3 className="admin-subheading">الخدمات</h3>
          <div className="admin-record-list">
            {detail.services.map((service) => (
              <div className="admin-record" key={service.code}>
                <span>{service.label} — {serviceStatusLabels[service.status]}</span>
                {service.requires_authorization && (
                  <span className="admin-review-actions">
                    <button type="button" className="admin-approve" disabled={busy || service.status === 'approved'} onClick={() => void run({ action: 'facility-service-review', facility_id: selected, service_code: service.code, decision: 'approved' }, 'رُخِّصت الخدمة.')}>ترخيص</button>
                    <button type="button" className="admin-reject small" disabled={busy || service.status === 'rejected'} onClick={() => void run({ action: 'facility-service-review', facility_id: selected, service_code: service.code, decision: 'rejected' }, 'رُفضت الخدمة.')}>رفض</button>
                  </span>
                )}
              </div>
            ))}
          </div>

          <h3 className="admin-subheading">الوثائق</h3>
          <div className="admin-verification-list">
            {detail.documents.length === 0 && <p className="admin-monitor-note">لم تُرفع وثائق.</p>}
            {detail.documents.map((doc) => (
              <article className="admin-verification-card" key={doc.id}>
                <div className="admin-verification-top">
                  <h3>{labelFor(doc.doc_type)}</h3>
                  <p>{doc.original_name}<span>·</span>{formatDate(doc.uploaded_at)}<span>·</span>{docStatusLabels[doc.status]}{doc.expires_at ? ` · تنتهي ${formatDate(doc.expires_at)}` : ''}</p>
                </div>
                {doc.admin_comment && <p className="admin-monitor-note">تعليق: {doc.admin_comment}</p>}
                <textarea aria-label="تعليق على الوثيقة" placeholder="تعليق (إلزامي عند الرفض)" value={docComments[doc.id] ?? ''} onChange={(e) => setDocComments((c) => ({ ...c, [doc.id]: e.target.value }))} maxLength={500} />
                <div className="admin-review-actions">
                  <button type="button" className="admin-secondary" onClick={() => void openDocument(doc.id)}>فتح الوثيقة</button>
                  <button type="button" className="admin-approve" disabled={busy} onClick={() => void run({ action: 'facility-document-review', document_id: doc.id, decision: 'approved', comment: docComments[doc.id] ?? '' }, 'قُبلت الوثيقة.')}>قبول</button>
                  <button type="button" className="admin-reject small" disabled={busy} onClick={() => void run({ action: 'facility-document-review', document_id: doc.id, decision: 'rejected', comment: docComments[doc.id] ?? '' }, 'رُفضت الوثيقة.')}>رفض</button>
                </div>
              </article>
            ))}
          </div>

          <h3 className="admin-subheading">قرار الملف</h3>
          <label className="admin-reason-field">
            <span>ملاحظة للمؤسسة (إلزامية عند الرفض أو طلب الوثائق أو الإيقاف)</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          </label>
          <div className="admin-review-actions">
            {state === 'PENDING_REVIEW' && (
              <>
                <button type="button" className="admin-approve" disabled={busy} onClick={() => void decide('approve', 'اعتُمد الملف وفُعِّل الحساب.')}>اعتماد</button>
                <button type="button" className="admin-secondary" disabled={busy} onClick={() => void decide('request_documents', 'طُلبت وثائق إضافية.')}>طلب وثائق إضافية</button>
                <button type="button" className="admin-reject small" disabled={busy} onClick={() => void decide('reject', 'رُفض الملف.')}>رفض</button>
              </>
            )}
            {state === 'APPROVED' && <button type="button" className="admin-reject small" disabled={busy} onClick={() => void decide('suspend', 'أُوقف الحساب.')}>إيقاف</button>}
            {state === 'SUSPENDED' && <button type="button" className="admin-approve" disabled={busy} onClick={() => void decide('reactivate', 'أُعيد تفعيل الحساب.')}>إعادة التفعيل</button>}
            {state === 'REJECTED' && <button type="button" className="admin-secondary" disabled={busy} onClick={() => void decide('reopen', 'أُعيد فتح الملف.')}>إعادة فتح الملف</button>}
            {state === 'DRAFT' && <span className="admin-monitor-note">لم يُرسل الملف بعد.</span>}
          </div>

          <h3 className="admin-subheading">السجل</h3>
          <div className="admin-audit-list">
            {detail.history.map((entry, index) => (
              <div className="admin-audit-row" key={`${entry.created_at}-${index}`}>
                <span>{entry.action}{entry.from_status || entry.to_status ? ` (${entry.from_status ?? '—'} ← ${entry.to_status ?? '—'})` : ''}{entry.note ? ` — ${entry.note}` : ''}</span>
                <time>{formatDate(entry.created_at)}</time>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="admin-panel admin-full-panel">
        <div className="admin-panel-heading">
          <div><span className="admin-section-index">إعدادات</span><h2>الوثائق المطلوبة لكل نوع مؤسسة</h2></div>
          {requirements === null && <button type="button" className="admin-secondary" onClick={() => void loadRequirements()}>عرض وتعديل</button>}
        </div>
        {requirements && (
          <>
            <p className="admin-monitor-note">الإلزامية تُحدَّد بإرادتك وحسب النصوص السارية؛ لا تفترض المنصة أن وثيقة ما واجبة قانونًا.</p>
            <div className="admin-record-list">
              {requirements.map((req) => (
                <div className="admin-record" key={`${req.facility_type}-${req.doc_type}`}>
                  <span>{typeLabels[req.facility_type]} — {req.label}</span>
                  <span className="admin-review-actions">
                    <label className="admin-form-checkbox"><input type="checkbox" checked={req.required} disabled={busy} onChange={(e) => void saveRequirement({ ...req, required: e.target.checked })} /> إلزامية</label>
                    <label className="admin-form-checkbox"><input type="checkbox" checked={req.enabled} disabled={busy} onChange={(e) => void saveRequirement({ ...req, enabled: e.target.checked })} /> مفعّلة</label>
                  </span>
                </div>
              ))}
            </div>
            <form className="admin-entity-form" onSubmit={(e) => { e.preventDefault(); void saveRequirement({ ...newReq, condition_note: '', required: false, enabled: true }); setNewReq((c) => ({ ...c, doc_type: '', label: '' })); }}>
              <select value={newReq.facility_type} onChange={(e) => setNewReq((c) => ({ ...c, facility_type: e.target.value }))} aria-label="نوع المؤسسة">
                {Object.entries(typeLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
              <input dir="ltr" value={newReq.doc_type} onChange={(e) => setNewReq((c) => ({ ...c, doc_type: e.target.value }))} placeholder="doc_type_code" pattern="[a-z0-9_]{2,60}" required aria-label="رمز الوثيقة" />
              <input value={newReq.label} onChange={(e) => setNewReq((c) => ({ ...c, label: e.target.value }))} placeholder="اسم الوثيقة" minLength={2} maxLength={160} required aria-label="اسم الوثيقة" />
              <button type="submit" className="admin-primary" disabled={busy}>إضافة وثيقة مطلوبة</button>
            </form>
          </>
        )}
      </section>
    </div>
  );
}
