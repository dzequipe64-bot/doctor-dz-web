'use client';

import Image from 'next/image';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { Notice, Field } from '@/app/phase2-ui';
import { invokeFirebaseFunction, requireSupabaseClient } from '@/lib/supabase';

type ProfileData = {
  blood_group: string | null;
  chronic_conditions: string[];
  allergies: string[];
};
type Measurement = {
  id: string;
  kind: 'glucose' | 'blood_pressure';
  glucose_value: number | null;
  glucose_unit: string | null;
  glucose_context: string | null;
  systolic: number | null;
  diastolic: number | null;
  pulse: number | null;
  measured_at: string;
};
type Medication = {
  id: string;
  name: string;
  dosage: string;
  instructions: string;
  frequency_per_day: number;
  source: 'patient' | 'doctor';
  prescriber_name: string | null;
  start_date: string;
  end_date: string | null;
  is_active: boolean;
  reminder_enabled: boolean;
  reminder_times: string[];
};
type TakenLog = { id: string; medication_id: string; taken_at: string };
type ConsentEvent = {
  id: string;
  authorization_id: string;
  doctor_name: string;
  event: 'issued' | 'redeemed' | 'revoked';
  expires_at: string;
  created_at: string;
};
type ReferralConsent = {
  id: string;
  doctor_name: string;
  expires_at: string;
  used_at: string | null;
  revoked_at: string | null;
  created_at: string;
};
type PatientConversation = {
  id: string;
  doctor_name: string;
  status: 'active' | 'closed';
  last_message: string | null;
  unread_count: number;
  updated_at: string;
};
type ConversationMessage = { id: string; sender_id: string; body: string; read_at: string | null; created_at: string };
type MedicalDocument = {
  id: string;
  storage_path: string;
  file_name: string;
  content_type: string;
  byte_size: number;
  sha256: string;
  created_at: string;
};

const bloodGroups = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const currentDate = () => {
  const date = new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};
const localInputDateTime = () => {
  const date = new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const arabicDate = (value: string) => new Intl.DateTimeFormat('ar-DZ-u-nu-latn', {
  dateStyle: 'medium',
  timeStyle: 'short',
}).format(new Date(value));
const algerianDate = (value: string) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Algiers',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date(value));
const splitItems = (value: string) => value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : 'تعذر إتمام العملية. حاول مجدداً.';
}

async function medicalAction(user: User, action: string, args: Record<string, unknown>) {
  const { data, error } = await invokeFirebaseFunction(user, 'patient-medical-data', {
    body: { action, args },
  });
  if (error) {
    if (error.context instanceof Response) {
      try {
        const payload = await error.context.json() as { error?: string };
        throw new Error(payload.error ?? error.message);
      } catch (caught) {
        if (caught instanceof Error && caught.message !== error.message) throw caught;
      }
    }
    throw new Error(error.message);
  }
  if (data?.error) throw new Error(String(data.error));
  return data;
}

function base64UrlToBytes(value: string) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  return Uint8Array.from(window.atob(padded), (char) => char.charCodeAt(0));
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value.replaceAll('-', '')));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function makeAuthorizationCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0').toUpperCase()).join('').match(/.{1,4}/g)?.join('-') ?? '';
}

function TrendList({ measurements, kind }: { measurements: Measurement[]; kind: Measurement['kind'] }) {
  const rows = measurements.filter((item) => item.kind === kind).slice(0, 7);
  if (!rows.length) {
    return <p className="mt-4 rounded-xl bg-slate-50 px-4 py-5 text-sm leading-6 text-slate-500">لا توجد قياسات مسجلة بعد. أضف أول قراءة لبدء سجلّك الشخصي.</p>;
  }
  return (
    <div className="mt-4">
      <p className="rounded-xl bg-sky-50 px-3 py-2 text-xs leading-5 text-slate-600">أحدث {rows.length} قراءات، مرتبة من الأحدث إلى الأقدم. راجع القيم والتواريخ أدناه؛ هذا السجل للمتابعة الشخصية وليس تشخيصاً.</p>
      <ul className="mt-3 divide-y divide-slate-100">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-2 py-3 text-sm even:bg-slate-50/70">
            <span className="font-bold text-brand-deep">
              {kind === 'glucose'
                ? `${row.glucose_value} ${row.glucose_unit} · ${row.glucose_context === 'fasting' ? 'صائم' : row.glucose_context === 'after_meal' ? 'بعد الطعام' : 'أخرى'}`
                : `${row.systolic}/${row.diastolic} مم زئبق ${row.pulse ? `· النبض ${row.pulse}` : ''}`}
            </span>
            <time dateTime={row.measured_at} className="text-xs text-slate-500">{arabicDate(row.measured_at)}</time>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function MedicationWorkspace({ patientId, user }: { patientId: string; user: User }) {
  const [profile, setProfile] = useState<ProfileData>({ blood_group: null, chronic_conditions: [], allergies: [] });
  const [measurements, setMeasurements] = useState<Measurement[]>([]);
  const [medications, setMedications] = useState<Medication[]>([]);
  const [takenLogs, setTakenLogs] = useState<TakenLog[]>([]);
  const [consentEvents, setConsentEvents] = useState<ConsentEvent[]>([]);
  const [documents, setDocuments] = useState<MedicalDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [bloodGroup, setBloodGroup] = useState('');
  const [conditionsText, setConditionsText] = useState('');
  const [allergiesText, setAllergiesText] = useState('');
  const [glucose, setGlucose] = useState({ value: '', unit: 'mg/dL', context: 'fasting', date: localInputDateTime() });
  const [pressure, setPressure] = useState({ systolic: '', diastolic: '', pulse: '', date: localInputDateTime() });
  const [newMedication, setNewMedication] = useState({ name: '', dosage: '', instructions: '', frequency: '1', start: currentDate(), end: '' });
  const [authorizationDoctorCode, setAuthorizationDoctorCode] = useState('');
  const [oneTimeCode, setOneTimeCode] = useState('');
  const [workspaceDoctorCode, setWorkspaceDoctorCode] = useState('');
  const [workspaceCode, setWorkspaceCode] = useState('');
  const [workspaceConsentId, setWorkspaceConsentId] = useState('');
  const [referralDoctorCode, setReferralDoctorCode] = useState('');
  const [referralCode, setReferralCode] = useState('');
  const [referralConsentId, setReferralConsentId] = useState('');
  const [referralConsents, setReferralConsents] = useState<ReferralConsent[]>([]);
  const [referralConsentsLoading, setReferralConsentsLoading] = useState(false);
  const [referralConsentsError, setReferralConsentsError] = useState('');
  const [conversationDoctorCode, setConversationDoctorCode] = useState('');
  const [patientConversations, setPatientConversations] = useState<PatientConversation[]>([]);
  const [selectedConversationId, setSelectedConversationId] = useState('');
  const [conversationMessages, setConversationMessages] = useState<ConversationMessage[]>([]);
  const [conversationDraft, setConversationDraft] = useState('');
  const [conversationsLoading, setConversationsLoading] = useState(false);
  const [conversationMessagesLoading, setConversationMessagesLoading] = useState(false);
  const [conversationError, setConversationError] = useState('');
  const [conversationListError, setConversationListError] = useState('');
  const [reminderInputs, setReminderInputs] = useState<Record<string, string>>({});
  const [pushConsent, setPushConsent] = useState(false);
  const [pushActive, setPushActive] = useState(false);
  const [emailReminders, setEmailReminders] = useState<{ enabled: boolean; hasEmail: boolean } | null>(null);
  const [documentFile, setDocumentFile] = useState<File | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const supabase = requireSupabaseClient();
      const [profileQuery, measurementQuery, medicationQuery, logQuery, consentQuery, documentQuery] = await Promise.all([
        supabase.from('patient_health_profiles').select('blood_group, chronic_conditions, allergies').eq('patient_id', patientId).maybeSingle(),
        supabase.from('patient_measurements').select('id, kind, glucose_value, glucose_unit, glucose_context, systolic, diastolic, pulse, measured_at').eq('patient_id', patientId).order('measured_at', { ascending: false }).limit(50),
        supabase.from('patient_medications').select('id, name, dosage, instructions, frequency_per_day, source, prescriber_name, start_date, end_date, is_active, reminder_enabled, reminder_times').eq('patient_id', patientId).order('created_at', { ascending: false }),
        supabase.from('medication_taken_logs').select('id, medication_id, taken_at').eq('patient_id', patientId).order('taken_at', { ascending: false }).limit(100),
        supabase.from('prescription_consent_events').select('id, authorization_id, doctor_name, event, expires_at, created_at').eq('patient_id', patientId).order('created_at', { ascending: false }).limit(20),
        supabase.from('patient_medical_documents').select('id, storage_path, file_name, content_type, byte_size, sha256, created_at').eq('patient_id', patientId).order('created_at', { ascending: false }),
      ]);
      const failed = [profileQuery, measurementQuery, medicationQuery, logQuery, consentQuery, documentQuery].find((result) => result.error);
      if (failed?.error) throw new Error(failed.error.message);

      const nextProfile = profileQuery.data as ProfileData | null;
      if (nextProfile) {
        setProfile(nextProfile);
        setBloodGroup(nextProfile.blood_group ?? '');
        setConditionsText(nextProfile.chronic_conditions.join('\n'));
        setAllergiesText(nextProfile.allergies.join('\n'));
      }
      setMeasurements((measurementQuery.data ?? []) as Measurement[]);
      const nextMedications = (medicationQuery.data ?? []) as Medication[];
      setMedications(nextMedications);
      setReminderInputs(Object.fromEntries(nextMedications.map((item) => [item.id, item.reminder_times.join(', ')])));
      setTakenLogs((logQuery.data ?? []) as TakenLog[]);
      setConsentEvents((consentQuery.data ?? []) as ConsentEvent[]);
      setDocuments((documentQuery.data ?? []) as MedicalDocument[]);
    } catch (caught) {
      setError(`تعذر تحميل بيانات الملف الصحي: ${messageOf(caught)}`);
    } finally {
      setLoading(false);
    }
  }, [patientId]);

  const loadReferralConsents = useCallback(async () => {
    setReferralConsentsLoading(true);
    setReferralConsentsError('');
    try {
      const result = await medicalAction(user, 'list_referral_consents', {});
      if (!Array.isArray(result?.data)) throw new Error('استجابة أذونات الإحالة غير صالحة.');
      setReferralConsents(result.data as ReferralConsent[]);
    } catch (caught) {
      setReferralConsentsError(messageOf(caught));
    } finally {
      setReferralConsentsLoading(false);
    }
  }, [user]);

  const loadPatientConversations = useCallback(async () => {
    setConversationsLoading(true);
    setConversationListError('');
    try {
      const result = await medicalAction(user, 'list_conversations', {});
      if (!Array.isArray(result?.data)) throw new Error('استجابة المحادثات غير صالحة.');
      const rows = result.data as PatientConversation[];
      setPatientConversations(rows);
      setSelectedConversationId((current) => current && rows.some((row) => row.id === current) ? current : rows[0]?.id ?? '');
    } catch (caught) {
      setConversationListError(messageOf(caught));
    } finally {
      setConversationsLoading(false);
    }
  }, [user]);

  const loadPatientMessages = useCallback(async (conversationId: string) => {
    if (!conversationId) return;
    setConversationMessagesLoading(true);
    setConversationError('');
    setConversationMessages([]);
    try {
      const result = await medicalAction(user, 'get_messages', { p_conversation_id: conversationId });
      if (!Array.isArray(result?.data)) throw new Error('استجابة الرسائل غير صالحة.');
      setConversationMessages(result.data as ConversationMessage[]);
    } catch (caught) {
      setConversationError(messageOf(caught));
    } finally {
      setConversationMessagesLoading(false);
    }
  }, [user]);

  useEffect(() => { void loadData(); }, [loadData]);
  useEffect(() => { void loadReferralConsents(); }, [loadReferralConsents]);
  useEffect(() => { void loadPatientConversations(); }, [loadPatientConversations]);
  useEffect(() => {
    if (!selectedConversationId) return;
    void (async () => {
      await loadPatientMessages(selectedConversationId);
      await loadPatientConversations();
    })();
  }, [loadPatientConversations, loadPatientMessages, selectedConversationId]);
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    void navigator.serviceWorker.getRegistration('/').then(async (registration) => {
      if (!registration) return;
      const subscription = await registration.pushManager.getSubscription();
      if (!subscription) return;
      const { data, error: statusError } = await invokeFirebaseFunction(user, 'medication-reminders', {
        body: { action: 'status', endpoint: subscription.endpoint },
      });
      if (!statusError && typeof data?.active === 'boolean') setPushActive(data.active);
    }).catch(() => undefined);
  }, [user]);

  useEffect(() => {
    void invokeFirebaseFunction(user, 'medication-reminders', { body: { action: 'email-status' } })
      .then(({ data, error: statusError }) => {
        if (!statusError && typeof data?.enabled === 'boolean') setEmailReminders({ enabled: data.enabled, hasEmail: data.has_email === true });
      })
      .catch(() => undefined);
  }, [user]);

  const medicationTodayCounts = useMemo(() => {
    const today = algerianDate(new Date().toISOString());
    const counts = new Map<string, number>();
    for (const log of takenLogs) {
      if (algerianDate(log.taken_at) === today) counts.set(log.medication_id, (counts.get(log.medication_id) ?? 0) + 1);
    }
    return counts;
  }, [takenLogs]);
  const selectedPatientConversation = patientConversations.find((conversation) => conversation.id === selectedConversationId) ?? null;

  async function saveProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy('profile'); setError(''); setNotice('');
    try {
      await medicalAction(user, 'save_profile', {
        p_blood_group: bloodGroup || null,
        p_chronic_conditions: splitItems(conditionsText),
        p_allergies: splitItems(allergiesText),
      });
      setProfile({ blood_group: bloodGroup || null, chronic_conditions: splitItems(conditionsText), allergies: splitItems(allergiesText) });
      setNotice('تم حفظ معلومات الملف الصحي.');
    } catch (caught) { setError(messageOf(caught)); }
    finally { setBusy(''); }
  }

  async function saveMeasurement(event: React.FormEvent<HTMLFormElement>, kind: 'glucose' | 'blood_pressure') {
    event.preventDefault();
    setBusy(kind); setError(''); setNotice('');
    try {
      const measuredAt = new Date(kind === 'glucose' ? glucose.date : pressure.date);
      if (Number.isNaN(measuredAt.getTime()) || measuredAt > new Date(Date.now() + 5 * 60_000)) throw new Error('تحقق من تاريخ ووقت القياس.');
      if (kind === 'glucose') {
        const numericValue = Number(glucose.value);
        if (!Number.isFinite(numericValue) || numericValue < 1 || numericValue > 2000) throw new Error('أدخل قيمة سكر بين 1 و2000.');
        await medicalAction(user, 'add_measurement', {
          p_kind: 'glucose', p_glucose_value: numericValue, p_glucose_unit: glucose.unit,
          p_glucose_context: glucose.context, p_systolic: null, p_diastolic: null, p_pulse: null,
          p_measured_at: measuredAt.toISOString(),
        });
        setGlucose((current) => ({ ...current, value: '', date: localInputDateTime() }));
      } else {
        const systolic = Number(pressure.systolic);
        const diastolic = Number(pressure.diastolic);
        const pulse = pressure.pulse ? Number(pressure.pulse) : null;
        if (!Number.isInteger(systolic) || systolic < 40 || systolic > 300 ||
          !Number.isInteger(diastolic) || diastolic < 20 || diastolic > 200 ||
          (pulse !== null && (!Number.isInteger(pulse) || pulse < 20 || pulse > 250))) {
          throw new Error('تحقق من الضغط الانقباضي والانبساطي والنبض إن أُدخل.');
        }
        await medicalAction(user, 'add_measurement', {
          p_kind: 'blood_pressure', p_glucose_value: null, p_glucose_unit: null, p_glucose_context: null,
          p_systolic: systolic, p_diastolic: diastolic, p_pulse: pulse, p_measured_at: measuredAt.toISOString(),
        });
        setPressure({ systolic: '', diastolic: '', pulse: '', date: localInputDateTime() });
      }
      setNotice('أُضيف القياس إلى سجلّك.');
      await loadData();
    } catch (caught) { setError(messageOf(caught)); }
    finally { setBusy(''); }
  }

  async function addMedication(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy('medication'); setError(''); setNotice('');
    try {
      await medicalAction(user, 'add_medication', {
        p_name: newMedication.name.trim(), p_dosage: newMedication.dosage.trim(),
        p_instructions: newMedication.instructions.trim(), p_frequency_per_day: Number(newMedication.frequency),
        p_start_date: newMedication.start, p_end_date: newMedication.end || null,
      });
      setNewMedication({ name: '', dosage: '', instructions: '', frequency: '1', start: currentDate(), end: '' });
      setNotice('تمت إضافة الدواء إلى قائمتك الشخصية، دون اعتباره وصفة طبيب.');
      await loadData();
    } catch (caught) { setError(messageOf(caught)); }
    finally { setBusy(''); }
  }

  async function issueAuthorization(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy('authorization'); setError(''); setNotice(''); setOneTimeCode('');
    try {
      const code = makeAuthorizationCode();
      const expiresAt = new Date(Date.now() + 2 * 60 * 60_000);
      await medicalAction(user, 'issue_authorization', {
        p_code_hash: await sha256(code), p_doctor_code: authorizationDoctorCode.trim(),
        p_expires_at: expiresAt.toISOString(),
      });
      setOneTimeCode(code);
      setAuthorizationDoctorCode('');
      setNotice('أُصدر إذن لمرة واحدة للطبيب المحدد، صالح لمدة ساعتين.');
      await loadData();
    } catch (caught) { setError(messageOf(caught)); }
    finally { setBusy(''); }
  }

  async function issueWorkspaceConsent(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy('workspace-consent'); setError(''); setNotice(''); setWorkspaceCode('');
    try {
      const code = makeAuthorizationCode();
      const expiresAt = new Date(Date.now() + 24 * 60 * 60_000);
      const issued = await medicalAction(user, 'issue_workspace_consent', {
        p_code_hash: await sha256(code),
        p_doctor_code: workspaceDoctorCode.trim(),
        p_expires_at: expiresAt.toISOString(),
        p_purpose: 'workspace',
      });
      setWorkspaceConsentId(typeof issued?.data === 'string' ? issued.data : '');
      setWorkspaceCode(code);
      setWorkspaceDoctorCode('');
      setNotice('أُصدر إذن مساحة الطبيب للطبيب المحدد. يمكنك إلغاء صلاحيته من نفس المسار.');
    } catch (caught) { setError(messageOf(caught)); }
    finally { setBusy(''); }
  }

  async function revokeWorkspaceConsent() {
    if (!workspaceConsentId) return;
    setBusy('workspace-revoke'); setError(''); setNotice('');
    try {
      await medicalAction(user, 'revoke_workspace_consent', { p_consent_id: workspaceConsentId });
      setWorkspaceConsentId('');
      setWorkspaceCode('');
      setNotice('أُلغي إذن مساحة الطبيب الحالي.');
    } catch (caught) { setError(messageOf(caught)); }
    finally { setBusy(''); }
  }

  async function issueReferralConsent(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy('referral-consent'); setError(''); setNotice(''); setReferralCode('');
    try {
      const code = makeAuthorizationCode();
      const expiresAt = new Date(Date.now() + 24 * 60 * 60_000);
      const issued = await medicalAction(user, 'issue_referral_consent', {
        p_code_hash: await sha256(code),
        p_doctor_code: referralDoctorCode.trim(),
        p_expires_at: expiresAt.toISOString(),
      });
      setReferralConsentId(typeof issued?.data === 'string' ? issued.data : '');
      setReferralCode(code);
      setReferralDoctorCode('');
      setNotice('أُصدر إذن إحالة محدود للطبيب المحدد، صالح لمدة 24 ساعة ولمرة واحدة.');
      void loadReferralConsents();
    } catch (caught) { setError(messageOf(caught)); }
    finally { setBusy(''); }
  }

  async function revokeReferralConsent(consentId: string) {
    setBusy(`referral-revoke-${consentId}`); setError(''); setNotice('');
    try {
      await medicalAction(user, 'revoke_referral_consent', { p_consent_id: consentId });
      if (referralConsentId === consentId) {
        setReferralConsentId('');
        setReferralCode('');
      }
      setNotice('أُلغي إذن الإحالة، ولم يعد بإمكان الطبيب المستقبِل فتح تفاصيلها.');
      await loadReferralConsents();
    } catch (caught) { setError(messageOf(caught)); }
    finally { setBusy(''); }
  }

  async function startDoctorConversation(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy('conversation-start'); setConversationError(''); setConversationListError(''); setError(''); setNotice('');
    try {
      const started = await medicalAction(user, 'start_conversation', {
        p_doctor_code: conversationDoctorCode.trim(),
      });
      if (typeof started?.data !== 'string') throw new Error('تعذر إنشاء المحادثة.');
      const conversationId = started.data;
      setConversationDoctorCode('');
      setSelectedConversationId(conversationId);
      setNotice('تم فتح محادثة خاصة مع الطبيب الموثّق. لا تستخدمها للطوارئ الطبية.');
      await loadPatientConversations();
      setSelectedConversationId(conversationId);
    } catch (caught) {
      setConversationListError(messageOf(caught));
    } finally {
      setBusy('');
    }
  }

  async function sendPatientMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedConversationId || !conversationDraft.trim()) return;
    setBusy('conversation-message'); setConversationError('');
    try {
      await medicalAction(user, 'send_message', {
        p_conversation_id: selectedConversationId,
        p_body: conversationDraft,
      });
      setConversationDraft('');
      await loadPatientMessages(selectedConversationId);
      await loadPatientConversations();
    } catch (caught) {
      setConversationError(messageOf(caught));
    } finally {
      setBusy('');
    }
  }

  async function closePatientConversation(conversationId: string) {
    setBusy(`conversation-close-${conversationId}`); setConversationError('');
    try {
      await medicalAction(user, 'close_conversation', { p_conversation_id: conversationId });
      setNotice('أُغلقت المحادثة؛ يمكنك بدء محادثة جديدة مع الطبيب عند الحاجة.');
      await loadPatientConversations();
    } catch (caught) {
      setConversationError(messageOf(caught));
    } finally {
      setBusy('');
    }
  }

  async function revokeAuthorization(event: ConsentEvent) {
    if (event.event !== 'issued' || new Date(event.expires_at) <= new Date()) return;
    setBusy(`revoke-${event.authorization_id}`); setError(''); setNotice('');
    try {
      await medicalAction(user, 'revoke_authorization', {
        p_authorization_id: event.authorization_id,
      });
      setNotice('أُلغي الإذن الذي لم يُستخدم بعد.');
      await loadData();
    } catch (caught) { setError(messageOf(caught)); }
    finally { setBusy(''); }
  }

  async function toggleMedication(medication: Medication) {
    setBusy(`active-${medication.id}`); setError(''); setNotice('');
    try {
      await medicalAction(user, 'set_active', {
        p_medication_id: medication.id, p_active: !medication.is_active,
      });
      setNotice(medication.is_active ? 'تم إيقاف الدواء في قائمتك.' : 'تم تفعيل الدواء في قائمتك.');
      await loadData();
    } catch (caught) { setError(messageOf(caught)); }
    finally { setBusy(''); }
  }

  async function recordTaken(medication: Medication) {
    setBusy(`taken-${medication.id}`); setError(''); setNotice('');
    try {
      await medicalAction(user, 'record_taken', {
        p_medication_id: medication.id, p_taken_at: new Date().toISOString(),
      });
      setNotice(`سُجل تناول «${medication.name}».`);
      await loadData();
    } catch (caught) { setError(messageOf(caught)); }
    finally { setBusy(''); }
  }

  async function saveReminder(medication: Medication) {
    setBusy(`reminder-${medication.id}`); setError(''); setNotice('');
    try {
      const times = (reminderInputs[medication.id] ?? '').split(',').map((time) => time.trim()).filter(Boolean);
      if (!times.length || times.length > medication.frequency_per_day ||
        times.some((time) => !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) ||
        new Set(times).size !== times.length) {
        throw new Error(`أدخل أوقاتاً فريدة بصيغة 08:00، وبحد أقصى ${medication.frequency_per_day} مواعيد في اليوم.`);
      }
      await medicalAction(user, 'configure_reminder', {
        p_medication_id: medication.id, p_enabled: true, p_times: times,
      });
      setNotice('حُفظ جدول التذكير. الإشعارات تصل فقط بعد تفعيل إذن Push.');
      await loadData();
    } catch (caught) { setError(messageOf(caught)); }
    finally { setBusy(''); }
  }

  async function disableReminder(medication: Medication) {
    setBusy(`reminder-${medication.id}`); setError(''); setNotice('');
    try {
      await medicalAction(user, 'configure_reminder', {
        p_medication_id: medication.id, p_enabled: false, p_times: [],
      });
      setNotice('أُوقف هذا الجدول. يمكنك تفعيله مجدداً متى أردت.');
      await loadData();
    } catch (caught) { setError(messageOf(caught)); }
    finally { setBusy(''); }
  }

  async function subscribePush() {
    setBusy('push'); setError(''); setNotice('');
    try {
      if (!pushConsent) throw new Error('يرجى تأكيد الموافقة على الإشعارات قبل المتابعة.');
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        throw new Error('هذا المتصفح لا يدعم إشعارات الويب.');
      }
      const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
      if (!publicKey) throw new Error('إعداد VAPID العام غير مكتمل. راجع مسؤول المنصة.');
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('لم تمنح إذن الإشعارات. يمكنك تغييره من إعدادات المتصفح.');
      const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToBytes(publicKey),
      });
      const { error: functionError } = await invokeFirebaseFunction(user, 'medication-reminders', {
        body: { action: 'subscribe', subscription: subscription.toJSON() },
      });
      if (functionError) {
        throw new Error(`تعذر حفظ إذن الإشعارات في الخادم: ${functionError.message}`);
      }
      setPushActive(true);
      setPushConsent(false);
      setNotice('تم تفعيل تذكيرات Push. لا تتضمن الإشعارات اسم دواء أو تفاصيل طبية.');
    } catch (caught) { setError(messageOf(caught)); }
    finally { setBusy(''); }
  }

  async function changeEmailReminders(enabled: boolean) {
    setBusy('email-reminders'); setError(''); setNotice('');
    try {
      const { error: functionError } = await invokeFirebaseFunction(user, 'medication-reminders', { body: { action: 'email-set', enabled } });
      if (functionError) throw new Error('تعذر حفظ تفضيل تذكيرات البريد. أعد المحاولة.');
      setEmailReminders((current) => ({ enabled, hasEmail: current?.hasEmail ?? true }));
      setNotice(enabled ? 'فُعّلت تذكيرات البريد. الرسالة عامة ولا تحتوي اسم دواء أو معلومات طبية.' : 'أُلغيت تذكيرات البريد الإلكتروني.');
    } catch (caught) { setError(messageOf(caught)); }
    finally { setBusy(''); }
  }

  async function unsubscribePush() {
    setBusy('push'); setError(''); setNotice('');
    try {
      const registration = await navigator.serviceWorker.getRegistration('/');
      const subscription = await registration?.pushManager.getSubscription();
      if (!subscription) { setPushActive(false); setNotice('لا يوجد اشتراك Push في هذا المتصفح.'); return; }
      const { error: functionError } = await invokeFirebaseFunction(user, 'medication-reminders', {
        body: { action: 'unsubscribe', endpoint: subscription.endpoint },
      });
      if (functionError) throw new Error('تعذر إزالة الاشتراك من الخادم. أعد المحاولة قبل تعطيله في المتصفح.');
      await subscription.unsubscribe();
      setPushActive(false);
      setNotice('أُلغيت تذكيرات Push لهذا المتصفح.');
    } catch (caught) { setError(messageOf(caught)); }
    finally { setBusy(''); }
  }

  async function uploadDocument(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setBusy('document'); setError(''); setNotice('');
    try {
      if (!documentFile) throw new Error('اختر ملفاً قبل الرفع.');
      if (documentFile.size < 1 || documentFile.size > 8 * 1024 * 1024 ||
        !['application/pdf', 'image/jpeg', 'image/png'].includes(documentFile.type)) {
        throw new Error('المسموح PDF أو صورة PNG/JPEG حتى 8 ميغابايت.');
      }
      const bytes = new Uint8Array(await documentFile.slice(0, 8).arrayBuffer());
      const validSignature = documentFile.type === 'application/pdf'
        ? new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-'
        : documentFile.type === 'image/png'
          ? bytes.slice(0, 8).join(',') === '137,80,78,71,13,10,26,10'
          : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
      if (!validSignature) throw new Error('امتداد الملف لا يطابق محتواه. اختر ملفاً صالحاً.');
      const body = new FormData();
      body.append('file', documentFile, documentFile.name);
      const { data, error: uploadError } = await invokeFirebaseFunction(user, 'patient-documents', { body });
      if (uploadError) {
        if (uploadError.context instanceof Response) {
          const payload = await uploadError.context.json().catch(() => ({})) as { error?: string };
          throw new Error(payload.error ?? uploadError.message);
        }
        throw uploadError;
      }
      if (data?.error) throw new Error(String(data.error));
      setDocumentFile(null);
      formElement.reset();
      setNotice('رُفع الملف الخاص بأمان إلى مساحة تخزين المريض.');
      await loadData();
    } catch (caught) { setError(messageOf(caught)); }
    finally { setBusy(''); }
  }

  async function openDocument(document: MedicalDocument) {
    setBusy(`open-${document.id}`); setError('');
    try {
      const { data, error } = await invokeFirebaseFunction(user, 'patient-documents', {
        body: { action: 'download', id: document.id },
      });
      if (error || !data?.signed_url) throw error ?? new Error('تعذر إنشاء رابط آمن.');
      window.open(data.signed_url, '_blank', 'noopener,noreferrer');
    } catch (caught) { setError(messageOf(caught)); }
    finally { setBusy(''); }
  }

  async function deleteDocument(document: MedicalDocument) {
    if (!window.confirm(`حذف المستند «${document.file_name}» نهائياً من ملفك؟`)) return;
    setBusy(`delete-${document.id}`); setError(''); setNotice('');
    try {
      const { data, error } = await invokeFirebaseFunction(user, 'patient-documents', {
        body: { action: 'delete', id: document.id },
      });
      if (error || data?.error) throw error ?? new Error(String(data.error));
      setNotice('حُذف المستند من ملفك.');
      await loadData();
    } catch (caught) { setError(messageOf(caught)); }
    finally { setBusy(''); }
  }

  return (
    <div className="space-y-7">
      {(error || notice) && <div>{error ? <Notice>{error}</Notice> : <Notice kind="success">{notice}</Notice>}</div>}
      {loading ? <Notice kind="info">جارٍ تحميل السجل الصحي الآمن…</Notice> : (
        <>
          <section className="overflow-hidden rounded-[26px] border border-sky-100 bg-white shadow-sm">
            <div className="flex flex-col gap-5 border-b border-sky-100 px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-7">
              <div>
                <p className="text-xs font-black text-sky-700">مساحة الرعاية اليومية</p>
                <h2 className="mt-1 text-2xl font-black text-brand-deep">سجلّك الصحي بين يديك</h2>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">القياسات وسجل الأدوية لا تُعد تشخيصاً طبياً. اعرضها على مختص عند الحاجة.</p>
              </div>
              <Image src="/role-art/patient.webp" alt="" width={148} height={118} className="h-[96px] w-[120px] self-end object-contain sm:h-[118px] sm:w-[148px]" />
            </div>
            <form onSubmit={saveProfile} className="grid gap-4 p-5 sm:grid-cols-3 sm:p-7">
              <label className="block">
                <span className="mb-2 block text-sm font-extrabold text-slate-700">فصيلة الدم</span>
                <select value={bloodGroup} onChange={(event) => setBloodGroup(event.target.value)} className="focus-ring min-h-12 w-full rounded-[14px] border border-slate-200 bg-white px-4 text-slate-800">
                  <option value="">غير محددة</option>{bloodGroups.map((group) => <option key={group} value={group}>{group}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="mb-2 block text-sm font-extrabold text-slate-700">الحالات المزمنة <span className="font-medium text-slate-500">(كل حالة في سطر)</span></span>
                <textarea value={conditionsText} onChange={(event) => setConditionsText(event.target.value)} maxLength={4000} rows={3} className="focus-ring w-full rounded-[14px] border border-slate-200 bg-white px-4 py-3" />
              </label>
              <label className="block">
                <span className="mb-2 block text-sm font-extrabold text-slate-700">الحساسيات <span className="font-medium text-slate-500">(كل حساسية في سطر)</span></span>
                <textarea value={allergiesText} onChange={(event) => setAllergiesText(event.target.value)} maxLength={4000} rows={3} className="focus-ring w-full rounded-[14px] border border-slate-200 bg-white px-4 py-3" />
              </label>
              <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-500">لا تشارك هذه المعلومات إلا وفق أذونات المنصة.</p>
                <button disabled={busy === 'profile'} className="focus-ring rounded-xl bg-brand-dark px-5 py-3 font-black text-white hover:bg-brand-deep disabled:opacity-50">{busy === 'profile' ? 'جارٍ الحفظ…' : 'حفظ الملف الصحي'}</button>
              </div>
            </form>
            {profile.blood_group && <p className="border-t border-sky-50 px-5 py-3 text-xs text-slate-500 sm:px-7">آخر فصيلة محفوظة: <b className="text-brand-deep">{profile.blood_group}</b></p>}
          </section>

          <section id="measurements" aria-labelledby="measurements-title" className="scroll-mt-5">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div><p className="text-xs font-black text-sky-700">متابعة شخصية</p><h2 id="measurements-title" className="mt-1 text-2xl font-black text-brand-deep">القياسات اليومية</h2></div>
              <p className="text-xs text-slate-500">سجل تاريخ ووقت القياس بدقة؛ لا تستخدمه للتشخيص الذاتي.</p>
            </div>
            <div className="grid gap-5 lg:grid-cols-2">
              <article id="glucose-measurement" className="scroll-mt-5 rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-6">
                <h3 className="text-lg font-black text-brand-deep">سكر الدم</h3>
                <form onSubmit={(event) => void saveMeasurement(event, 'glucose')} className="mt-4 grid gap-3 sm:grid-cols-2">
                  <Field label="القراءة" type="number" min="1" max="2000" step="any" required value={glucose.value} onChange={(event) => setGlucose({ ...glucose, value: event.target.value })} />
                  <label className="block"><span className="mb-2 block text-sm font-extrabold text-slate-700">الوحدة</span><select value={glucose.unit} onChange={(event) => setGlucose({ ...glucose, unit: event.target.value })} className="focus-ring min-h-12 w-full rounded-[14px] border border-slate-200 bg-white px-4"><option value="mg/dL">mg/dL</option><option value="mmol/L">mmol/L</option></select></label>
                  <label className="block"><span className="mb-2 block text-sm font-extrabold text-slate-700">السياق</span><select value={glucose.context} onChange={(event) => setGlucose({ ...glucose, context: event.target.value })} className="focus-ring min-h-12 w-full rounded-[14px] border border-slate-200 bg-white px-4"><option value="fasting">صائم</option><option value="after_meal">بعد الطعام</option><option value="other">أخرى</option></select></label>
                  <Field label="تاريخ ووقت القياس" type="datetime-local" required value={glucose.date} onChange={(event) => setGlucose({ ...glucose, date: event.target.value })} />
                  <button disabled={busy === 'glucose'} className="focus-ring rounded-xl bg-brand-dark px-4 py-3 font-bold text-white disabled:opacity-50 sm:col-span-2">{busy === 'glucose' ? 'جارٍ الحفظ…' : 'تسجيل قراءة السكر'}</button>
                </form>
                <TrendList measurements={measurements} kind="glucose" />
              </article>
              <article id="blood-pressure-measurement" className="scroll-mt-5 rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-6">
                <h3 className="text-lg font-black text-brand-deep">ضغط الدم</h3>
                <form onSubmit={(event) => void saveMeasurement(event, 'blood_pressure')} className="mt-4 grid gap-3 sm:grid-cols-2">
                  <Field label="الانقباضي (علوي)" type="number" min="40" max="300" required value={pressure.systolic} onChange={(event) => setPressure({ ...pressure, systolic: event.target.value })} />
                  <Field label="الانبساطي (سفلي)" type="number" min="20" max="200" required value={pressure.diastolic} onChange={(event) => setPressure({ ...pressure, diastolic: event.target.value })} />
                  <Field label="النبض (اختياري)" type="number" min="20" max="250" value={pressure.pulse} onChange={(event) => setPressure({ ...pressure, pulse: event.target.value })} />
                  <Field label="تاريخ ووقت القياس" type="datetime-local" required value={pressure.date} onChange={(event) => setPressure({ ...pressure, date: event.target.value })} />
                  <button disabled={busy === 'blood_pressure'} className="focus-ring rounded-xl bg-brand-dark px-4 py-3 font-bold text-white disabled:opacity-50 sm:col-span-2">{busy === 'blood_pressure' ? 'جارٍ الحفظ…' : 'تسجيل قراءة الضغط'}</button>
                </form>
                <TrendList measurements={measurements} kind="blood_pressure" />
              </article>
            </div>
          </section>

          <section id="medications" className="scroll-mt-5 rounded-[26px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div><p className="text-xs font-black text-sky-700">ملف الدواء</p><h2 className="mt-1 text-2xl font-black text-brand-deep">أدويتك وسجل الجرعات</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">وصفات الطبيب مقفلة التعليمات وتظهر باسم الواصف؛ يمكنك تسجيل التناول أو إيقاف حالتها دون تعديل محتواها.</p></div>
            </div>

            {medications.length === 0 ? <p className="mt-5 rounded-xl bg-slate-50 px-4 py-5 text-sm text-slate-600">لا توجد أدوية بعد. أضف دواء شخصياً أو أرسل إذناً للطبيب المحدد لإضافة وصفة.</p> : (
              <div className="mt-5 space-y-3">
                {medications.map((medication) => (
                  <article key={medication.id} className={`rounded-2xl border p-4 sm:p-5 ${medication.source === 'doctor' ? 'border-sky-200 bg-sky-50/40' : 'border-slate-200 bg-white'}`}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-lg font-black text-brand-deep">{medication.name}</h3>
                          <span className={`rounded-full px-2.5 py-1 text-[11px] font-black ${medication.source === 'doctor' ? 'bg-brand-light text-brand-deep' : 'bg-slate-100 text-slate-700'}`}>{medication.source === 'doctor' ? `وصفة طبيب · ${medication.prescriber_name}` : 'سجّله المريض'}</span>
                          <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${medication.is_active ? 'bg-emerald-100 text-emerald-900' : 'bg-slate-100 text-slate-600'}`}>{medication.is_active ? 'نشط' : 'متوقف'}</span>
                        </div>
                        <p className="mt-1 text-sm font-bold text-slate-700">{medication.dosage} · {medication.frequency_per_day} مرة/اليوم</p>
                        {medication.instructions && <p className="mt-1 text-sm leading-6 text-slate-600">{medication.instructions}</p>}
                        <p className="mt-1 text-xs text-slate-500">من {medication.start_date}{medication.end_date ? ` إلى ${medication.end_date}` : ''}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {medication.is_active && <button type="button" disabled={busy === `taken-${medication.id}`} onClick={() => void recordTaken(medication)} className="focus-ring rounded-xl bg-brand-dark px-3 py-2 text-xs font-black text-white hover:bg-brand-deep disabled:opacity-50">{busy === `taken-${medication.id}` ? 'جارٍ التسجيل…' : 'سجلت تناول جرعة'}</button>}
                        <button type="button" disabled={busy === `active-${medication.id}`} onClick={() => void toggleMedication(medication)} className="focus-ring rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-white disabled:opacity-50">{medication.is_active ? 'إيقاف الحالة' : 'إعادة التفعيل'}</button>
                      </div>
                    </div>
                    <p className="mt-2 text-xs text-slate-600">سجلت اليوم: {medicationTodayCounts.get(medication.id) ?? 0} من {medication.frequency_per_day} مرات المقررة.</p>
                    {medication.is_active && (
                      <div className="mt-4 rounded-xl border border-sky-100 bg-white p-3">
                        <p className="text-xs font-bold text-brand-deep">أوقات تذكير هذا الدواء (توقيت الجزائر)</p>
                        <div className="mt-2 flex flex-wrap items-end gap-2">
                          <label className="min-w-[220px] flex-1"><span className="sr-only">أوقات التذكير مفصولة بفواصل</span><input value={reminderInputs[medication.id] ?? ''} onChange={(event) => setReminderInputs({ ...reminderInputs, [medication.id]: event.target.value })} placeholder="08:00, 14:00, 20:00" className="focus-ring min-h-11 w-full rounded-xl border border-slate-200 px-3 text-sm" /></label>
                          <button type="button" disabled={busy === `reminder-${medication.id}`} onClick={() => void saveReminder(medication)} className="focus-ring rounded-xl border border-sky-300 px-3 py-2 text-xs font-bold text-brand-deep hover:bg-sky-50 disabled:opacity-50">حفظ الأوقات</button>
                          {medication.reminder_enabled && <button type="button" disabled={busy === `reminder-${medication.id}`} onClick={() => void disableReminder(medication)} className="focus-ring rounded-xl px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-50">إيقاف الجدول</button>}
                        </div>
                        <p className="mt-2 text-[11px] leading-5 text-slate-500">{medication.reminder_enabled ? 'الجدول محفوظ، والتسليم يتطلب تفعيل Push أدناه وإعداد خدمة الجدولة.' : `حدد حتى ${medication.frequency_per_day} أوقات متباعدة بفواصل، بحد أقصى مرة لكل جرعة يومية.`}</p>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}

            <form onSubmit={addMedication} className="mt-5 grid gap-3 border-t border-sky-100 pt-5 sm:grid-cols-2 lg:grid-cols-3">
              <h3 className="font-black text-brand-deep sm:col-span-2 lg:col-span-3">إضافة دواء أسجله بنفسي</h3>
              <Field label="اسم الدواء" required maxLength={120} value={newMedication.name} onChange={(event) => setNewMedication({ ...newMedication, name: event.target.value })} />
              <Field label="الجرعة/التركيز" required maxLength={120} placeholder="مثال: حسب العبوة" value={newMedication.dosage} onChange={(event) => setNewMedication({ ...newMedication, dosage: event.target.value })} />
              <label className="block"><span className="mb-2 block text-sm font-extrabold text-slate-700">مرات الاستخدام في اليوم</span><select value={newMedication.frequency} onChange={(event) => setNewMedication({ ...newMedication, frequency: event.target.value })} className="focus-ring min-h-12 w-full rounded-[14px] border border-slate-200 bg-white px-4">{Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}</select></label>
              <Field label="تاريخ البدء" type="date" required value={newMedication.start} onChange={(event) => setNewMedication({ ...newMedication, start: event.target.value })} />
              <Field label="تاريخ الانتهاء (اختياري)" type="date" value={newMedication.end} onChange={(event) => setNewMedication({ ...newMedication, end: event.target.value })} />
              <label className="block sm:col-span-2 lg:col-span-3"><span className="mb-2 block text-sm font-extrabold text-slate-700">تعليمات شخصية (اختياري)</span><textarea value={newMedication.instructions} onChange={(event) => setNewMedication({ ...newMedication, instructions: event.target.value })} maxLength={1000} rows={2} className="focus-ring w-full rounded-[14px] border border-slate-200 bg-white px-4 py-3" /></label>
              <button disabled={busy === 'medication'} className="focus-ring rounded-xl bg-brand-dark px-5 py-3 font-black text-white disabled:opacity-50 sm:col-span-2 lg:col-span-3">{busy === 'medication' ? 'جارٍ الحفظ…' : 'إضافة إلى قائمتي الشخصية'}</button>
            </form>

            <section className="mt-6 border-t border-sky-100 pt-5">
              <h3 className="font-black text-brand-deep">إذن صريح لوصفة طبيب</h3>
              <p className="mt-1 text-sm leading-6 text-slate-600">أصدر رمزاً عشوائياً لمرة واحدة لطبيب موثق تحدده برمزه المهني. لا يمكن للطبيب إنشاء موافقتك أو استخدام رمز صادر لطبيب آخر. أرسل الرمز للطبيب عبر قناة آمنة؛ ستنتهي صلاحيته بعد ساعتين.</p>
              <form onSubmit={issueAuthorization} className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
                <Field label="رمز الطبيب المهني" required maxLength={40} value={authorizationDoctorCode} onChange={(event) => setAuthorizationDoctorCode(event.target.value.toUpperCase())} placeholder="DZL-…" />
                <button disabled={busy === 'authorization'} className="focus-ring min-h-12 shrink-0 rounded-xl border border-brand-dark px-4 font-black text-brand-deep hover:bg-sky-50 disabled:opacity-50">{busy === 'authorization' ? 'جارٍ الإصدار…' : 'إصدار إذن مؤقت'}</button>
              </form>
              {oneTimeCode && <div className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-4" role="status">
                <p className="font-black text-amber-950">رمز الإذن — يظهر مرة واحدة</p><p className="mt-1 text-xs leading-5 text-amber-900">أرسله فقط للطبيب المحدد، ثم أخفه. لا يُحفظ في هذا المتصفح ولا يمكن استعادته.</p>
                <div className="mt-3 flex flex-wrap items-center gap-2"><code dir="ltr" className="rounded-lg bg-white px-3 py-2 font-mono text-sm font-black text-brand-deep">{oneTimeCode}</code><button type="button" onClick={() => void navigator.clipboard.writeText(oneTimeCode)} className="focus-ring rounded-lg border border-amber-300 px-3 py-2 text-xs font-bold">نسخ الرمز</button><button type="button" onClick={() => setOneTimeCode('')} className="focus-ring rounded-lg px-3 py-2 text-xs font-bold">إخفاء الرمز</button></div>
              </div>}
              {!!consentEvents.length && <ul className="mt-4 space-y-2" aria-label="سجل أذونات الوصفات">
                {consentEvents.map((event) => {
                  const isLatest = event.event === 'issued' && !consentEvents.some((other) => other.authorization_id === event.authorization_id && (other.event === 'redeemed' || other.event === 'revoked'));
                  const expired = new Date(event.expires_at) <= new Date();
                  return <li key={event.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 px-3 py-2 text-xs">
                    <span>{event.doctor_name} · {event.event === 'issued' ? expired ? 'انتهى الإذن' : isLatest ? 'أُصدر' : 'أُصدر ثم استُخدم/أُلغي' : event.event === 'redeemed' ? 'استُخدم لإضافة وصفة' : 'أُلغي'} · {arabicDate(event.created_at)}</span>
                    {isLatest && !expired && <button type="button" disabled={busy === `revoke-${event.authorization_id}`} onClick={() => void revokeAuthorization(event)} className="focus-ring rounded-lg px-2 py-1 font-bold text-red-700 hover:bg-red-50">إلغاء الإذن</button>}
                  </li>;
                })}
              </ul>}
            </section>

            <section className="mt-6 border-t border-sky-100 pt-5">
              <h3 className="font-black text-brand-deep">إذن ملف طبي للطبيب</h3>
              <p className="mt-1 text-sm leading-6 text-slate-600">أصدر رمزاً للطبيب الموثّق لمراجعة ملفك، الفحوص الظاهرة، الأدوية، والاستشارات المسجلة لهذا الإذن فقط. الرمز صالح لمدة تصل إلى 24 ساعة ولا يكشف بياناتك لطبيب آخر.</p>
              <form onSubmit={issueWorkspaceConsent} className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
                <Field label="رمز الطبيب المهني" required maxLength={40} value={workspaceDoctorCode} onChange={(event) => setWorkspaceDoctorCode(event.target.value.toUpperCase())} placeholder="DZL-…" />
                <button disabled={busy === 'workspace-consent'} className="focus-ring min-h-12 shrink-0 rounded-xl border border-brand-dark px-4 font-black text-brand-deep hover:bg-sky-50 disabled:opacity-50">{busy === 'workspace-consent' ? 'جارٍ الإصدار…' : 'إصدار إذن الملف'}</button>
              </form>
              {workspaceCode && <div className="mt-4 rounded-2xl border border-sky-300 bg-sky-50 p-4" role="status">
                <p className="font-black text-brand-deep">رمز إذن الملف — أرسله للطبيب المحدد فقط</p>
                <div className="mt-3 flex flex-wrap items-center gap-2"><code dir="ltr" className="rounded-lg bg-white px-3 py-2 font-mono text-sm font-black text-brand-deep">{workspaceCode}</code><button type="button" onClick={() => void navigator.clipboard.writeText(workspaceCode)} className="focus-ring rounded-lg border border-sky-300 px-3 py-2 text-xs font-bold">نسخ الرمز</button><button type="button" onClick={() => setWorkspaceCode('')} className="focus-ring rounded-lg px-3 py-2 text-xs font-bold">إخفاء الرمز</button>{workspaceConsentId && <button type="button" disabled={busy === 'workspace-revoke'} onClick={() => void revokeWorkspaceConsent()} className="focus-ring rounded-lg border border-red-200 px-3 py-2 text-xs font-bold text-red-700">إلغاء إذن الملف</button>}</div>
              </div>}
            </section>

            <section className="mt-6 border-t border-sky-100 pt-5" aria-labelledby="referral-consent-title">
              <h3 id="referral-consent-title" className="font-black text-brand-deep">إذن إحالة محدود لطبيب آخر</h3>
              <p className="mt-1 text-sm leading-6 text-slate-600">أصدر رمزاً لمرة واحدة للطبيب المستقبِل المحدد. سيشاهد الطبيب المستقبِل ملخص الإحالة فقط، وليس ملفك الطبي الكامل. شارك الرمز مع طبيبك المُحيل عبر قناة آمنة، ويمكنك إلغاء الإذن لاحقاً.</p>
              <form onSubmit={issueReferralConsent} className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
                <Field label="الرمز المهني للطبيب المستقبِل" required maxLength={40} value={referralDoctorCode} onChange={(event) => setReferralDoctorCode(event.target.value.toUpperCase())} placeholder="DZL-…" />
                <button disabled={busy === 'referral-consent'} className="focus-ring min-h-12 shrink-0 rounded-xl border border-brand-dark px-4 font-black text-brand-deep hover:bg-sky-50 disabled:opacity-50">{busy === 'referral-consent' ? 'جارٍ الإصدار…' : 'إصدار إذن إحالة'}</button>
              </form>
              {referralCode && <div className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-4" role="status">
                <p className="font-black text-amber-950">رمز الإحالة — يظهر مرة واحدة</p>
                <p className="mt-1 text-xs leading-5 text-amber-900">أرسله فقط للطبيب المُحيل الذي تثق به. يُربط بالطبيب المستقبِل المحدد، ويُستخدم مرة واحدة خلال 24 ساعة.</p>
                <div className="mt-3 flex flex-wrap items-center gap-2"><code dir="ltr" className="rounded-lg bg-white px-3 py-2 font-mono text-sm font-black text-brand-deep">{referralCode}</code><button type="button" onClick={() => void navigator.clipboard.writeText(referralCode)} className="focus-ring rounded-lg border border-amber-300 px-3 py-2 text-xs font-bold">نسخ الرمز</button><button type="button" onClick={() => setReferralCode('')} className="focus-ring rounded-lg px-3 py-2 text-xs font-bold">إخفاء الرمز</button>{referralConsentId && <button type="button" disabled={busy === `referral-revoke-${referralConsentId}`} onClick={() => void revokeReferralConsent(referralConsentId)} className="focus-ring rounded-lg border border-red-200 px-3 py-2 text-xs font-bold text-red-700">إلغاء الإذن</button>}</div>
              </div>}
              <div className="mt-4 flex items-center justify-between gap-3">
                <h4 className="text-sm font-black text-brand-deep">أذونات الإحالة الصادرة</h4>
                <button type="button" onClick={() => void loadReferralConsents()} disabled={referralConsentsLoading} className="focus-ring rounded-lg border border-sky-200 px-3 py-2 text-xs font-bold disabled:opacity-50">تحديث</button>
              </div>
              {referralConsentsError && <p role="alert" className="mt-2 text-xs text-red-700">تعذر تحميل أذونات الإحالة: {referralConsentsError}</p>}
              {referralConsentsLoading ? <p className="mt-3 text-xs text-slate-500">جارٍ تحميل الأذونات…</p> : referralConsents.length > 0 ? <ul className="mt-3 space-y-2">
                {referralConsents.map((referralConsent) => {
                  const expired = new Date(referralConsent.expires_at) <= new Date();
                  const status = referralConsent.revoked_at ? 'ملغى' : referralConsent.used_at ? 'استُخدم — الإذن ما زال قابلاً للإلغاء' : expired ? 'انتهت صلاحية الرمز' : 'بانتظار الاستخدام';
                  return <li key={referralConsent.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 px-3 py-2 text-xs">
                    <span>{referralConsent.doctor_name} · {status} · ينتهي {arabicDate(referralConsent.expires_at)}</span>
                    {!referralConsent.revoked_at && <button type="button" disabled={busy === `referral-revoke-${referralConsent.id}`} onClick={() => void revokeReferralConsent(referralConsent.id)} className="focus-ring rounded-lg px-2 py-1 font-bold text-red-700 hover:bg-red-50">إلغاء</button>}
                  </li>;
                })}
              </ul> : !referralConsentsError && <p className="mt-3 text-xs text-slate-500">لا توجد أذونات إحالة صادرة.</p>}
            </section>

            <section className="mt-6 border-t border-sky-100 pt-5" aria-labelledby="push-title">
              <h3 id="push-title" className="font-black text-brand-deep">تذكيرات تعمل عند إغلاق الموقع</h3>
              <p className="mt-1 text-sm leading-6 text-slate-600">تُرسل عبر Web Push عندما تكون خدمة الجدولة مفعلة. نص الإشعار عام ولا يحتوي اسم الدواء أو معلومات طبية.</p>
              {pushActive ? <div className="mt-3 flex flex-wrap items-center gap-3"><span className="rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800">Push مفعّل على هذا المتصفح</span><button type="button" disabled={busy === 'push'} onClick={() => void unsubscribePush()} className="focus-ring rounded-xl border border-red-200 px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-50 disabled:opacity-50">{busy === 'push' ? 'جارٍ الإلغاء…' : 'إلغاء الاشتراك'}</button></div> : (
                <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
                  <label className="flex items-start gap-2 text-xs leading-5 text-slate-700"><input type="checkbox" checked={pushConsent} onChange={(event) => setPushConsent(event.target.checked)} className="mt-1 h-4 w-4 accent-sky-700" /><span>أوافق على تلقي تذكيرات عامة في هذا المتصفح، وأفهم أن ظهورها يعتمد على دعم الجهاز وإعدادات الإشعارات.</span></label>
                  <button type="button" disabled={!pushConsent || busy === 'push'} onClick={() => void subscribePush()} className="focus-ring min-h-11 shrink-0 rounded-xl bg-brand-dark px-4 text-sm font-black text-white disabled:cursor-not-allowed disabled:opacity-50">{busy === 'push' ? 'جارٍ التفعيل…' : 'تفعيل Web Push'}</button>
                </div>
              )}
              <p className="mt-2 text-[11px] leading-5 text-slate-500">يمكنك إلغاء الاشتراك هنا أو من إعدادات المتصفح. إدارة الأوقات منفصلة عن إذن الإشعارات.</p>
              {emailReminders && (
                <div className="mt-4 rounded-xl border border-sky-100 bg-sky-50/50 p-3">
                  <p className="text-sm font-black text-brand-deep">تذكيرات بالبريد الإلكتروني</p>
                  <p className="mt-1 text-xs leading-5 text-slate-600">{emailReminders.hasEmail ? 'نرسل إلى بريد حسابك رسالة عامة عند موعد التذكير، دون اسم دواء أو أي معلومة طبية. تعمل مع خدمة الجدولة والبريد.' : 'حسابك غير مرتبط ببريد إلكتروني، فلا يمكن إرسال تذكيرات بالبريد.'}</p>
                  {emailReminders.hasEmail && (
                    <button type="button" disabled={busy === 'email-reminders'} onClick={() => void changeEmailReminders(!emailReminders.enabled)} className={`focus-ring mt-3 min-h-11 rounded-xl px-4 text-sm font-black disabled:opacity-50 ${emailReminders.enabled ? 'border border-red-200 text-red-700 hover:bg-red-50' : 'bg-brand-dark text-white'}`}>{busy === 'email-reminders' ? 'جارٍ الحفظ…' : emailReminders.enabled ? 'إلغاء تذكيرات البريد' : 'أوافق وأفعّل تذكيرات البريد'}</button>
                  )}
                </div>
              )}
            </section>

            <div className="mt-6 border-t border-sky-100 pt-5">
              <h3 className="font-black text-brand-deep">سجل الجرعات المسجلة</h3>
              {!takenLogs.length ? <p className="mt-2 text-sm text-slate-500">لم تسجل أي جرعة بعد.</p> : <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                {takenLogs.slice(0, 12).map((log) => <li key={log.id} className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700">{medications.find((item) => item.id === log.medication_id)?.name ?? 'دواء'} · {arabicDate(log.taken_at)}</li>)}
              </ul>}
            </div>
          </section>

          <section id="documents" className="scroll-mt-5 rounded-[26px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7">
            <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-black text-sky-700">مساحة خاصة</p><h2 className="mt-1 text-xl font-black text-brand-deep">مستنداتي الصحية</h2></div><p className="text-xs text-slate-500">PDF أو PNG/JPEG · الحد 8 ميغابايت · خاصة بحسابك</p></div>
            <form onSubmit={(event) => void uploadDocument(event)} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
              <label className="block flex-1"><span className="mb-2 block text-sm font-extrabold text-slate-700">اختر مستنداً</span><input type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" onChange={(event) => setDocumentFile(event.target.files?.[0] ?? null)} className="focus-ring w-full rounded-xl border border-slate-200 bg-white p-2 text-sm" /></label>
              <button disabled={!documentFile || busy === 'document'} className="focus-ring min-h-11 rounded-xl bg-brand-dark px-4 font-black text-white disabled:opacity-50">{busy === 'document' ? 'جارٍ الرفع…' : 'رفع إلى ملفي الخاص'}</button>
            </form>
            {!documents.length ? <p className="mt-4 rounded-xl bg-slate-50 px-4 py-4 text-sm text-slate-500">لا توجد مستندات مرفوعة.</p> : <ul className="mt-4 divide-y divide-slate-100">
              {documents.map((document) => <li key={document.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div><p className="break-all text-sm font-bold text-brand-deep">{document.file_name}</p><p className="mt-1 text-xs text-slate-500">{Math.ceil(document.byte_size / 1024)} كيلوبايت · {arabicDate(document.created_at)}</p></div>
                <div className="flex gap-2"><button type="button" disabled={busy === `open-${document.id}`} onClick={() => void openDocument(document)} className="focus-ring rounded-lg border border-sky-200 px-3 py-2 text-xs font-bold text-brand-deep disabled:opacity-50">فتح آمن</button><button type="button" disabled={busy === `delete-${document.id}`} onClick={() => void deleteDocument(document)} className="focus-ring rounded-lg px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-50">حذف</button></div>
              </li>)}
            </ul>}
          </section>

          <section id="messages" className="scroll-mt-5 rounded-[26px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div><p className="text-xs font-black text-sky-700">تواصل خاص</p><h2 className="mt-1 text-xl font-black text-brand-deep">رسائلي مع الأطباء</h2></div>
              <button type="button" onClick={() => void loadPatientConversations()} disabled={conversationsLoading} className="focus-ring rounded-lg border border-sky-200 px-3 py-2 text-xs font-bold disabled:opacity-50">تحديث</button>
            </div>
            <p className="mt-2 rounded-xl bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900">التواصل داخل المنصة بالرسائل النصية فقط؛ لا تتوفر مكالمات صوتية أو مرئية. هذه الرسائل ليست للطوارئ الطبية، ولا تضمن رداً فورياً، ولا تتضمن مرفقات أو إشعارات فورية.</p>
            <form onSubmit={startDoctorConversation} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
              <Field label="رمز الطبيب المهني لبدء محادثة" required maxLength={40} value={conversationDoctorCode} onChange={(event) => setConversationDoctorCode(event.target.value.toUpperCase())} placeholder="DZL-…" />
              <button disabled={busy === 'conversation-start'} className="focus-ring min-h-12 shrink-0 rounded-xl bg-brand-dark px-4 font-black text-white disabled:opacity-50">{busy === 'conversation-start' ? 'جارٍ الفتح…' : 'فتح محادثة'}</button>
            </form>
            {conversationListError && <p role="alert" className="mt-3 text-sm text-red-700">{conversationListError}</p>}
            <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(220px,.7fr)_minmax(0,1.3fr)]">
              <div className="space-y-2" aria-label="قائمة محادثاتي">
                {patientConversations.map((conversation) => <button key={conversation.id} type="button" onClick={() => setSelectedConversationId(conversation.id)} aria-pressed={selectedConversationId === conversation.id} className={`focus-ring w-full rounded-xl border p-3 text-right ${selectedConversationId === conversation.id ? 'border-sky-300 bg-sky-50' : 'border-slate-100 bg-white'}`}>
                  <span className="flex items-center justify-between gap-2"><span className="font-black text-brand-deep">{conversation.doctor_name}</span>{conversation.unread_count > 0 && <span className="rounded-full bg-sky-700 px-2 py-0.5 text-[11px] font-bold text-white">{conversation.unread_count}</span>}</span>
                  <span className="mt-1 block truncate text-xs text-slate-500">{conversation.last_message || 'لا توجد رسائل بعد'}</span>
                  <span className="mt-1 block text-[11px] text-slate-400">{conversation.status === 'active' ? 'مفتوحة' : 'مغلقة'} · {arabicDate(conversation.updated_at)}</span>
                </button>)}
                {!conversationsLoading && patientConversations.length === 0 && <p className="rounded-xl border border-dashed border-sky-200 p-4 text-center text-xs text-slate-500">ابدأ محادثة بإدخال رمز طبيب موثّق.</p>}
              </div>
              <div className="min-h-64 rounded-2xl border border-slate-100 bg-slate-50/50 p-4">
                {selectedPatientConversation ? <>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                    <div><h3 className="font-black text-brand-deep">{selectedPatientConversation.doctor_name}</h3><p className="mt-1 text-xs text-slate-500">{selectedPatientConversation.status === 'active' ? 'محادثة مفتوحة' : 'محادثة مغلقة — للقراءة فقط'}</p></div>
                    <div className="flex gap-2">
                      <button type="button" onClick={() => void loadPatientMessages(selectedConversationId)} disabled={conversationMessagesLoading} className="focus-ring rounded-lg border border-sky-200 px-3 py-2 text-xs font-bold">تحديث الرسائل</button>
                      {selectedPatientConversation.status === 'active' && <button type="button" onClick={() => void closePatientConversation(selectedConversationId)} disabled={busy === `conversation-close-${selectedConversationId}`} className="focus-ring rounded-lg border border-red-200 px-3 py-2 text-xs font-bold text-red-700">إغلاق المحادثة</button>}
                    </div>
                  </div>
                  {conversationError && <p role="alert" className="mt-3 text-sm text-red-700">{conversationError}</p>}
                  <div className="max-h-96 space-y-3 overflow-y-auto py-4" aria-live="polite">
                    {conversationMessagesLoading ? <p className="text-center text-xs text-slate-500">جارٍ تحميل الرسائل…</p> : conversationMessages.length ? conversationMessages.map((message) => <article key={message.id} className={`max-w-[90%] rounded-2xl p-3 ${message.sender_id === patientId ? 'mr-auto bg-sky-100 text-brand-deep' : 'ml-auto bg-white text-slate-800 shadow-sm'}`}>
                      <p className="whitespace-pre-wrap break-words text-sm leading-6">{message.body}</p><time className="mt-2 block text-[10px] text-slate-500">{arabicDate(message.created_at)}</time>
                    </article>) : <p className="text-center text-xs text-slate-500">لا توجد رسائل في هذه المحادثة.</p>}
                  </div>
                  {selectedPatientConversation.status === 'active' && <form onSubmit={sendPatientMessage} className="border-t border-slate-200 pt-3">
                    <label className="sr-only" htmlFor="patient-message-draft">نص الرسالة</label>
                    <textarea id="patient-message-draft" value={conversationDraft} onChange={(event) => setConversationDraft(event.target.value)} maxLength={4000} required rows={3} placeholder="اكتب رسالة نصية..." className="focus-ring w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm" />
                    <div className="mt-2 flex items-center justify-between gap-3"><span className="text-[11px] text-slate-500">{conversationDraft.length}/4000</span><button disabled={busy === 'conversation-message' || !conversationDraft.trim()} className="focus-ring rounded-xl bg-brand-dark px-4 py-2.5 text-sm font-black text-white disabled:opacity-50">{busy === 'conversation-message' ? 'جارٍ الإرسال…' : 'إرسال'}</button></div>
                  </form>}
                </> : <p className="pt-16 text-center text-sm text-slate-500">اختر محادثة لعرض الرسائل.</p>}
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
