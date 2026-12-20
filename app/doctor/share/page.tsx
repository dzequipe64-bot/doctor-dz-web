'use client';

import { DoctorOwnAppointments, DoctorOwnPatients } from '@/app/components/doctor-own-practice';
import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Field, Notice, PageFrame, SignInPrompt, useVerifiedProfile } from '@/app/phase2-ui';
import { requireSupabaseClient } from '@/lib/supabase';
import { downloadLabResult } from '@/lib/phase2-download';
import { professionalMediaUrl } from '@/lib/professional-media';
import { RadiologyAttachments, useRadiologyAttachments } from '@/app/components/radiology-attachments';
import { algerianWilayas } from '@/lib/wilayas';
import { getDoctorLocaleCode, translateDoctorText, useDoctorLocale } from '@/app/doctor/locale';

type Letterhead = { clinicName: string; address: string; phone: string; specialty: string; logoUrl: string | null };
type Tab = 'dashboard' | 'appointments' | 'dossier' | 'prescription' | 'labs' | 'radiology' | 'referrals' | 'messages' | 'notifications' | 'statistics' | 'profile' | 'cabinet' | 'mypatients' | 'myappointments';
type SharedResult = { result_id: string; test_type: string; tested_at: string; structured_values: Record<string, unknown>; lab_name: string; has_file: boolean };
type RecentPrescription = { id: string; name: string; dosage: string; instructions: string; frequency_per_day: number; start_date: string; end_date: string | null; created_at: string };
type DoctorActivity = { today_count: number; active_authorizations_count: number; recent_prescriptions: RecentPrescription[] };
type Dashboard = { today_appointments: number; pending_confirmations: number; waiting_patients: number; lab_reviews: number; schedule: Appointment[] };
type Appointment = { id: string; patient_id: string | null; patient_name: string | null; patient_code: string | null; starts_at: string; duration_minutes: number; mode: 'in_person' | 'remote'; priority: string; status: string; reason: string; doctor_note?: string; reminder_requested?: boolean; external_link?: string | null };
type Slot = { id: string; starts_at: string; ends_at: string; status: 'available' | 'blocked'; duration_minutes: number };
type Leave = { id: string; leave_date: string; reason: string };
type Dossier = {
  patient: { patient_id: string; full_name: string; patient_code: string };
  health_profile: { blood_group: string | null; chronic_conditions: string[]; allergies: string[] };
  clinical_summary: { surgeries: string[]; height_cm: number | null; weight_kg: number | null; blood_pressure_systolic: number | null; blood_pressure_diastolic: number | null; updated_at: string | null };
  measurements: Array<{ id: string; kind: 'glucose' | 'blood_pressure'; glucose_value: number | null; glucose_unit: string | null; glucose_context: string | null; systolic: number | null; diastolic: number | null; pulse: number | null; measured_at: string }>;
  medications: Array<{ id: string; name: string; dosage: string; instructions: string; frequency_per_day: number; source: 'patient' | 'doctor'; prescriber_name: string | null; start_date: string; end_date: string | null; is_active: boolean }>;
  lab_results: Array<{ id: string; test_type: string; tested_at: string; structured_values: Record<string, unknown>; has_file: boolean; created_at: string }>;
  documents: Array<{ id: string; file_name: string; content_type: string; byte_size: number; created_at: string }>;
  private_notes: Array<{ id: string; note: string; created_at: string }>;
  timeline: Array<{ kind: string; id: string; created_at: string; diagnosis?: string; reason?: string; treatment_plan?: string; follow_up_date?: string | null; name?: string; dosage?: string; instructions?: string; test_type?: string; tested_at?: string }>;
};
type MedicationRow = { name: string; dosage: string; frequency: number; route: string; instructions: string; start: string; end: string };
type DirectoryItem = { id: string; name: string; wilaya: string | null; specialty: string | null; address?: string | null; latitude?: number | null; longitude?: number | null };
type LabRequest = { id: string; lab_id: string | null; lab_name: string | null; tests: string[]; status: string; due_date: string | null; result_id: string | null; reviewed_at: string | null; created_at: string };
type DoctorProfessionalProfile = {
  full_name: string;
  status: 'ready' | 'pending' | 'blocked';
  category: 'doctor';
  wilaya: string | null;
  specialty: string | null;
  directory_visible: boolean;
};
type DoctorStatisticsDaily = { date: string; appointments: number; consultations: number; lab_requests: number };
type DoctorStatistics = {
  start_date: string;
  end_date: string;
  appointments: number;
  pending: number;
  confirmed: number;
  completed: number;
  canceled: number;
  rejected: number;
  no_show: number;
  new_patients: number;
  consultations: number;
  medications: number;
  lab_requests: number;
  cancellation_rate: number;
  daily: DoctorStatisticsDaily[];
};
type FollowUpSlot = { id: string; starts_at: string; duration_minutes: number };
type DoctorReferral = {
  id: string;
  patient_name: string;
  patient_code: string;
  other_doctor_name: string;
  requested_specialty: string;
  reason: string;
  case_summary: string;
  urgency: 'routine' | 'urgent' | 'emergency';
  status: 'pending' | 'accepted' | 'rejected' | 'revoked';
  response_note: string;
  created_at: string;
  updated_at: string;
};
type DoctorConversation = {
  id: string;
  patient_name: string;
  patient_code: string;
  status: 'active' | 'closed';
  last_message: string | null;
  unread_count: number;
  updated_at: string;
};
type DoctorMessage = { id: string; sender_id: string; body: string; read_at: string | null; created_at: string };
type RadiologyCenter = { id: string; name: string; wilaya: string | null };
type DoctorRadiologyOrder = {
  id: string;
  center_name: string;
  modality: string;
  body_region: string;
  indication: string;
  priority: 'normal' | 'urgent';
  status: string;
  scheduled_at: string | null;
  report: string | null;
  created_at: string;
  reviewed_at: string | null;
};
type DoctorNotification = {
  id: string;
  title: string;
  message: string;
  resource_path: string;
  created_at: string;
  read_at: string | null;
};
type PrescriptionRecipient = { patient_name: string; patient_code: string };
type PrintedPrescription = {
  medications: MedicationRow[];
  medicationIds: string[];
  doctorName: string;
  doctorCode: string | null;
  patientName: string;
  patientCode: string;
  issuedAt: string;
};
type CabinetDay = 'saturday' | 'sunday' | 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday';
type CabinetHours = Record<CabinetDay, { enabled: boolean; start: string; end: string }>;
type CabinetForm = {
  clinicName: string;
  address: string;
  mapUrl: string;
  consultationDuration: string;
  consultationPrice: string;
  services: string;
  paymentMethods: string[];
  workingHours: CabinetHours;
};
const cabinetDays: Array<{ id: CabinetDay; label: string }> = [
  { id: 'saturday', label: 'السبت' },
  { id: 'sunday', label: 'الأحد' },
  { id: 'monday', label: 'الاثنين' },
  { id: 'tuesday', label: 'الثلاثاء' },
  { id: 'wednesday', label: 'الأربعاء' },
  { id: 'thursday', label: 'الخميس' },
  { id: 'friday', label: 'الجمعة' },
];
const defaultCabinetHours: CabinetHours = {
  saturday: { enabled: false, start: '09:00', end: '17:00' },
  sunday: { enabled: false, start: '09:00', end: '17:00' },
  monday: { enabled: false, start: '09:00', end: '17:00' },
  tuesday: { enabled: false, start: '09:00', end: '17:00' },
  wednesday: { enabled: false, start: '09:00', end: '17:00' },
  thursday: { enabled: false, start: '09:00', end: '17:00' },
  friday: { enabled: false, start: '09:00', end: '17:00' },
};

function formatLocalizedDate(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(new Date(`${value}T12:00:00`));
}
function formatLocalizedTimestamp(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}
function formatLocalizedNumber(value: number, locale: string) {
  return new Intl.NumberFormat(locale).format(value);
}
function todayLocal() {
  const date = new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}
function monthStartLocal() {
  return `${todayLocal().slice(0, 7)}-01`;
}
function localDateTime(date = new Date()) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
function distanceInKilometers(latitudeA: number, longitudeA: number, latitudeB: number, longitudeB: number) {
  const radians = (value: number) => value * Math.PI / 180;
  const latitudeDelta = radians(latitudeB - latitudeA);
  const longitudeDelta = radians(longitudeB - longitudeA);
  const a = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(radians(latitudeA)) * Math.cos(radians(latitudeB))
    * Math.sin(longitudeDelta / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
async function sha256Code(value: string) {
  const normalized = value.replace(/[\s-]/g, '').toUpperCase();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const statusNames: Record<string, string> = {
  pending: 'بانتظار التأكيد',
  confirmed: 'مؤكد',
  changed: 'تم تغيير الموعد',
  rejected: 'مرفوض',
  canceled: 'ملغى',
  completed: 'مكتمل',
  no_show: 'لم يحضر',
  requested: 'مطلوب',
  received: 'وصلت النتيجة',
  reviewed: 'تمت المراجعة',
};
const dashboardStatusNames: Record<string, string> = {
  pending: 'En attente',
  confirmed: 'Confirmé',
  changed: 'À confirmer',
  rejected: 'Refusé',
  canceled: 'Annulé',
  completed: 'Terminé',
  no_show: 'Absent',
};
const referralStatusNames: Record<DoctorReferral['status'], string> = {
  pending: 'بانتظار رد الطبيب',
  accepted: 'مقبولة',
  rejected: 'مرفوضة',
  revoked: 'ألغى المريض الإذن',
};
const referralUrgencyNames: Record<DoctorReferral['urgency'], string> = {
  routine: 'عادية',
  urgent: 'عاجلة',
  emergency: 'استعجالية — حسب تقييم الطبيب المُحيل',
};

function DoctorTabIcon({ tab }: { tab: Tab }) {
  const paths: Record<Tab, React.ReactNode> = {
    dashboard: <><rect x="3" y="3" width="7" height="7" rx="2" /><rect x="14" y="3" width="7" height="7" rx="2" /><rect x="3" y="14" width="7" height="7" rx="2" /><rect x="14" y="14" width="7" height="7" rx="2" /></>,
    appointments: <><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M16 3v4M8 3v4M3 10h18" /><path d="M8 14h3M15 14h2M8 18h3" /></>,
    dossier: <><path d="M7 3h10a2 2 0 0 1 2 2v16H5V5a2 2 0 0 1 2-2Z" /><path d="M9 8h6M9 12h6M9 16h4" /></>,
    prescription: <><path d="M6 3h12v18H6z" /><path d="M9 7h6M9 11h6M12 14v4M10 16h4" /></>,
    labs: <><path d="M9 3h6M10 3v6l-5 8a3 3 0 0 0 2.6 4.5h8.8A3 3 0 0 0 19 17l-5-8V3" /><path d="M7 17h10" /></>,
    radiology: <><circle cx="12" cy="12" r="9" /><path d="M12 3v18M3 12h18M6 6l12 12M18 6 6 18" /></>,
    referrals: <><circle cx="6" cy="7" r="3" /><circle cx="18" cy="17" r="3" /><path d="M9 7h3a4 4 0 0 1 4 4v3M15 17h-3a4 4 0 0 1-4-4v-3" /></>,
    messages: <><path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4Z" /><path d="M8 8h8M8 12h5" /></>,
    notifications: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></>,
    statistics: <><path d="M4 20V10M10 20V4M16 20v-7M22 20V7" /></>,
    profile: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
    mypatients: <><circle cx="9" cy="8" r="3.5" /><path d="M3 21a6 6 0 0 1 12 0M17 8v6M14 11h6" /></>,
    myappointments: <><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M16 3v4M8 3v4M3 10h18M12 13v5M9.5 15.5h5" /></>,
    cabinet: <><path d="M3 21V8l9-5 9 5v13" /><path d="M7 21v-8h10v8M9 13h6M12 13v8" /></>,
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[tab]}</svg>;
}

export default function DoctorWorkspacePage() {
  const auth = useVerifiedProfile('doctor');
  const { locale } = useDoctorLocale();
  const localeCode = getDoctorLocaleCode(locale);
  const formatDate = (value: string) => formatLocalizedDate(value, localeCode);
  const formatTimestamp = (value: string) => formatLocalizedTimestamp(value, localeCode);
  const formatNumber = (value: number) => formatLocalizedNumber(value, localeCode);
  const [tab, setTab] = useState<Tab>('dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [professionalProfile, setProfessionalProfile] = useState<DoctorProfessionalProfile | null>(null);
  const [profileWilaya, setProfileWilaya] = useState('');
  const [profileSpecialty, setProfileSpecialty] = useState('');
  const [profileVisible, setProfileVisible] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [cabinetLoading, setCabinetLoading] = useState(false);
  const [cabinetSaving, setCabinetSaving] = useState(false);
  const [cabinetForm, setCabinetForm] = useState<CabinetForm>({
    clinicName: '',
    address: '',
    mapUrl: '',
    consultationDuration: '30',
    consultationPrice: '0',
    services: '',
    paymentMethods: [],
    workingHours: defaultCabinetHours,
  });
  const canPublishProfessionalProfile = auth.profile?.status === 'ready' && professionalProfile?.status === 'ready';
  const hasUnsavedProfessionalProfileChanges = Boolean(professionalProfile && (
    profileWilaya !== (professionalProfile.wilaya ?? '')
    || profileSpecialty.trim() !== (professionalProfile.specialty ?? '')
    || profileVisible !== professionalProfile.directory_visible
  ));
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [activity, setActivity] = useState<DoctorActivity | null>(null);
  const [activityLoading, setActivityLoading] = useState(false);
  const [statistics, setStatistics] = useState<DoctorStatistics | null>(null);
  const [statisticsStart, setStatisticsStart] = useState(monthStartLocal);
  const [statisticsEnd, setStatisticsEnd] = useState(todayLocal);
  const [statisticsLoading, setStatisticsLoading] = useState(false);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [dashboardDate, setDashboardDate] = useState<string | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState('');
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [availability, setAvailability] = useState<{ slots: Slot[]; leave_days: Leave[] }>({ slots: [], leave_days: [] });
  const [calendarView, setCalendarView] = useState<'day' | 'week' | 'month'>('day');
  const [calendarDate, setCalendarDate] = useState(todayLocal());
  const [appointmentView, setAppointmentView] = useState<'calendar' | 'list' | 'time'>('calendar');
  const [appointmentSearch, setAppointmentSearch] = useState('');
  const [appointmentMode, setAppointmentMode] = useState<'all' | 'in_person'>('all');
  const [appointmentStatus, setAppointmentStatus] = useState('all');
  const [slotStart, setSlotStart] = useState(localDateTime());
  const [slotDuration, setSlotDuration] = useState('30');
  const [slotStatus, setSlotStatus] = useState<'available' | 'blocked'>('available');
  const [leaveDate, setLeaveDate] = useState(todayLocal());
  const [leaveReason, setLeaveReason] = useState('');
  const [consentCode, setConsentCode] = useState('');
  const [consent, setConsent] = useState<{ consent_id: string; patient_id: string; patient_name: string; patient_code: string; expires_at: string } | null>(null);
  const [dossier, setDossier] = useState<Dossier | null>(null);
  const [dossierLoading, setDossierLoading] = useState(false);
  const [consultation, setConsultation] = useState({ reason: '', symptoms: '', measurements: '{}', clinicalExam: '', diagnosis: '', notes: '', treatment: '', soapSubjective: '', soapObjective: '', soapAssessment: '', soapPlan: '', followUp: '', privateNote: '', surgeries: '', height: '', weight: '', systolic: '', diastolic: '' });
  const [followUpSlotId, setFollowUpSlotId] = useState('');
  const [scheduleFollowUp, setScheduleFollowUp] = useState(false);
  const [followUpSlots, setFollowUpSlots] = useState<FollowUpSlot[]>([]);
  const [followUpSlotsLoadedFor, setFollowUpSlotsLoadedFor] = useState('');
  const [followUpSlotsLoading, setFollowUpSlotsLoading] = useState(false);
  const [referralCode, setReferralCode] = useState('');
  const [referralSpecialty, setReferralSpecialty] = useState('');
  const [referralReason, setReferralReason] = useState('');
  const [referralSummary, setReferralSummary] = useState('');
  const [referralUrgency, setReferralUrgency] = useState<'routine' | 'urgent' | 'emergency'>('routine');
  const [incomingReferrals, setIncomingReferrals] = useState<DoctorReferral[]>([]);
  const [outgoingReferrals, setOutgoingReferrals] = useState<DoctorReferral[]>([]);
  const [referralsLoading, setReferralsLoading] = useState(false);
  const [referralResponseNotes, setReferralResponseNotes] = useState<Record<string, string>>({});
  const [doctorConversations, setDoctorConversations] = useState<DoctorConversation[]>([]);
  const [selectedDoctorConversationId, setSelectedDoctorConversationId] = useState('');
  const [doctorMessages, setDoctorMessages] = useState<DoctorMessage[]>([]);
  const [doctorMessageDraft, setDoctorMessageDraft] = useState('');
  const [doctorConversationsLoading, setDoctorConversationsLoading] = useState(false);
  const [doctorMessagesLoading, setDoctorMessagesLoading] = useState(false);
  const [doctorConversationsError, setDoctorConversationsError] = useState('');
  const [doctorThreadError, setDoctorThreadError] = useState('');
  const [consultationBusy, setConsultationBusy] = useState(false);
  const [prescriptionCode, setPrescriptionCode] = useState('');
  const [prescriptionPatientCode, setPrescriptionPatientCode] = useState('');
  const [prescriptionRecipient, setPrescriptionRecipient] = useState<PrescriptionRecipient | null>(null);
  const [prescriptionRecipientLoading, setPrescriptionRecipientLoading] = useState(false);
  const [medications, setMedications] = useState<MedicationRow[]>([{ name: '', dosage: '', frequency: 1, route: 'فموي', instructions: '', start: todayLocal(), end: '' }]);
  const [templates, setTemplates] = useState<Array<{ id: string; name: string; medications: MedicationRow[] }>>([]);
  const [medicineQuery, setMedicineQuery] = useState('');
  const [medicineHints, setMedicineHints] = useState<Array<{ id: string; name: string; strength: string | null; form: string | null }>>([]);
  useEffect(() => {
    const term = medicineQuery.trim();
    if (term.length < 2) { setMedicineHints([]); return; }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void requireSupabaseClient().rpc('search_medicines', { p_query: term, p_limit: 8 }).then(({ data, error: searchError }) => {
        if (cancelled) return;
        setMedicineHints(!searchError && Array.isArray(data) ? data as Array<{ id: string; name: string; strength: string | null; form: string | null }> : []);
      });
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [medicineQuery]);
  const [templateName, setTemplateName] = useState('');
  const [pharmacies, setPharmacies] = useState<DirectoryItem[]>([]);
  const [selectedPharmacy, setSelectedPharmacy] = useState('');
  const [doctorLocation, setDoctorLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  const [printedPrescription, setPrintedPrescription] = useState<PrintedPrescription | null>(null);
  const [letterhead, setLetterhead] = useState<Letterhead | null>(null);
  const { attachments: radiologyAttachments } = useRadiologyAttachments(tab === 'radiology' && Boolean(auth.profile));
  const [prescriptionBusy, setPrescriptionBusy] = useState(false);
  const [labCode, setLabCode] = useState('');
  const [labs, setLabs] = useState<DirectoryItem[]>([]);
  const [selectedLab, setSelectedLab] = useState('');
  const [labTests, setLabTests] = useState<string[]>([]);
  const [labDueDate, setLabDueDate] = useState(todayLocal());
  const [labRequests, setLabRequests] = useState<LabRequest[]>([]);
  const [labLoading, setLabLoading] = useState(false);
  const [radiologyCenters, setRadiologyCenters] = useState<RadiologyCenter[]>([]);
  const [radiologyOrders, setRadiologyOrders] = useState<DoctorRadiologyOrder[]>([]);
  const [radiologyCenterId, setRadiologyCenterId] = useState('');
  const [radiologyModality, setRadiologyModality] = useState('radiography');
  const [radiologyBodyRegion, setRadiologyBodyRegion] = useState('');
  const [radiologyIndication, setRadiologyIndication] = useState('');
  const [radiologyPriority, setRadiologyPriority] = useState<'normal' | 'urgent'>('normal');
  const [radiologyLoading, setRadiologyLoading] = useState(false);
  const [doctorNotifications, setDoctorNotifications] = useState<DoctorNotification[]>([]);
  const [notificationsError, setNotificationsError] = useState('');
  const [realtimeError, setRealtimeError] = useState('');
  const [shareCode, setShareCode] = useState('');
  const [sharedResults, setSharedResults] = useState<SharedResult[] | null>(null);
  const [activeShareCode, setActiveShareCode] = useState('');
  const [shareLoading, setShareLoading] = useState(false);
  const [downloading, setDownloading] = useState('');

  async function loadActivity() {
    if (!auth.user) return;
    setActivityLoading(true);
    try {
      await auth.user.getIdToken();
      const { data, error: rpcError } = await requireSupabaseClient().rpc('get_doctor_prescription_activity');
      if (rpcError) throw new Error(rpcError.message);
      const payload = Array.isArray(data) ? data[0] : data;
      const normalized = (payload ?? {}) as Partial<DoctorActivity>;
      setActivity({
        today_count: Number(normalized.today_count ?? 0),
        active_authorizations_count: Number(normalized.active_authorizations_count ?? 0),
        recent_prescriptions: Array.isArray(normalized.recent_prescriptions) ? normalized.recent_prescriptions : [],
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحميل نشاط الوصفات.');
    } finally {
      setActivityLoading(false);
    }
  }

  async function loadDashboard() {
    if (!auth.user) return;
    const requestedDate = calendarDate;
    setDashboardLoading(true);
    setDashboardError('');
    try {
      const { data, error: rpcError } = await requireSupabaseClient().rpc('get_doctor_workspace_dashboard', { p_date: calendarDate });
      if (rpcError) throw new Error(rpcError.message);
      setDashboard((data as Dashboard) ?? null);
      setDashboardDate(requestedDate);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'تعذر تحميل لوحة الطبيب.';
      setDashboard(null);
      setDashboardError(message);
      setError(message);
    } finally {
      setDashboardLoading(false);
    }
  }

  async function loadStatistics(start = statisticsStart, end = statisticsEnd) {
    if (!auth.user) return;
    const startMilliseconds = Date.parse(`${start}T00:00:00Z`);
    const endMilliseconds = Date.parse(`${end}T00:00:00Z`);
    if (!start || !end || Number.isNaN(startMilliseconds) || Number.isNaN(endMilliseconds)
      || endMilliseconds < startMilliseconds || endMilliseconds - startMilliseconds > 30 * 24 * 60 * 60 * 1000) {
      setStatistics(null);
      setError('اختر فترة صحيحة لا تتجاوز 31 يوماً.');
      return;
    }

    setStatisticsLoading(true);
    setStatistics(null);
    setError('');
    try {
      await auth.user.getIdToken();
      const { data, error: rpcError } = await requireSupabaseClient()
        .rpc('get_doctor_workspace_statistics', { p_start: start, p_end: end });
      if (rpcError) throw new Error(rpcError.message);
      const payload = (Array.isArray(data) ? data[0] : data) as DoctorStatistics | null;
      if (!payload || !Array.isArray(payload.daily)) throw new Error('استجابة الإحصاءات غير مكتملة.');
      setStatistics(payload);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحميل إحصاءات الطبيب.');
    } finally {
      setStatisticsLoading(false);
    }
  }

  function chooseStatisticsPeriod(period: 'today' | 'week' | 'month') {
    const end = todayLocal();
    const startDate = new Date(`${end}T12:00:00`);
    if (period === 'week') startDate.setDate(startDate.getDate() - 6);
    if (period === 'month') startDate.setDate(1);
    const start = new Date(startDate.getTime() - startDate.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    setStatisticsStart(start);
    setStatisticsEnd(end);
    void loadStatistics(start, end);
  }

  function downloadStatisticsCsv() {
    if (!statistics) return;
    const rows: Array<Array<string | number>> = [
      ['المؤشر', 'القيمة'],
      ['من تاريخ', statistics.start_date],
      ['إلى تاريخ', statistics.end_date],
      ['المواعيد', statistics.appointments],
      ['مرضى جدد', statistics.new_patients],
      ['الاستشارات المسجلة', statistics.consultations],
      ['طلبات التحاليل', statistics.lab_requests],
      ['مواعيد لم يحضرها المريض', statistics.no_show],
      ['مواعيد ملغاة', statistics.canceled],
      ['مواعيد مرفوضة', statistics.rejected],
      ['أدوية موصوفة', statistics.medications],
      ['نسبة الإلغاء والرفض (%)', statistics.cancellation_rate],
      [],
      ['التاريخ', 'المواعيد', 'الاستشارات', 'طلبات التحاليل'],
      ...statistics.daily.map((day) => [day.date, day.appointments, day.consultations, day.lab_requests]),
    ];
    const csv = `\uFEFF${rows.map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(',')).join('\r\n')}`;
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `doctor-statistics-${statistics.start_date}-${statistics.end_date}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function rangeForView() {
    const base = new Date(`${calendarDate}T12:00:00`);
    if (calendarView === 'day') {
      const start = new Date(base); start.setHours(0, 0, 0, 0);
      const end = new Date(start); end.setDate(end.getDate() + 1);
      return [start, end];
    }
    if (calendarView === 'week') {
      const start = new Date(base); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - start.getDay());
      const end = new Date(start); end.setDate(end.getDate() + 7);
      return [start, end];
    }
    const start = new Date(base.getFullYear(), base.getMonth(), 1);
    const end = new Date(base.getFullYear(), base.getMonth() + 1, 1);
    return [start, end];
  }

  async function loadAppointments() {
    if (!auth.user) return;
    const [start, end] = rangeForView();
    try {
      const { data, error: rpcError } = await requireSupabaseClient().rpc('get_doctor_appointments', { p_start: start.toISOString(), p_end: end.toISOString() });
      if (rpcError) throw new Error(rpcError.message);
      setAppointments(Array.isArray(data) ? data as Appointment[] : []);
      const { data: availabilityData, error: availabilityError } = await requireSupabaseClient().rpc('get_doctor_availability', { p_start: start.toISOString(), p_end: end.toISOString() });
      if (availabilityError) throw new Error(availabilityError.message);
      const normalized = (availabilityData ?? {}) as { slots?: Slot[]; leave_days?: Leave[] };
      setAvailability({ slots: normalized.slots ?? [], leave_days: normalized.leave_days ?? [] });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحميل المواعيد والتوافر.');
    }
  }

  useEffect(() => {
    if (auth.profile && auth.user) {
      void loadActivity();
      void loadDashboard();
      void loadAppointments();
      void (async () => {
        const supabase = requireSupabaseClient();
        const [templateResult, pharmacyResult, labResult] = await Promise.all([
          supabase.rpc('get_doctor_prescription_templates'),
          supabase.rpc('get_doctor_workspace_pharmacies'),
          supabase.rpc('get_doctor_workspace_labs'),
        ]);
        if (!templateResult.error) setTemplates(Array.isArray(templateResult.data) ? templateResult.data as Array<{ id: string; name: string; medications: MedicationRow[] }> : []);
        if (!pharmacyResult.error) setPharmacies(Array.isArray(pharmacyResult.data) ? pharmacyResult.data as DirectoryItem[] : []);
        if (!labResult.error) setLabs(Array.isArray(labResult.data) ? labResult.data as DirectoryItem[] : []);
      })();
    }
  }, [auth.profile, auth.user]);

  useEffect(() => { if (auth.profile) void loadAppointments(); }, [calendarView, calendarDate]);
  useEffect(() => {
    if (tab === 'statistics' && auth.profile && auth.user) void loadStatistics();
  }, [tab, auth.profile, auth.user]);
  useEffect(() => {
    setFollowUpSlots([]);
    setFollowUpSlotsLoadedFor('');
    setFollowUpSlotId('');
  }, [consultation.followUp]);

  async function loadProfessionalProfile() {
    if (!auth.user || !auth.profile) return;
    setProfileLoading(true);
    setError('');
    try {
      await auth.user.getIdToken();
      const { data, error: rpcError } = await requireSupabaseClient()
        .rpc('get_doctor_professional_profile');
      if (rpcError) throw new Error(rpcError.message);
      const profile = data as DoctorProfessionalProfile;
      setProfessionalProfile(profile);
      setProfileWilaya(profile.wilaya ?? '');
      setProfileSpecialty(profile.specialty ?? '');
      setProfileVisible(profile.directory_visible);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحميل الملف المهني.');
    } finally {
      setProfileLoading(false);
    }
  }

  async function loadDoctorCabinetSettings() {
    if (!auth.user || !auth.profile) return;
    setCabinetLoading(true);
    setError('');
    try {
      await auth.user.getIdToken();
      const { data, error: rpcError } = await requireSupabaseClient().rpc('get_doctor_cabinet_settings');
      if (rpcError) throw new Error(rpcError.message);
      const payload = (data ?? {}) as Record<string, unknown>;
      const hoursValue = payload.working_hours;
      const hoursRecord = hoursValue && typeof hoursValue === 'object' && !Array.isArray(hoursValue)
        ? hoursValue as Record<string, unknown>
        : {};
      const workingHours = { ...defaultCabinetHours };
      for (const day of cabinetDays) {
        const intervals = hoursRecord[day.id];
        const firstInterval = Array.isArray(intervals) ? intervals[0] : null;
        if (!firstInterval || typeof firstInterval !== 'object' || Array.isArray(firstInterval)) continue;
        const range = firstInterval as Record<string, unknown>;
        if (typeof range.start === 'string' && typeof range.end === 'string') {
          workingHours[day.id] = { enabled: true, start: range.start, end: range.end };
        }
      }
      const services = Array.isArray(payload.services) ? payload.services.filter((item): item is string => typeof item === 'string') : [];
      const allowedPayments = ['cash', 'card', 'bank_transfer'];
      const paymentMethods = Array.isArray(payload.payment_methods)
        ? payload.payment_methods.filter((item): item is string => typeof item === 'string' && allowedPayments.includes(item))
        : [];
      setCabinetForm({
        clinicName: typeof payload.clinic_name === 'string' ? payload.clinic_name : '',
        address: typeof payload.address === 'string' ? payload.address : '',
        mapUrl: typeof payload.map_url === 'string' ? payload.map_url : '',
        consultationDuration: String(payload.consultation_duration ?? 30),
        consultationPrice: String(payload.consultation_price ?? 0),
        services: services.join('\n'),
        paymentMethods,
        workingHours,
      });
      setSlotDuration(String(payload.consultation_duration ?? 30));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحميل إعدادات العيادة.');
    } finally {
      setCabinetLoading(false);
    }
  }

  async function saveDoctorCabinetSettings(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    const services = cabinetForm.services.split(/\r?\n/).map((service) => service.trim()).filter(Boolean);
    const price = Number(cabinetForm.consultationPrice);
    if (!Number.isFinite(price) || price < 0 || price > 10_000_000) {
      setError('أدخل سعراً صحيحاً بين 0 و10,000,000 دج.');
      return;
    }
    if (services.length > 20 || services.some((service) => service.length < 2 || service.length > 120)) {
      setError('أدخل حتى 20 خدمة، ويجب أن يتراوح اسم كل خدمة بين حرفين و120 حرفاً.');
      return;
    }
    if (cabinetForm.mapUrl && !/^https:\/\/\S+$/i.test(cabinetForm.mapUrl.trim())) {
      setError('رابط الخريطة يجب أن يبدأ بـ https://.');
      return;
    }
    const workingHours = Object.fromEntries(cabinetDays.map((day) => {
      const interval = cabinetForm.workingHours[day.id];
      return [day.id, interval.enabled ? [{ start: interval.start, end: interval.end }] : []];
    }));
    setCabinetSaving(true);
    try {
      await auth.user?.getIdToken();
      const { error: rpcError } = await requireSupabaseClient().rpc('save_doctor_cabinet_settings', {
        p_clinic_name: cabinetForm.clinicName.trim(),
        p_address: cabinetForm.address.trim(),
        p_map_url: cabinetForm.mapUrl.trim(),
        p_working_hours: workingHours,
        p_consultation_duration: Number(cabinetForm.consultationDuration),
        p_consultation_price: price,
        p_services: services,
        p_payment_methods: cabinetForm.paymentMethods,
      });
      if (rpcError) throw new Error(rpcError.message);
      setNotice('تم حفظ إعدادات العيادة.');
      await loadDoctorCabinetSettings();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر حفظ إعدادات العيادة.');
    } finally {
      setCabinetSaving(false);
    }
  }

  useEffect(() => {
    if (tab === 'profile' && auth.profile && auth.user) {
      void loadProfessionalProfile();
    }
  }, [tab, auth.profile, auth.user]);
  useEffect(() => {
    if (tab === 'cabinet' && auth.profile && auth.user) void loadDoctorCabinetSettings();
  }, [tab, auth.profile, auth.user]);
  useEffect(() => {
    if (tab !== 'prescription' || !auth.profile || !auth.user) return;
    let active = true;
    void (async () => {
      const supabase = requireSupabaseClient();
      // A failed source leaves its fields empty; the prescription itself stays printable.
      const [cabinet, professional, publicProfile] = await Promise.all([
        supabase.rpc('get_doctor_cabinet_settings'),
        supabase.rpc('get_doctor_professional_profile'),
        supabase.rpc('get_my_professional_profile'),
      ]);
      if (!active) return;
      const read = (source: unknown, key: string) => {
        const value = (source as Record<string, unknown> | null)?.[key];
        return typeof value === 'string' ? value : '';
      };
      setLetterhead({
        clinicName: read(cabinet.data, 'clinic_name'),
        address: read(cabinet.data, 'address') || read(publicProfile.data, 'address'),
        phone: read(publicProfile.data, 'phone'),
        specialty: read(professional.data, 'specialty'),
        logoUrl: professionalMediaUrl(read(publicProfile.data, 'logo_path')),
      });
    })();
    return () => {
      active = false;
    };
  }, [tab, auth.profile, auth.user]);
  useEffect(() => {
    if (tab === 'referrals' && auth.profile && auth.user) void loadDoctorReferrals();
  }, [tab, auth.profile, auth.user]);
  useEffect(() => {
    if (tab === 'messages' && auth.profile && auth.user) void loadDoctorConversations();
  }, [tab, auth.profile, auth.user]);
  useEffect(() => {
    if (!selectedDoctorConversationId || tab !== 'messages') return;
    void (async () => {
      await loadDoctorMessages(selectedDoctorConversationId);
      await loadDoctorConversations();
    })();
  }, [loadDoctorMessages, selectedDoctorConversationId, tab]);

  async function saveProfessionalProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    const specialty = profileSpecialty.trim();
    const wilaya = profileWilaya.trim();
    if (specialty && (specialty.length < 2 || specialty.length > 120)) {
      setError('يجب أن يتكون الاختصاص من 2 إلى 120 حرفاً.');
      return;
    }
    if (wilaya && !algerianWilayas.includes(wilaya as (typeof algerianWilayas)[number])) {
      setError('اختر ولاية من قائمة الولايات المعتمدة.');
      return;
    }
    if (!canPublishProfessionalProfile) {
      setError('يجب أن يكون حسابك مهنياً موثّقاً وحالته جاهزة قبل النشر.');
      return;
    }
    setProfileSaving(true);
    try {
      await auth.user?.getIdToken();
      const { data, error: rpcError } = await requireSupabaseClient()
        .rpc('update_doctor_professional_profile', {
          p_wilaya: wilaya || null,
          p_specialty: specialty || null,
          p_visible: profileVisible,
        });
      if (rpcError) throw new Error(rpcError.message);
      const profile = data as DoctorProfessionalProfile;
      setProfessionalProfile(profile);
      setProfileWilaya(profile.wilaya ?? '');
      setProfileSpecialty(profile.specialty ?? '');
      setProfileVisible(profile.directory_visible);
      setNotice(profile.directory_visible
        ? 'تم حفظ الملف المهني وتفعيل ظهوره في الدليل.'
        : 'تم حفظ الملف المهني وإبقاؤه خاصاً وغير منشور.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر حفظ الملف المهني.');
    } finally {
      setProfileSaving(false);
    }
  }

  async function resolvePatientConsent(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(''); setNotice('');
    setDossier(null); setConsent(null);
    setDossierLoading(true);
    try {
      const normalized = (consentCode || labCode).replace(/[\s-]/g, '').toUpperCase();
      if (!/^[A-F0-9]{48}$/.test(normalized)) throw new Error('أدخل رمز إذن الملف الكامل الذي أصدره المريض.');
      const { data, error: rpcError } = await requireSupabaseClient().rpc('resolve_doctor_patient_consent', { p_code_hash: await sha256Code(normalized) });
      if (rpcError) throw new Error(rpcError.message);
      const resolved = Array.isArray(data) ? data[0] : data;
      if (!resolved) throw new Error('لم يُعثر على إذن ملف نشط.');
      setConsent(resolved as typeof consent);
      const dossierResult = await requireSupabaseClient().rpc('get_doctor_patient_dossier', { p_consent_id: (resolved as { consent_id: string }).consent_id });
      if (dossierResult.error) throw new Error(dossierResult.error.message);
      setDossier(dossierResult.data as Dossier);
      setNotice('تم فتح الملف ضمن إذن المريض النشط.');
      setConsentCode('');
      setLabCode('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر فتح ملف المريض.');
    } finally {
      setDossierLoading(false);
    }
  }

  async function saveSlot(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(''); setNotice('');
    try {
      const starts = new Date(slotStart);
      if (Number.isNaN(starts.getTime())) throw new Error('أدخل وقت بداية صالحاً.');
      const { error: rpcError } = await requireSupabaseClient().rpc('upsert_doctor_availability_slot', { p_slot_id: null, p_starts_at: starts.toISOString(), p_duration_minutes: Number(slotDuration), p_status: slotStatus });
      if (rpcError) throw new Error(rpcError.message);
      setNotice(slotStatus === 'blocked' ? 'تم حظر الموعد المحدد.' : 'تمت إضافة فتحة متاحة.');
      await loadAppointments();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'تعذر حفظ التوافر.'); }
  }

  async function saveLeave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(''); setNotice('');
    try {
      const { error: rpcError } = await requireSupabaseClient().rpc('set_doctor_leave_day', { p_leave_date: leaveDate, p_reason: leaveReason });
      if (rpcError) throw new Error(rpcError.message);
      setNotice('تم تسجيل يوم الإجازة.');
      setLeaveReason('');
      await loadAppointments();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'تعذر تسجيل يوم الإجازة.'); }
  }

  async function removeLeave(date: string) {
    setError(''); setNotice('');
    const { error: rpcError } = await requireSupabaseClient().rpc('remove_doctor_leave_day', { p_leave_date: date });
    if (rpcError) setError(rpcError.message);
    else { setNotice('تم إزالة يوم الإجازة.'); await loadAppointments(); }
  }

  async function updateAppointment(appointment: Appointment, status: string, changedStart?: string) {
    setError(''); setNotice('');
    try {
      const { error: rpcError } = await requireSupabaseClient().rpc('update_doctor_appointment', {
        p_appointment_id: appointment.id,
        p_status: status,
        p_starts_at: changedStart ? new Date(changedStart).toISOString() : appointment.starts_at,
        p_duration_minutes: appointment.duration_minutes,
        p_mode: appointment.mode,
        p_priority: appointment.priority,
        p_doctor_note: appointment.doctor_note ?? '',
        p_external_link: appointment.external_link ?? null,
      });
      if (rpcError) throw new Error(rpcError.message);
      setNotice('تم تحديث حالة الموعد.');
      await loadAppointments();
      await loadDashboard();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'تعذر تحديث الموعد.'); }
  }

  async function saveConsultation(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!consent) return;
    setConsultationBusy(true); setError(''); setNotice('');
    try {
      if (scheduleFollowUp && (!consultation.followUp || !followUpSlotId)) {
        throw new Error('اختر تاريخ المتابعة وفتحة متاحة قبل الحفظ.');
      }
      let measurements: Record<string, unknown>;
      try { measurements = JSON.parse(consultation.measurements); if (!measurements || Array.isArray(measurements)) throw new Error(); }
      catch { throw new Error('قيمة القياسات يجب أن تكون JSON كائناً، مثل: {"temperature":37.2}'); }
      const surgeries = consultation.surgeries.split(/\r?\n|،/).map((item) => item.trim()).filter(Boolean);
      const consultationInput = {
        p_consent_id: consent.consent_id,
        p_appointment_id: null,
        p_reason: consultation.reason,
        p_symptoms: consultation.symptoms,
        p_measurements: measurements,
        p_clinical_exam: consultation.clinicalExam,
        p_diagnosis: consultation.diagnosis,
        p_notes: consultation.notes,
        p_treatment_plan: consultation.treatment,
        p_soap_subjective: consultation.soapSubjective,
        p_soap_objective: consultation.soapObjective,
        p_soap_assessment: consultation.soapAssessment,
        p_soap_plan: consultation.soapPlan,
        p_follow_up_date: consultation.followUp || null,
        p_private_note: consultation.privateNote,
        p_surgeries: surgeries,
        p_height_cm: consultation.height ? Number(consultation.height) : null,
        p_weight_kg: consultation.weight ? Number(consultation.weight) : null,
        p_blood_pressure_systolic: consultation.systolic ? Number(consultation.systolic) : null,
        p_blood_pressure_diastolic: consultation.diastolic ? Number(consultation.diastolic) : null,
      };
      const { data, error: rpcError } = scheduleFollowUp
        ? await requireSupabaseClient().rpc('save_doctor_consultation_with_follow_up', {
          ...consultationInput,
          p_slot_id: followUpSlotId,
          p_mode: 'in_person',
        })
        : await requireSupabaseClient().rpc('save_doctor_consultation', consultationInput);
      if (rpcError) throw new Error(rpcError.message);
      setNotice(scheduleFollowUp
        ? 'تم حفظ الاستشارة وحجز موعد المتابعة في عملية واحدة.'
        : `تم حفظ الاستشارة في سجل المريض${typeof data === 'string' ? ' وتظهر في التسلسل الزمني' : ''}.`);
      if (scheduleFollowUp) {
        setFollowUpSlots([]);
        setFollowUpSlotsLoadedFor('');
        setFollowUpSlotId('');
        setScheduleFollowUp(false);
        await loadAppointments();
        await loadDashboard();
      }
      setDossierLoading(true);
      const dossierResult = await requireSupabaseClient().rpc('get_doctor_patient_dossier', { p_consent_id: consent.consent_id });
      if (!dossierResult.error) setDossier(dossierResult.data as Dossier);
      setDossierLoading(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر حفظ الاستشارة.');
    }
    finally { setConsultationBusy(false); }
  }

  async function loadFollowUpSlots() {
    if (!consultation.followUp) return setError('اختر تاريخ المتابعة أولاً.');
    setFollowUpSlotsLoading(true);
    setError('');
    setFollowUpSlots([]);
    setFollowUpSlotsLoadedFor('');
    setFollowUpSlotId('');
    try {
      const { data, error: rpcError } = await requireSupabaseClient().rpc('get_doctor_follow_up_slots', {
        p_date: consultation.followUp,
      });
      if (rpcError) throw new Error(rpcError.message);
      if (!Array.isArray(data)) throw new Error('تعذر قراءة الفترات المتاحة.');
      setFollowUpSlots(data as FollowUpSlot[]);
      setFollowUpSlotsLoadedFor(consultation.followUp);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحميل الفترات المتاحة.');
    } finally {
      setFollowUpSlotsLoading(false);
    }
  }

  async function loadDoctorReferrals() {
    setReferralsLoading(true);
    setError('');
    try {
      const supabase = requireSupabaseClient();
      const [incoming, outgoing] = await Promise.all([
        supabase.rpc('get_doctor_referrals', { p_direction: 'incoming' }),
        supabase.rpc('get_doctor_referrals', { p_direction: 'outgoing' }),
      ]);
      if (incoming.error) throw new Error(incoming.error.message);
      if (outgoing.error) throw new Error(outgoing.error.message);
      if (!Array.isArray(incoming.data) || !Array.isArray(outgoing.data)) throw new Error('استجابة الإحالات غير صالحة.');
      setIncomingReferrals(incoming.data as DoctorReferral[]);
      setOutgoingReferrals(outgoing.data as DoctorReferral[]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحميل الإحالات.');
    } finally {
      setReferralsLoading(false);
    }
  }

  async function createDoctorReferral(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!consent) return setError('افتح ملف المريض بإذن نشط قبل إنشاء الإحالة.');
    setError(''); setNotice('');
    const normalized = referralCode.replace(/[\s-]/g, '').toUpperCase();
    if (!/^[A-F0-9]{48}$/.test(normalized)) return setError('أدخل رمز الإحالة الكامل الذي أصدره المريض للطبيب المستقبِل.');
    setReferralsLoading(true);
    try {
      const { error: rpcError } = await requireSupabaseClient().rpc('create_doctor_referral', {
        p_source_consent_id: consent.consent_id,
        p_referral_code_hash: await sha256Code(normalized),
        p_requested_specialty: referralSpecialty.trim(),
        p_reason: referralReason.trim(),
        p_case_summary: referralSummary.trim(),
        p_urgency: referralUrgency,
      });
      if (rpcError) throw new Error(rpcError.message);
      setReferralCode('');
      setReferralSpecialty('');
      setReferralReason('');
      setReferralSummary('');
      setReferralUrgency('routine');
      setNotice('أُرسلت الإحالة للطبيب المحدد ضمن نطاق موافقة المريض.');
      await loadDoctorReferrals();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر إنشاء الإحالة.');
    } finally {
      setReferralsLoading(false);
    }
  }

  async function respondToReferral(referralId: string, status: 'accepted' | 'rejected') {
    setError(''); setNotice('');
    try {
      const { error: rpcError } = await requireSupabaseClient().rpc('respond_to_doctor_referral', {
        p_referral_id: referralId,
        p_status: status,
        p_response_note: referralResponseNotes[referralId] ?? '',
      });
      if (rpcError) throw new Error(rpcError.message);
      setNotice(status === 'accepted' ? 'قُبلت الإحالة.' : 'رُفضت الإحالة.');
      setReferralResponseNotes((current) => ({ ...current, [referralId]: '' }));
      await loadDoctorReferrals();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر الرد على الإحالة.');
    }
  }

  async function saveTemplate() {
    if (!templateName.trim() || medications.some((item) => !item.name.trim())) return setError('أدخل اسم القالب وأسماء الأدوية أولاً.');
    setError(''); setNotice('');
    const { error: rpcError } = await requireSupabaseClient().rpc('save_doctor_prescription_template', { p_template_id: null, p_name: templateName.trim(), p_medications: medications });
    if (rpcError) return setError(rpcError.message);
    setNotice('تم حفظ قالب الوصفة.');
    setTemplateName('');
    const result = await requireSupabaseClient().rpc('get_doctor_prescription_templates');
    if (!result.error) setTemplates(Array.isArray(result.data) ? result.data as typeof templates : []);
  }

  function applyTemplate(template: { id: string; name: string; medications: MedicationRow[] }) {
    setMedications(template.medications.map((item) => ({
      name: item.name ?? '', dosage: item.dosage ?? '', frequency: Number(item.frequency ?? 1), route: item.route ?? 'فموي',
      instructions: item.instructions ?? '', start: item.start ?? todayLocal(), end: item.end ?? '',
    })));
  }

  async function verifyPrescriptionRecipient(): Promise<PrescriptionRecipient | null> {
    setError('');
    setNotice('');
    setPrescriptionRecipientLoading(true);
    try {
      const authorizationCode = prescriptionCode.replace(/[\s-]/g, '').toUpperCase();
      const patientCode = prescriptionPatientCode.trim().replace(/\s/g, '').toUpperCase();
      if (!/^[A-F0-9]{48}$/.test(authorizationCode)) {
        throw new Error('أدخل رمز موافقة المريض الصادر للطبيب الحالي.');
      }
      if (!/^DZ-[A-F0-9]{12}$/.test(patientCode)) {
        throw new Error('أدخل رمز المريض بالشكل الظاهر في ملفه.');
      }
      if (!auth.user) throw new Error('انتهت الجلسة. سجّل الدخول مجدداً.');
      await auth.user.getIdToken();
      const { data, error: rpcError } = await requireSupabaseClient().rpc('get_doctor_prescription_patient', {
        p_authorization_hash: await sha256Code(authorizationCode),
        p_patient_code: patientCode,
      });
      if (rpcError) throw new Error(rpcError.message);
      const patient = data as Partial<PrescriptionRecipient> | null;
      if (!patient || typeof patient.patient_name !== 'string' || typeof patient.patient_code !== 'string') {
        throw new Error('تعذر تأكيد هوية المريض.');
      }
      const verified = { patient_name: patient.patient_name, patient_code: patient.patient_code };
      setPrescriptionRecipient(verified);
      setNotice('تم التحقق من اسم المريض ورمزه وموافقة الوصفة.');
      return verified;
    } catch (caught) {
      setPrescriptionRecipient(null);
      setError(caught instanceof Error ? caught.message : 'تعذر التحقق من هوية المريض.');
      return null;
    } finally {
      setPrescriptionRecipientLoading(false);
    }
  }

  async function submitPrescription(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(''); setNotice('');
    setPrescriptionBusy(true);
    try {
      const normalized = prescriptionCode.replace(/[\s-]/g, '').toUpperCase();
      const normalizedPatientCode = prescriptionPatientCode.trim().replace(/\s/g, '').toUpperCase();
      if (!/^[A-F0-9]{48}$/.test(normalized)) throw new Error('أدخل رمز موافقة المريض الصادر للطبيب الحالي.');
      if (!/^DZ-[A-F0-9]{12}$/.test(normalizedPatientCode)) throw new Error('أدخل رمز المريض بالشكل الظاهر في ملفه.');
      if (medications.some((item) => !item.name.trim() || !item.dosage.trim() || item.end && item.end < item.start)) throw new Error('أكمل اسم الدواء والجرعة وتواريخ كل وصفة.');
      if (!auth.user) throw new Error('انتهت الجلسة. سجّل الدخول مجدداً.');
      const recipient = prescriptionRecipient?.patient_code.toUpperCase() === normalizedPatientCode
        ? prescriptionRecipient
        : await verifyPrescriptionRecipient();
      if (!recipient) return;
      await auth.user.getIdToken();
      const batch = await requireSupabaseClient().rpc('create_doctor_prescription_batch_for_patient', {
        p_authorization_hash: await sha256Code(normalized),
        p_patient_code: normalizedPatientCode,
        p_medications: medications,
        p_pharmacy_id: selectedPharmacy || null,
      });
      if (batch.error) throw new Error(batch.error.message);
      const batchPayload = batch.data as { medication_ids?: string[] } | null;
      setPrintedPrescription({
        medications: medications.map((item) => ({ ...item })),
        medicationIds: Array.isArray(batchPayload?.medication_ids) ? batchPayload.medication_ids : [],
        doctorName: auth.profile?.full_name ?? '',
        doctorCode: auth.profile?.professional_code ?? null,
        patientName: recipient.patient_name,
        patientCode: recipient.patient_code,
        issuedAt: new Date().toISOString(),
      });
      setPrescriptionCode('');
      setPrescriptionPatientCode('');
      setPrescriptionRecipient(null);
      setNotice('وصلت الوصفة إلى ملف المريض. استُهلكت موافقته لمرة واحدة.');
      await loadActivity();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'تعذر حفظ الوصفة.'); }
    finally { setPrescriptionBusy(false); }
  }

  function printPrescription() {
    const cleanup = () => document.body.classList.remove('printing-prescription');
    window.addEventListener('afterprint', cleanup, { once: true });
    document.body.classList.add('printing-prescription');
    window.print();
  }

  async function resolveShare(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSharedResults(null); setActiveShareCode(''); setError('');
    setShareLoading(true);
    try {
      const normalized = shareCode.trim();
      if (!/^[A-F0-9]{32}$/.test(normalized.replace(/[\s-]/g, '').toUpperCase())) throw new Error('تحقق من الرمز؛ يجب إدخال الرمز الكامل كما استلمه المريض.');
      const codeHash = await sha256Code(normalized);
      const { data, error: rpcError } = await requireSupabaseClient().rpc('resolve_patient_share_code', { p_code_hash: codeHash });
      if (rpcError) throw new Error(rpcError.message);
      const rows = (data ?? []) as SharedResult[];
      if (!rows.length) throw new Error('لم تُرجع المشاركة أي نتيجة مرئية.');
      setSharedResults(rows); setActiveShareCode(normalized); setShareCode('');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'تعذر فتح المشاركة.'); }
    finally { setShareLoading(false); }
  }

  async function downloadDossierPdf(resultId: string) {
    if (!auth.user || !consent) return;
    setDownloading(resultId); setError('');
    try {
      await downloadLabResult(auth.user, resultId, undefined, consent.consent_id);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'تعذر تنزيل التقرير.'); }
    finally { setDownloading(''); }
  }

  async function downloadShared(resultId: string) {
    if (!auth.user || !activeShareCode) return;
    setDownloading(resultId); setError('');
    try { await downloadLabResult(auth.user, resultId, activeShareCode); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'تعذر تنزيل التقرير.'); }
    finally { setDownloading(''); }
  }

  async function createLabRequest(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!consent) return setError('افتح ملف المريض بإذن قبل إرسال طلب تحليل.');
    setLabLoading(true); setError(''); setNotice('');
    try {
      if (!labTests.length) throw new Error('اختر فحصاً واحداً على الأقل.');
      const { error: rpcError } = await requireSupabaseClient().rpc('create_doctor_lab_request', {
        p_consent_id: consent.consent_id,
        p_lab_id: selectedLab || null,
        p_tests: labTests,
        p_due_date: labDueDate || null,
      });
      if (rpcError) throw new Error(rpcError.message);
      setNotice(`تم إنشاء طلب التحاليل إلكترونياً${selectedLab ? ' وإرساله للمختبر المختار' : ''}.`);
      setLabTests([]);
      const result = await requireSupabaseClient().rpc('get_doctor_lab_requests', { p_consent_id: consent.consent_id });
      if (!result.error) setLabRequests(Array.isArray(result.data) ? result.data as LabRequest[] : []);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'تعذر إنشاء طلب التحاليل.'); }
    finally { setLabLoading(false); }
  }

  async function loadLabRequests() {
    if (!consent) return;
    setLabLoading(true);
    const { data, error: rpcError } = await requireSupabaseClient().rpc('get_doctor_lab_requests', { p_consent_id: consent.consent_id });
    if (rpcError) setError(rpcError.message);
    else setLabRequests(Array.isArray(data) ? data as LabRequest[] : []);
    setLabLoading(false);
  }

  async function reviewLabRequest(requestId: string) {
    setError(''); setNotice('');
    const { error: rpcError } = await requireSupabaseClient().rpc('review_doctor_lab_request', { p_request_id: requestId, p_status: 'reviewed' });
    if (rpcError) setError(rpcError.message);
    else { setNotice('تم تسجيل مراجعة طلب التحليل.'); await loadLabRequests(); }
  }

  async function loadDoctorConversations() {
    setDoctorConversationsLoading(true);
    setDoctorConversationsError('');
    try {
      const { data, error: rpcError } = await requireSupabaseClient().rpc('get_doctor_patient_conversations');
      if (rpcError) throw new Error(rpcError.message);
      if (!Array.isArray(data)) throw new Error('استجابة المحادثات غير صالحة.');
      const rows = data as DoctorConversation[];
      setDoctorConversations(rows);
      setSelectedDoctorConversationId((current) => current && rows.some((row) => row.id === current) ? current : rows[0]?.id ?? '');
    } catch (caught) {
      setDoctorConversationsError(caught instanceof Error ? caught.message : 'تعذر تحميل المحادثات.');
    } finally {
      setDoctorConversationsLoading(false);
    }
  }

  async function loadDoctorMessages(conversationId: string) {
    if (!conversationId) return;
    setDoctorMessagesLoading(true);
    setDoctorThreadError('');
    setDoctorMessages([]);
    try {
      const { data, error: rpcError } = await requireSupabaseClient().rpc('get_doctor_patient_messages', {
        p_conversation_id: conversationId,
      });
      if (rpcError) throw new Error(rpcError.message);
      if (!Array.isArray(data)) throw new Error('استجابة الرسائل غير صالحة.');
      setDoctorMessages(data as DoctorMessage[]);
    } catch (caught) {
      setDoctorThreadError(caught instanceof Error ? caught.message : 'تعذر تحميل الرسائل.');
    } finally {
      setDoctorMessagesLoading(false);
    }
  }

  async function sendDoctorMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedDoctorConversationId || !doctorMessageDraft.trim()) return;
    setDoctorThreadError('');
    try {
      const { error: rpcError } = await requireSupabaseClient().rpc('send_doctor_patient_message', {
        p_conversation_id: selectedDoctorConversationId,
        p_body: doctorMessageDraft,
      });
      if (rpcError) throw new Error(rpcError.message);
      setDoctorMessageDraft('');
      await loadDoctorMessages(selectedDoctorConversationId);
      await loadDoctorConversations();
    } catch (caught) {
      setDoctorThreadError(caught instanceof Error ? caught.message : 'تعذر إرسال الرسالة.');
    }
  }

  async function closeDoctorConversation(conversationId: string) {
    setDoctorConversationsError('');
    try {
      const { error: rpcError } = await requireSupabaseClient().rpc('close_doctor_patient_conversation', {
        p_conversation_id: conversationId,
      });
      if (rpcError) throw new Error(rpcError.message);
      setNotice('أُغلقت المحادثة. يمكن للمريض بدء محادثة جديدة عند الحاجة.');
      await loadDoctorConversations();
    } catch (caught) {
      setDoctorConversationsError(caught instanceof Error ? caught.message : 'تعذر إغلاق المحادثة.');
    }
  }

  async function loadDoctorRadiology() {
    setRadiologyLoading(true);
    try {
      const supabase = requireSupabaseClient();
      const [centersResult, ordersResult] = await Promise.all([
        supabase.rpc('get_doctor_radiology_centers'),
        supabase.rpc('get_doctor_radiology_orders'),
      ]);
      if (centersResult.error) throw new Error(centersResult.error.message);
      if (ordersResult.error) throw new Error(ordersResult.error.message);
      const centers = Array.isArray(centersResult.data) ? centersResult.data as RadiologyCenter[] : [];
      setRadiologyCenters(centers);
      setRadiologyCenterId((current) => current && centers.some((center) => center.id === current) ? current : centers[0]?.id ?? '');
      setRadiologyOrders(Array.isArray(ordersResult.data) ? ordersResult.data as DoctorRadiologyOrder[] : []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحميل مراكز وطلبات الأشعة.');
    } finally {
      setRadiologyLoading(false);
    }
  }

  async function createRadiologyOrder(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    if (!consent) {
      setError('افتح ملف المريض بإذن نشط قبل إنشاء طلب الأشعة.');
      return;
    }
    setRadiologyLoading(true);
    try {
      const { error: rpcError } = await requireSupabaseClient().rpc('create_doctor_radiology_order', {
        p_consent_id: consent.consent_id,
        p_center_id: radiologyCenterId,
        p_modality: radiologyModality,
        p_body_region: radiologyBodyRegion.trim(),
        p_indication: radiologyIndication.trim(),
        p_priority: radiologyPriority,
      });
      if (rpcError) throw new Error(rpcError.message);
      setRadiologyBodyRegion('');
      setRadiologyIndication('');
      setNotice('تم إرسال طلب الأشعة إلى المركز المختار.');
      await loadDoctorRadiology();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر إنشاء طلب الأشعة.');
    } finally {
      setRadiologyLoading(false);
    }
  }

  async function loadDoctorNotifications() {
    setNotificationsError('');
    try {
      const { data, error: rpcError } = await requireSupabaseClient().rpc('get_doctor_notifications');
      if (rpcError) throw new Error(rpcError.message);
      if (!Array.isArray(data)) throw new Error('استجابة الإشعارات غير صالحة.');
      setDoctorNotifications(data as DoctorNotification[]);
    } catch (caught) {
      setNotificationsError(caught instanceof Error ? caught.message : 'تعذر تحميل الإشعارات.');
    }
  }

  async function markDoctorNotificationRead(notificationId: string) {
    setNotificationsError('');
    const { error: rpcError } = await requireSupabaseClient().rpc('mark_doctor_notifications_read', {
      p_notification_ids: [notificationId],
    });
    if (rpcError) {
      setNotificationsError(rpcError.message);
      return;
    }
    const now = new Date().toISOString();
    setDoctorNotifications((current) => current.map((item) =>
      item.id === notificationId ? { ...item, read_at: now } : item
    ));
  }

  useEffect(() => {
    if (tab === 'radiology' && auth.profile) void loadDoctorRadiology();
  }, [tab, auth.profile]);

  useEffect(() => {
    if (!auth.profile || !auth.user) return;
    const supabase = requireSupabaseClient();
    void loadDoctorNotifications();
    const channel = supabase
      .channel(`doctor-notifications-${auth.user.uid}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'doctor_notifications',
        filter: `recipient_id=eq.${auth.user.uid}`,
      }, () => void loadDoctorNotifications())
      .subscribe((status) => {
        setRealtimeError(status === 'CHANNEL_ERROR' || status === 'TIMED_OUT'
          ? 'التحديث الفوري غير متاح حالياً؛ أعد تحميل الإشعارات يدوياً.'
          : '');
      });
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [auth.profile, auth.user]);

  const filteredAppointments = appointments
    .filter((appointment) => {
      const patientMatch = (appointment.patient_name ?? '').toLocaleLowerCase('ar-DZ').includes(appointmentSearch.trim().toLocaleLowerCase('ar-DZ'));
      const modeMatch = appointmentMode === 'all' || appointment.mode === appointmentMode;
      const statusMatch = appointmentStatus === 'all' || appointment.status === appointmentStatus;
      return patientMatch && modeMatch && statusMatch;
    })
    .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());
  const calendarGroups = filteredAppointments.reduce<Record<string, Appointment[]>>((groups, appointment) => {
    const dateKey = appointment.starts_at.slice(0, 10);
    groups[dateKey] = [...(groups[dateKey] ?? []), appointment];
    return groups;
  }, {});
  const selectedDoctorConversation = doctorConversations.find((conversation) => conversation.id === selectedDoctorConversationId) ?? null;

  function shiftCalendarDate(direction: -1 | 1) {
    const base = new Date(`${calendarDate}T12:00:00`);
    if (calendarView === 'day') base.setDate(base.getDate() + direction);
    if (calendarView === 'week') base.setDate(base.getDate() + (direction * 7));
    if (calendarView === 'month') base.setMonth(base.getMonth() + direction);
    setCalendarDate(new Date(base.getTime() - base.getTimezoneOffset() * 60_000).toISOString().slice(0, 10));
  }

  function statusClass(status: string) {
    if (status === 'confirmed' || status === 'completed') return 'bg-emerald-50 text-emerald-800';
    if (status === 'pending' || status === 'changed' || status === 'requested') return 'bg-amber-50 text-amber-900';
    if (status === 'rejected' || status === 'canceled' || status === 'no_show') return 'bg-rose-50 text-rose-800';
    return 'bg-sky-50 text-sky-800';
  }

  function appointmentModeLabel(mode: Appointment['mode']) {
    return mode === 'remote'
      ? 'سجل سابق عن بُعد — التواصل عبر الرسائل النصية فقط'
      : 'حضوري';
  }

  function appointmentActions(appointment: Appointment) {
    return (
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => void updateAppointment(appointment, 'confirmed')} className="focus-ring rounded-lg bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">قبول</button>
        <button type="button" onClick={() => { const next = window.prompt('أدخل التاريخ والوقت الجديد بصيغة YYYY-MM-DDTHH:mm', localDateTime(new Date(appointment.starts_at))); if (next) void updateAppointment(appointment, 'changed', next); }} className="focus-ring rounded-lg bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">تغيير الوقت</button>
        <button type="button" onClick={() => void updateAppointment(appointment, 'rejected')} className="focus-ring rounded-lg bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">رفض</button>
        <button type="button" onClick={() => void updateAppointment(appointment, 'canceled')} className="focus-ring rounded-lg bg-slate-100 px-3 py-2 text-xs font-bold text-slate-700">إلغاء</button>
        <button type="button" onClick={() => void updateAppointment(appointment, 'no_show')} className="focus-ring rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold">لم يحضر</button>
        <button type="button" onClick={() => void updateAppointment(appointment, 'completed')} className="focus-ring rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold">مكتمل</button>
      </div>
    );
  }

  const now = new Date();
  const statisticsChartMax = Math.max(1, ...(statistics?.daily ?? []).map((day) => Math.max(day.appointments, day.consultations, day.lab_requests)));
  const timeBasedAppointments = filteredAppointments.filter((appointment) => {
    const start = new Date(appointment.starts_at);
    const end = new Date(start.getTime() + appointment.duration_minutes * 60_000);
    return now >= new Date(start.getTime() - 60 * 60_000) && now <= new Date(end.getTime() + 60 * 60_000)
      && ['pending', 'confirmed', 'changed'].includes(appointment.status);
  });

  const tabs: { id: Tab; label: string }[] = [
    { id: 'dashboard', label: 'Tableau de bord' }, { id: 'myappointments', label: 'Mes rendez-vous' }, { id: 'mypatients', label: 'Mes patients' }, { id: 'appointments', label: 'Rendez-vous' },
    { id: 'dossier', label: 'Dossier patient' }, { id: 'prescription', label: 'Ordonnance' }, { id: 'labs', label: 'Analyses' },
    { id: 'radiology', label: 'Imagerie' }, { id: 'referrals', label: 'Références' },
    { id: 'messages', label: 'Messages' }, { id: 'notifications', label: 'Notifications' },
    { id: 'statistics', label: 'Statistiques' }, { id: 'profile', label: 'Profil professionnel' },
    { id: 'cabinet', label: 'Cabinet' },
  ];
  const unreadNotifications = doctorNotifications.filter((item) => !item.read_at).length;
  const dashboardDateIsToday = dashboardDate !== null && dashboardDate === todayLocal();
  const dashboardDateLabel = dashboardDate
    ? new Intl.DateTimeFormat(localeCode, { dateStyle: 'long' }).format(new Date(`${dashboardDate}T12:00:00`))
    : '';
  const dashboardDateTitle = dashboardDate
    ? dashboardDateIsToday ? translateDoctorText('du jour', locale) : `${locale === 'ar' ? 'بتاريخ ' : locale === 'fr' ? 'du ' : 'on '}${dashboardDateLabel}`
    : '';
  const dashboardDateQualifier = dashboardDate
    ? dashboardDateIsToday ? translateDoctorText('aujourd’hui', locale) : `${locale === 'ar' ? 'في ' : locale === 'fr' ? 'du ' : 'on '}${dashboardDateLabel}`
    : '';
  const dashboardDateEmptyLabel = dashboardDate
    ? dashboardDateIsToday ? translateDoctorText('aujourd’hui', locale) : `${locale === 'ar' ? 'بتاريخ ' : locale === 'fr' ? 'le ' : 'on '}${dashboardDateLabel}`
    : locale === 'ar' ? 'للتاريخ المحدد' : locale === 'fr' ? 'pour la date chargée' : 'for the loaded date';
  function dashboardMetric(value: number | undefined) {
    if (dashboardLoading) return '…';
    if (dashboardError || !dashboard || value === undefined) return '—';
    return formatNumber(value);
  }
  const nearbyPharmacies = useMemo(() => {
    if (!doctorLocation) return pharmacies;
    return [...pharmacies].sort((first, second) => {
      const firstDistance = first.latitude != null && first.longitude != null
        ? distanceInKilometers(doctorLocation.latitude, doctorLocation.longitude, first.latitude, first.longitude)
        : Number.POSITIVE_INFINITY;
      const secondDistance = second.latitude != null && second.longitude != null
        ? distanceInKilometers(doctorLocation.latitude, doctorLocation.longitude, second.latitude, second.longitude)
        : Number.POSITIVE_INFINITY;
      return firstDistance - secondDistance;
    });
  }, [doctorLocation, pharmacies]);
  function locateDoctor() {
    if (!navigator.geolocation) {
      setError('تحديد الموقع غير مدعوم في هذا المتصفح.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => setDoctorLocation({ latitude: position.coords.latitude, longitude: position.coords.longitude }),
      () => setError('تعذر تحديد موقعك. فعّل إذن الموقع في المتصفح ثم أعد المحاولة.'),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 300000 },
    );
  }

  return (
    <PageFrame active="doctor" compactRestrictedDoctor={!auth.loading && !auth.user}>
      <style jsx global>{`
        @media print {
          body { background:#fff!important; }
          body * { visibility:hidden!important; }
          .print-prescription,.print-prescription * { visibility:visible!important; }
          .print-prescription { position:absolute; inset:0; width:100%; border:0!important; box-shadow:none!important; margin:0; padding:24mm 18mm; background:#fff; }
          .print-prescription .no-print { display:none!important; }
          body.printing-prescription { margin:0!important; }
          body.printing-prescription .print-prescription { position:absolute; min-height:100vh; padding:16mm 18mm; color:#111827!important; font-size:12pt; }
          body.printing-prescription .prescription-print-header { border-color:#94a3b8!important; padding-bottom:12mm; }
          body.printing-prescription .prescription-medication { break-inside:avoid; page-break-inside:avoid; border-color:#cbd5e1!important; background:#fff!important; }
          body.printing-prescription .prescription-signature { margin-top:24mm; }
          .print-statistics,.print-statistics * { visibility:visible!important; }
          .print-statistics { position:absolute; inset:0; width:100%; border:0!important; box-shadow:none!important; margin:0; padding:16mm; background:#fff; }
          .print-statistics .no-print { display:none!important; }
        }
      `}</style>

      {auth.loading && <Notice kind="info">جارٍ التحقق من الحساب المهني…</Notice>}
      {!auth.loading && !auth.user && auth.error && <Notice>{auth.error}</Notice>}
      {!auth.loading && !auth.user && !auth.error && <SignInPrompt message="سجّل الدخول بحساب طبيب موثّق لفتح مساحة العمل." />}
      {!auth.loading && auth.user && auth.error && <Notice>{auth.error}</Notice>}
      {auth.profile && (
        <div className={`doctor-portal-shell ${sidebarCollapsed ? 'doctor-portal-shell--collapsed' : ''} ${tab === 'dashboard' ? 'doctor-dashboard-shell' : ''}`}>
          <aside className="doctor-sidebar" aria-label="Navigation principale de l’espace médecin" tabIndex={0}>
            <div className="doctor-sidebar-brand">
              <span className="doctor-sidebar-mark dz-logo-mark"><img src="/logo-mark.png" alt="" /></span>
              <span className="doctor-sidebar-brand-copy">
                <strong>Espace médecin</strong>
                <small>Doctor DZ</small>
              </span>
            </div>
            <button
              type="button"
              className="doctor-sidebar-toggle"
              onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
              aria-expanded={!sidebarCollapsed}
              aria-label={sidebarCollapsed ? 'توسيع القائمة الجانبية' : 'طي القائمة الجانبية'}
              title={sidebarCollapsed ? 'توسيع القائمة' : 'طي القائمة'}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d={sidebarCollapsed ? 'm9 5 7 7-7 7' : 'm15 5-7 7 7 7'} />
              </svg>
            </button>
            <p className="doctor-sidebar-label">Navigation</p>
            <nav className="doctor-sidebar-nav" aria-label="التنقل الرئيسي لمساحة الطبيب">
              {tabs.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  aria-current={tab === item.id ? 'page' : undefined}
                  className={`doctor-sidebar-item ${tab === item.id ? 'is-active' : ''}`}
                  title={sidebarCollapsed ? item.label : undefined}
                >
                  <DoctorTabIcon tab={item.id} />
                  <span>{item.label}</span>
                  {item.id === 'notifications' && unreadNotifications > 0 && <span className="doctor-sidebar-badge">{formatNumber(unreadNotifications)}</span>}
                </button>
              ))}
              <Link href="/doctor/staff" className="doctor-sidebar-item" title={sidebarCollapsed ? 'Équipe du cabinet' : undefined}>
                <DoctorTabIcon tab="cabinet" /><span>Équipe du cabinet</span>
              </Link>
            </nav>
            <div className="doctor-sidebar-foot">
              <span className="doctor-sidebar-secure-dot" aria-hidden="true" />
              <span><strong>حساب مهني موثّق</strong><small>رعاية بموافقة المريض</small></span>
            </div>
          </aside>

          <div className="doctor-workspace">
            <nav className="doctor-mobile-nav" aria-label="Navigation de l’espace médecin">
              {tabs.map((item) => (
                <button key={item.id} type="button" onClick={() => setTab(item.id)} aria-current={tab === item.id ? 'page' : undefined} className={`doctor-mobile-item ${tab === item.id ? 'is-active' : ''}`}>
                  <DoctorTabIcon tab={item.id} />
                  <span>{item.label}</span>
                  {item.id === 'notifications' && unreadNotifications > 0 && <span className="doctor-sidebar-badge">{formatNumber(unreadNotifications)}</span>}
                </button>
              ))}
              <Link href="/doctor/staff" className="doctor-mobile-item">
                <DoctorTabIcon tab="cabinet" /><span>Équipe du cabinet</span>
              </Link>
            </nav>
            {tab !== 'dashboard' && (
              <header className="doctor-workspace-header">
                <div>
                  <p className="doctor-workspace-eyebrow">مساحة الطبيب · الرعاية بموافقة المريض</p>
                  <h1>مرحباً، د. {auth.profile.full_name}</h1>
                </div>
                <div className="doctor-verification-badge">
                  <span className="doctor-verification-dot" aria-hidden="true" />
                  <span><small>حساب مهني موثّق</small><strong dir="ltr">{auth.profile.professional_code ?? '—'}</strong></span>
                </div>
              </header>
            )}
            <div className="doctor-workspace-main">
          {(error || notice) && <div className="mb-6"><Notice kind={error ? 'error' : 'success'}>{error || notice}</Notice></div>}

          {tab === 'dashboard' && (
            <div className="doctor-dashboard" lang={locale}>
              <section className="doctor-dashboard-hero" aria-labelledby="doctor-dashboard-title">
                <div className="doctor-dashboard-welcome">
                  <p className="doctor-dashboard-eyebrow">Votre espace de travail</p>
                  <h1 id="doctor-dashboard-title">Bonjour Dr. {auth.profile.full_name}</h1>
                  <p className="doctor-dashboard-intro">Un aperçu clair de votre agenda, de vos rendez-vous et des informations partagées avec vous.</p>
                  <div className="doctor-dashboard-actions">
                    <button type="button" onClick={() => setTab('dossier')} className="doctor-action-primary">Ouvrir un dossier patient</button>
                    <button type="button" onClick={() => setTab('prescription')} className="doctor-action-secondary">Rédiger une ordonnance</button>
                  </div>
                </div>
                <figure className="doctor-dashboard-art">
                  <Image src="/role-art/doctor.webp" alt="Illustration de l’espace médecin Doctor DZ" fill priority sizes="(max-width: 760px) 100vw, 38vw" className="doctor-dashboard-art-image" />
                  <figcaption><span className="doctor-dashboard-art-dot" /> Doctor DZ <span>·</span> Espace médecin</figcaption>
                </figure>
              </section>

              <section className="doctor-dashboard-metrics" aria-label={dashboardDateTitle ? `${translateDoctorText('Indicateurs', locale)} ${dashboardDateTitle}` : translateDoctorText('Indicateurs', locale)}>
                <article className="doctor-stat-card doctor-stat-card--appointments">
                  <span className="doctor-stat-mark" aria-hidden="true">01</span>
                  <p>Rendez-vous {dashboardDateQualifier}</p>
                  <strong>{dashboardMetric(dashboard?.today_appointments)}</strong>
                  <small>{translateDoctorText('Selon votre agenda', locale)}{dashboardDateTitle ? ` ${dashboardDateTitle}` : ''}</small>
                </article>
                <article className="doctor-stat-card doctor-stat-card--confirmations">
                  <span className="doctor-stat-mark" aria-hidden="true">02</span>
                  <p>À confirmer</p>
                  <strong>{dashboardMetric(dashboard?.pending_confirmations)}</strong>
                  <small>Demandes en attente de votre décision</small>
                </article>
                <article className="doctor-stat-card doctor-stat-card--waiting">
                  <span className="doctor-stat-mark" aria-hidden="true">03</span>
                  <p>Horaires de rendez-vous écoulés</p>
                  <strong>{dashboardMetric(dashboard?.waiting_patients)}</strong>
                  <small>Calculé depuis l’agenda ; ne confirme pas la présence du patient.</small>
                </article>
                <button type="button" onClick={() => setTab('labs')} className="doctor-stat-card doctor-stat-card--labs">
                  <span className="doctor-stat-mark" aria-hidden="true">04</span>
                  <p>Résultats à examiner</p>
                  <strong>{dashboardMetric(dashboard?.lab_reviews)}</strong>
                  <small>Ouvrir les analyses <span aria-hidden="true">↗</span></small>
                </button>
              </section>

              <div className="doctor-dashboard-lower">
                <section className="doctor-dashboard-schedule" aria-labelledby="doctor-schedule-title">
                  <div className="doctor-dashboard-section-heading">
                    <div>
                      <p className="doctor-dashboard-eyebrow">Votre agenda</p>
                      <h2 id="doctor-schedule-title">{dashboardDateTitle ? `${locale === 'ar' ? 'برنامج' : 'Le programme'} ${dashboardDateTitle}` : translateDoctorText('Votre programme', locale)}</h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => void loadDashboard()}
                      className="doctor-dashboard-refresh"
                      aria-busy={dashboardLoading}
                      disabled={dashboardLoading}
                    >
                      {dashboardLoading ? 'Chargement…' : dashboardError ? 'Réessayer' : 'Actualiser'}
                    </button>
                  </div>
                  {dashboardLoading ? (
                    <p className="doctor-dashboard-empty" role="status">Chargement de l’agenda…</p>
                  ) : dashboardError || !dashboard ? (
                    <div className="doctor-dashboard-retry-state">
                      <p className="doctor-dashboard-empty" role="status">
                        {dashboardError ? 'Les données du tableau sont indisponibles.' : 'Aperçu des rendez-vous indisponible pour le moment.'}
                      </p>
                      <button type="button" onClick={() => void loadDashboard()} className="doctor-dashboard-refresh">Réessayer</button>
                    </div>
                  ) : dashboard.schedule.length ? (
                    <div className="doctor-schedule-list">
                      {dashboard.schedule.map((item) => (
                        <article key={item.id} className="doctor-schedule-row">
                          <time dateTime={item.starts_at}>{new Date(item.starts_at).toLocaleTimeString(localeCode, { hour: '2-digit', minute: '2-digit' })}</time>
                          <div className="doctor-schedule-patient">
                            <h3>{item.patient_name ?? 'Patient — accès limité'}</h3>
                            <p>{item.duration_minutes} min <span>·</span> {item.mode === 'remote' ? 'À distance' : 'Au cabinet'}</p>
                          </div>
                          <span className="doctor-schedule-status">{dashboardStatusNames[item.status] ?? item.status}</span>
                        </article>
                      ))}
                    </div>
                  ) : (
                    <p className="doctor-dashboard-empty">
                      {locale === 'ar' ? 'لا توجد مواعيد مقررة' : locale === 'fr' ? 'Aucun rendez-vous prévu' : 'No appointments scheduled'} {dashboardDateEmptyLabel}.
                    </p>
                  )}
                  <p className="doctor-dashboard-data-note">Les indicateurs et les rendez-vous reflètent les données disponibles dans votre espace.</p>
                </section>

                <div className="doctor-dashboard-aside">
                  <button type="button" onClick={() => setTab('labs')} className="doctor-results-card">
                    <span className="doctor-results-copy">
                      <span className="doctor-dashboard-eyebrow">Espace résultats</span>
                      <strong>Examiner les résultats partagés</strong>
                      <span className="doctor-results-link">Accéder aux analyses <span aria-hidden="true">↗</span></span>
                    </span>
                    <span className="doctor-results-art">
                      <Image src="/feature-art/doctor-results.webp" alt="" fill sizes="160px" className="object-contain" />
                    </span>
                  </button>
                  <section className="doctor-dashboard-shortcuts" aria-labelledby="doctor-shortcuts-title">
                    <div className="doctor-dashboard-section-heading">
                      <div>
                        <p className="doctor-dashboard-eyebrow">Accès direct</p>
                        <h2 id="doctor-shortcuts-title">Vos outils</h2>
                      </div>
                    </div>
                    <div className="doctor-shortcut-list">
                      {[
                        ['appointments', 'Rendez-vous'],
                        ['dossier', 'Dossier patient'],
                        ['prescription', 'Ordonnance'],
                        ['labs', 'Analyses'],
                        ['statistics', 'Statistiques'],
                      ].map(([target, label]) => (
                        <button key={target} type="button" onClick={() => setTab(target as Tab)}>{label}<span aria-hidden="true">↗</span></button>
                      ))}
                    </div>
                  </section>
                  <section className="doctor-dashboard-prescriptions" aria-labelledby="doctor-prescriptions-title">
                    <div className="doctor-dashboard-section-heading">
                      <div>
                        <p className="doctor-dashboard-eyebrow">Activité des ordonnances</p>
                        <h2 id="doctor-prescriptions-title">Récentes</h2>
                      </div>
                      <span className="doctor-today-count">{activityLoading ? '…' : activity ? formatNumber(activity.today_count) : '—'} aujourd’hui</span>
                    </div>
                    {activityLoading ? (
                      <p className="doctor-dashboard-empty doctor-dashboard-empty--compact">Chargement de l’activité…</p>
                    ) : activity ? activity.recent_prescriptions.length ? (
                      <div className="doctor-prescription-list">
                        {activity.recent_prescriptions.map((row) => (
                          <article key={row.id} className="doctor-prescription-row">
                            <div>
                              <h3>{row.name}</h3>
                              <p>{row.dosage} · {formatNumber(row.frequency_per_day)} fois / jour</p>
                            </div>
                            <time dateTime={row.created_at}>{new Date(row.created_at).toLocaleDateString(localeCode, { day: '2-digit', month: 'short' })}</time>
                          </article>
                        ))}
                      </div>
                    ) : (
                      <p className="doctor-dashboard-empty doctor-dashboard-empty--compact">Aucune ordonnance enregistrée récemment.</p>
                    ) : <p className="doctor-dashboard-empty doctor-dashboard-empty--compact">Activité des ordonnances indisponible pour le moment.</p>}
                  </section>
                </div>
              </div>
            </div>
          )}

          {tab === 'appointments' && (
            <>
              <div className="mb-6 flex flex-col gap-4">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div><p className="text-xs font-bold text-sky-700">تقويم العمل</p><h2 className="mt-1 text-2xl font-black text-brand-deep">إدارة المواعيد والتوافر</h2></div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" onClick={() => shiftCalendarDate(-1)} aria-label="النطاق السابق" className="focus-ring h-10 rounded-xl border border-slate-200 px-3 text-sm font-black text-brand-deep">‹</button>
                    <input type="date" value={calendarDate} onChange={(event) => setCalendarDate(event.target.value)} className="focus-ring h-10 rounded-xl border border-slate-200 px-3 text-sm" />
                    <button type="button" onClick={() => setCalendarDate(todayLocal())} className="focus-ring h-10 rounded-xl border border-sky-200 px-3 text-xs font-bold text-brand-deep">اليوم</button>
                    <button type="button" onClick={() => shiftCalendarDate(1)} aria-label="النطاق التالي" className="focus-ring h-10 rounded-xl border border-slate-200 px-3 text-sm font-black text-brand-deep">›</button>
                    <select value={calendarView} onChange={(event) => setCalendarView(event.target.value as 'day' | 'week' | 'month')} className="focus-ring h-10 rounded-xl border border-slate-200 px-3 text-sm"><option value="day">يومي</option><option value="week">أسبوعي</option><option value="month">شهري</option></select>
                  </div>
                </div>
                <div className="rounded-[20px] border border-sky-100 bg-white p-2 shadow-sm">
                  <div className="grid grid-cols-3 gap-2" aria-label="طريقة عرض المواعيد">
                    {([
                      ['calendar', 'تقويم النطاق'],
                      ['list', 'قائمة'],
                      ['time', 'مواعيد حول الوقت الحالي'],
                    ] as const).map(([view, label]) => (
                      <button key={view} type="button" onClick={() => setAppointmentView(view)} aria-pressed={appointmentView === view} className={`focus-ring min-h-11 rounded-[14px] px-3 text-sm font-black transition ${appointmentView === view ? 'bg-brand-dark text-white' : 'text-slate-600 hover:bg-sky-50'}`}>{label}</button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="grid gap-6 xl:grid-cols-[.75fr_1.25fr]">
                <div className="space-y-6">
                  <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm"><h3 className="font-black text-brand-deep">إضافة فتحة أو حظر وقت</h3><form onSubmit={saveSlot} className="mt-4 grid gap-3"><Field label="تاريخ ووقت البداية" type="datetime-local" required value={slotStart} onChange={(event) => setSlotStart(event.target.value)} /><div className="grid grid-cols-2 gap-3"><label className="block"><span className="mb-2 block text-sm font-extrabold text-slate-700">المدة</span><select value={slotDuration} onChange={(event) => setSlotDuration(event.target.value)} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3">{[15,20,30,45,60].map((duration) => <option key={duration} value={duration}>{formatNumber(duration)} دقيقة</option>)}</select></label><label className="block"><span className="mb-2 block text-sm font-extrabold text-slate-700">الحالة</span><select value={slotStatus} onChange={(event) => setSlotStatus(event.target.value as 'available' | 'blocked')} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3"><option value="available">متاح</option><option value="blocked">محظور</option></select></label></div><button className="focus-ring rounded-xl bg-brand-dark px-4 py-3 font-black text-white">حفظ التوافر</button></form></section>
                  <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm"><h3 className="font-black text-brand-deep">يوم إجازة</h3><form onSubmit={saveLeave} className="mt-4 space-y-3"><Field label="التاريخ" type="date" required value={leaveDate} onChange={(event) => setLeaveDate(event.target.value)} /><Field label="سبب الإجازة" maxLength={300} value={leaveReason} onChange={(event) => setLeaveReason(event.target.value)} /><button className="focus-ring w-full rounded-xl border border-brand-dark px-4 py-3 font-black text-brand-deep">تسجيل الإجازة</button></form>{availability.leave_days.length > 0 && <ul className="mt-4 space-y-2">{availability.leave_days.map((leave) => <li key={leave.id} className="flex items-center justify-between gap-3 rounded-xl bg-sky-50 px-3 py-2 text-xs"><span>{formatDate(leave.leave_date)} · {leave.reason || 'إجازة'}</span><button type="button" onClick={() => void removeLeave(leave.leave_date)} className="font-bold text-red-700">إزالة</button></li>)}</ul>}</section>
                </div>
                <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm">
                  <div className="flex items-end justify-between gap-3"><div><p className="text-xs font-bold text-sky-700">النطاق المحدد</p><h3 className="mt-1 text-xl font-black text-brand-deep">{appointmentView === 'time' ? 'مواعيد ضمن نافذة الجدول الزمني' : appointmentView === 'calendar' ? 'تقويم المواعيد والفترات' : 'قائمة المواعيد والفترات'}</h3></div><button type="button" onClick={() => void loadAppointments()} className="focus-ring rounded-full border border-sky-200 px-4 py-2 text-xs font-bold">تحديث</button></div>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <label className="sm:col-span-2"><span className="sr-only">البحث باسم المريض</span><input value={appointmentSearch} onChange={(event) => setAppointmentSearch(event.target.value)} placeholder="البحث باسم المريض" className="focus-ring h-11 w-full rounded-xl border border-slate-200 px-3 text-sm" /></label>
                    <select aria-label="تصفية المواعيد حسب طريقة الاستشارة" value={appointmentMode} onChange={(event) => setAppointmentMode(event.target.value as 'all' | 'in_person')} className="focus-ring h-11 rounded-xl border border-slate-200 px-3 text-sm"><option value="all">كل المواعيد</option><option value="in_person">حضوري</option></select>
                    <select aria-label="تصفية المواعيد حسب الحالة" value={appointmentStatus} onChange={(event) => setAppointmentStatus(event.target.value)} className="focus-ring h-11 rounded-xl border border-slate-200 px-3 text-sm"><option value="all">كل الحالات</option>{Object.entries(statusNames).map(([status, label]) => <option key={status} value={status}>{label}</option>)}</select>
                  </div>
                  {appointmentView === 'time' && <p className="mt-4 rounded-xl border border-sky-100 bg-sky-50/60 px-4 py-3 text-xs leading-6 text-slate-600">عرض مبني على الجدول ضمن النطاق المحدد: يشمل المواعيد المعلقة أو المؤكدة أو المعدّلة التي تقع بين ساعة قبل بدايتها وساعة بعد نهايتها. لا يثبت حضور المريض؛ لا يتوفر فحص حضور فعلي في التطبيق.</p>}
                  {availability.slots.length > 0 && <div className="mt-4 flex flex-wrap gap-2">{availability.slots.map((slot) => <span key={slot.id} className={`rounded-full px-3 py-1.5 text-xs font-bold ${slot.status === 'blocked' ? 'bg-slate-200 text-slate-700' : 'bg-emerald-50 text-emerald-800'}`}>{formatTimestamp(slot.starts_at)} · {slot.status === 'blocked' ? 'محظور' : 'متاح'} · {formatNumber(slot.duration_minutes)}د</span>)}</div>}
                  {appointmentView === 'calendar' && (
                    Object.keys(calendarGroups).length ? <div className="mt-5 grid gap-3 md:grid-cols-2">{Object.entries(calendarGroups).map(([dateKey, items]) => <article key={dateKey} className="rounded-[18px] border border-sky-100 bg-sky-50/30 p-4"><h4 className="border-b border-sky-100 pb-3 text-sm font-black text-brand-deep">{formatDate(dateKey)}</h4><div className="divide-y divide-sky-100">{items.map((appointment) => <article key={appointment.id} className="py-3"><div className="flex items-start justify-between gap-3"><div><p className="font-black text-brand-deep">{appointment.patient_name ?? 'مريض بإذن محدود'}</p><p className="mt-1 text-xs text-slate-500">{new Intl.DateTimeFormat(localeCode, { timeStyle: 'short' }).format(new Date(appointment.starts_at))} · {formatNumber(appointment.duration_minutes)}د · {appointmentModeLabel(appointment.mode)}</p></div><span className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-bold ${statusClass(appointment.status)}`}>{statusNames[appointment.status] ?? appointment.status}</span></div>{appointment.reason && <p className="mt-2 text-sm text-slate-600">{appointment.reason}</p>}{appointmentActions(appointment)}</article>)}</div></article>)}</div> : <p className="mt-5 rounded-xl border border-dashed border-sky-200 p-6 text-center text-sm text-slate-500">لا توجد مواعيد مطابقة في النطاق المحدد.</p>
                  )}
                  {appointmentView === 'list' && (
                    filteredAppointments.length ? <div className="mt-5 divide-y divide-sky-100">{filteredAppointments.map((appointment) => <article key={appointment.id} className="py-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-black text-brand-deep">{appointment.patient_name ?? 'مريض بإذن محدود'}</p><p className="mt-1 text-xs text-slate-500">{formatTimestamp(appointment.starts_at)} · {formatNumber(appointment.duration_minutes)}د · {appointmentModeLabel(appointment.mode)} · أولوية {appointment.priority}</p>{appointment.reason && <p className="mt-2 text-sm text-slate-600">{appointment.reason}</p>}</div><span className={`rounded-full px-3 py-1.5 text-xs font-bold ${statusClass(appointment.status)}`}>{statusNames[appointment.status] ?? appointment.status}</span></div>{appointmentActions(appointment)}</article>)}</div> : <p className="mt-5 rounded-xl border border-dashed border-sky-200 p-6 text-center text-sm text-slate-500">لا توجد مواعيد مطابقة للفلاتر.</p>
                  )}
                  {appointmentView === 'time' && (
                    timeBasedAppointments.length ? <div className="mt-5 divide-y divide-sky-100">{timeBasedAppointments.map((appointment) => <article key={appointment.id} className="py-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-black text-brand-deep">{appointment.patient_name ?? 'مريض بإذن محدود'}</p><p className="mt-1 text-xs text-slate-500">{formatTimestamp(appointment.starts_at)} · {formatNumber(appointment.duration_minutes)}د · {appointmentModeLabel(appointment.mode)}</p></div><span className={`rounded-full px-3 py-1.5 text-xs font-bold ${statusClass(appointment.status)}`}>{statusNames[appointment.status] ?? appointment.status}</span></div>{appointmentActions(appointment)}</article>)}</div> : <p className="mt-5 rounded-xl border border-dashed border-sky-200 p-6 text-center text-sm text-slate-500">لا توجد مواعيد مجدولة ضمن نافذة الجدول الزمني والفلاتر.</p>
                  )}
                </section>
              </div>
            </>
          )}

          {tab === 'dossier' && (
            <>
              <section className="mb-6 rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7"><p className="text-xs font-bold text-sky-700">وصول مريض مصرح به</p><h2 className="mt-1 text-xl font-black text-brand-deep">فتح ملف المريض</h2><form onSubmit={resolvePatientConsent} className="mt-4 flex flex-col gap-3 sm:flex-row"><input value={consentCode} onChange={(event) => setConsentCode(event.target.value)} dir="ltr" required maxLength={70} placeholder="رمز إذن ملف المريض" className="focus-ring min-h-12 flex-1 rounded-[14px] border border-slate-200 bg-slate-50 px-4 font-mono" /><button disabled={dossierLoading} className="focus-ring rounded-xl bg-brand-dark px-5 py-3 font-black text-white disabled:opacity-50">{dossierLoading ? 'جارٍ فتح الملف…' : 'فتح الملف المصرح به'}</button></form>{consent && <p className="mt-3 text-xs text-slate-500">الإذن نشط حتى {formatTimestamp(consent.expires_at)} · {consent.patient_name} · {consent.patient_code}</p>}</section>
              {!dossier ? <p className="rounded-[24px] border border-dashed border-sky-200 bg-sky-50/40 p-10 text-center text-sm leading-7 text-slate-600">أدخل رمز إذن ملف أصدره المريض للطبيب المحدد. لن يعرض النظام بيانات ملف غير مصرّح به.</p> : (
                <div className="grid gap-6 xl:grid-cols-[.72fr_1.28fr]">
                  <div className="space-y-6">
                    <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm"><p className="text-xs font-bold text-sky-700">هوية المريض</p><h3 className="mt-1 text-2xl font-black text-brand-deep">{dossier.patient.full_name}</h3><p dir="ltr" className="mt-2 font-mono text-sm text-slate-600">{dossier.patient.patient_code}</p></section>
                    <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm"><h3 className="font-black text-brand-deep">الصحة الأساسية</h3><dl className="mt-4 space-y-3 text-sm"><div className="flex justify-between gap-3"><dt className="text-slate-500">فصيلة الدم</dt><dd className="font-bold">{dossier.health_profile.blood_group ?? 'غير مسجلة'}</dd></div><div><dt className="text-slate-500">الحالات المزمنة</dt><dd className="mt-1 font-bold">{dossier.health_profile.chronic_conditions.join('، ') || 'لا توجد'}</dd></div><div><dt className="text-slate-500">الحساسيات</dt><dd className="mt-1 font-bold">{dossier.health_profile.allergies.join('، ') || 'لا توجد'}</dd></div></dl></section>
                    <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm"><h3 className="font-black text-brand-deep">ملخص سريري</h3><dl className="mt-4 space-y-3 text-sm"><div className="flex justify-between"><dt className="text-slate-500">الطول</dt><dd className="font-bold">{dossier.clinical_summary.height_cm ? `${dossier.clinical_summary.height_cm} سم` : 'غير مسجل'}</dd></div><div className="flex justify-between"><dt className="text-slate-500">الوزن</dt><dd className="font-bold">{dossier.clinical_summary.weight_kg ? `${dossier.clinical_summary.weight_kg} كغ` : 'غير مسجل'}</dd></div><div className="flex justify-between"><dt className="text-slate-500">ضغط الدم</dt><dd className="font-bold">{dossier.clinical_summary.blood_pressure_systolic ? `${dossier.clinical_summary.blood_pressure_systolic}/${dossier.clinical_summary.blood_pressure_diastolic}` : 'غير مسجل'}</dd></div><div><dt className="text-slate-500">عمليات سابقة</dt><dd className="mt-1 font-bold">{dossier.clinical_summary.surgeries.join('، ') || 'لا توجد'}</dd></div></dl></section>
                    {dossier.private_notes.length > 0 && <section className="rounded-[24px] border border-amber-200 bg-amber-50 p-5 shadow-sm"><h3 className="font-black text-amber-950">ملاحظاتك الخاصة</h3><div className="mt-3 space-y-3">{dossier.private_notes.map((note) => <article key={note.id} className="rounded-xl bg-white/80 p-3"><p className="text-sm leading-6">{note.note}</p><time className="mt-2 block text-xs text-slate-500">{formatTimestamp(note.created_at)}</time></article>)}</div></section>}
                  </div>
                  <div className="space-y-6">
                    <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm"><div className="flex items-end justify-between gap-3"><div><p className="text-xs font-bold text-sky-700">الاستشارة الجديدة</p><h3 className="mt-1 text-xl font-black text-brand-deep">تسجيل SOAP والاستشارة</h3></div><button type="button" onClick={() => setConsultation((current) => ({ ...current, soapSubjective: current.reason ? `سبب الزيارة: ${current.reason}\nالأعراض: ${current.symptoms}` : current.soapSubjective, soapObjective: current.measurements === '{}' ? current.soapObjective : `القياسات: ${current.measurements}\nالفحص: ${current.clinicalExam}`, soapAssessment: current.diagnosis, soapPlan: current.treatment }))} className="focus-ring rounded-full border border-sky-200 px-3 py-2 text-xs font-bold">ملء قالب SOAP</button></div><form onSubmit={saveConsultation} className="mt-4 grid gap-3 sm:grid-cols-2"><Field label="سبب الزيارة" required value={consultation.reason} onChange={(event) => setConsultation({ ...consultation, reason: event.target.value })} /><Field label="الأعراض" value={consultation.symptoms} onChange={(event) => setConsultation({ ...consultation, symptoms: event.target.value })} /><label className="block sm:col-span-2"><span className="mb-2 block text-sm font-extrabold text-slate-700">قياسات منظمة JSON</span><textarea value={consultation.measurements} onChange={(event) => setConsultation({ ...consultation, measurements: event.target.value })} rows={2} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3 font-mono text-sm" /></label><label className="block sm:col-span-2"><span className="mb-2 block text-sm font-extrabold text-slate-700">الفحص السريري</span><textarea value={consultation.clinicalExam} onChange={(event) => setConsultation({ ...consultation, clinicalExam: event.target.value })} rows={3} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3" /></label><Field label="التشخيص" value={consultation.diagnosis} onChange={(event) => setConsultation({ ...consultation, diagnosis: event.target.value })} /><Field label="موعد المتابعة" type="date" value={consultation.followUp} onChange={(event) => setConsultation({ ...consultation, followUp: event.target.value })} /><label className="block sm:col-span-2"><span className="mb-2 block text-sm font-extrabold text-slate-700">خطة العلاج والملاحظات</span><textarea value={consultation.treatment} onChange={(event) => setConsultation({ ...consultation, treatment: event.target.value })} rows={3} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3" /></label>{[['soapSubjective','S — الشكوى والسمعية'],['soapObjective','O — القياسات والفحص'],['soapAssessment','A — التقييم والتشخيص'],['soapPlan','P — الخطة']].map(([key,label]) => <label key={key} className="block"><span className="mb-2 block text-sm font-extrabold text-slate-700">{label}</span><textarea value={consultation[key as keyof typeof consultation]} onChange={(event) => setConsultation({ ...consultation, [key]: event.target.value })} rows={3} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3" /></label>)}<label className="block sm:col-span-2"><span className="mb-2 block text-sm font-extrabold text-slate-700">ملاحظة خاصة للطبيب فقط</span><textarea value={consultation.privateNote} onChange={(event) => setConsultation({ ...consultation, privateNote: event.target.value })} maxLength={5000} rows={2} className="focus-ring w-full rounded-[14px] border border-amber-200 bg-amber-50/40 px-4 py-3" /></label><Field label="الطول سم" type="number" value={consultation.height} onChange={(event) => setConsultation({ ...consultation, height: event.target.value })} /><Field label="الوزن كغ" type="number" value={consultation.weight} onChange={(event) => setConsultation({ ...consultation, weight: event.target.value })} /><Field label="الضغط الانقباضي" type="number" value={consultation.systolic} onChange={(event) => setConsultation({ ...consultation, systolic: event.target.value })} /><Field label="الضغط الانبساطي" type="number" value={consultation.diastolic} onChange={(event) => setConsultation({ ...consultation, diastolic: event.target.value })} /><label className="block sm:col-span-2"><span className="mb-2 block text-sm font-extrabold text-slate-700">عمليات سابقة (سطر لكل عملية)</span><textarea value={consultation.surgeries} onChange={(event) => setConsultation({ ...consultation, surgeries: event.target.value })} rows={2} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3" /></label><label className="block sm:col-span-2"><span className="mb-2 block text-sm font-extrabold text-slate-700">ملاحظات الاستشارة العامة</span><textarea value={consultation.notes} onChange={(event) => setConsultation({ ...consultation, notes: event.target.value })} rows={3} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3" /></label><button disabled={consultationBusy} className="focus-ring rounded-xl bg-brand-dark px-5 py-3 font-black text-white sm:col-span-2 disabled:opacity-50">{consultationBusy ? 'جارٍ الحفظ…' : 'حفظ الاستشارة في تسلسل المريض'}</button></form></section>
                    <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm">
                      <h3 className="font-black text-brand-deep">حجز موعد المتابعة</h3>
                      <p className="mt-2 text-sm leading-6 text-slate-600">أدخل التاريخ في حقل «موعد المتابعة» أعلاه، ثم اختر فتحة متاحة من جدولك. لا يُرسل النظام تذكيراً آلياً للمريض.</p>
                      <button type="button" disabled={!consultation.followUp || followUpSlotsLoading} onClick={() => void loadFollowUpSlots()} className="focus-ring mt-4 rounded-xl border border-sky-200 px-4 py-2 text-sm font-bold text-brand-deep disabled:opacity-50">
                        {followUpSlotsLoading ? 'جارٍ تحميل الفترات…' : 'عرض الفترات المتاحة'}
                      </button>
                      {followUpSlots.length > 0 && (
                        <div className="mt-4 grid gap-3 sm:grid-cols-2">
                          <label className="block">
                            <span className="mb-2 block text-sm font-extrabold text-slate-700">الفترة المتاحة</span>
                            <select required={scheduleFollowUp} value={followUpSlotId} onChange={(event) => setFollowUpSlotId(event.target.value)} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3">
                              <option value="">اختر وقتاً</option>
                              {followUpSlots.map((slot) => <option key={slot.id} value={slot.id}>{formatTimestamp(slot.starts_at)} · {formatNumber(slot.duration_minutes)} دقيقة</option>)}
                            </select>
                          </label>
                        </div>
                      )}
                      {consultation.followUp && followUpSlotsLoadedFor === consultation.followUp && !followUpSlotsLoading && followUpSlots.length === 0 && <p className="mt-3 text-xs text-slate-500">لا توجد فترة متاحة في هذا التاريخ؛ أضف فتحة من صفحة المواعيد ثم أعد المحاولة.</p>}
                      <label className="mt-4 flex items-start gap-3 rounded-xl bg-sky-50/70 p-3 text-sm font-bold text-brand-deep">
                        <input type="checkbox" checked={scheduleFollowUp} onChange={(event) => setScheduleFollowUp(event.target.checked)} className="mt-1 accent-sky-700" />
                        <span>احجز موعد المتابعة عند حفظ الاستشارة؛ يُؤكَّد الحجز في التقويم بعد التحقق من توفر الفترة.</span>
                      </label>
                    </section>
                    <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm"><h3 className="font-black text-brand-deep">الأدوية والنتائج والتصوير</h3><div className="mt-4 grid gap-4 md:grid-cols-2">{dossier.medications.length ? dossier.medications.map((med) => <article key={med.id} className="rounded-2xl border border-slate-100 p-4"><p className="font-black text-brand-deep">{med.name}</p><p className="mt-1 text-sm text-slate-600">{med.dosage} · {formatNumber(med.frequency_per_day)} مرة/يوم</p><p className="mt-1 text-xs text-slate-500">{med.source === 'doctor' ? `طبيب: ${med.prescriber_name ?? 'غير محدد'}` : 'دواء سجله المريض'}</p></article>) : <p className="text-sm text-slate-500">لا توجد أدوية مسجلة.</p>}{dossier.lab_results.length ? dossier.lab_results.map((lab) => <article key={lab.id} className="rounded-2xl border border-slate-100 p-4"><p className="font-black text-brand-deep">{lab.test_type}</p><p className="mt-1 text-xs text-slate-500">{formatDate(lab.tested_at)}</p>{lab.has_file && consent && <button type="button" disabled={downloading === lab.id} onClick={() => void downloadDossierPdf(lab.id)} className="focus-ring mt-3 rounded-lg border border-sky-200 px-3 py-2 text-xs font-bold">{downloading === lab.id ? 'جارٍ التنزيل…' : 'تنزيل PDF'}</button>}</article>) : <p className="text-sm text-slate-500">لا توجد نتائج مختبر مرئية.</p>}</div>{dossier.documents.length > 0 && <div className="mt-5"><p className="text-sm font-black text-brand-deep">مستندات المريض</p><ul className="mt-2 space-y-2">{dossier.documents.map((doc) => <li key={doc.id} className="rounded-xl bg-sky-50/60 px-3 py-2 text-sm">{doc.file_name} · {formatTimestamp(doc.created_at)}</li>)}</ul></div>}</section>
                    <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm"><h3 className="font-black text-brand-deep">التسلسل الزمني</h3>{dossier.timeline.length ? <div className="mt-4 divide-y divide-sky-100">{dossier.timeline.map((item) => <article key={`${item.kind}-${item.id}`} className="py-3"><p className="text-xs font-bold text-sky-700">{item.kind === 'consultation' ? 'استشارة' : item.kind === 'prescription' ? 'وصفة' : 'نتيجة مختبر'}</p><p className="mt-1 text-sm font-black text-brand-deep">{item.diagnosis || item.name || item.test_type || item.reason || 'حدث طبي'}</p><time className="mt-1 block text-xs text-slate-500">{formatTimestamp(item.created_at)}</time></article>)}</div> : <p className="mt-4 text-sm text-slate-500">لا توجد أحداث زمنية مسجلة.</p>}</section>
                  </div>
                </div>
              )}
            </>
          )}

          {tab === 'prescription' && (
            <div className="grid gap-6 xl:grid-cols-[1.25fr_.75fr]">
              <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7">
                <p className="text-xs font-bold text-sky-700">وصفة إلكترونية متعددة الأدوية</p>
                <h2 className="mt-1 text-xl font-black text-brand-deep">إنشاء وصفة</h2>
                <div className="mt-5 grid gap-3 sm:grid-cols-2">
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                    <p className="text-xs font-bold text-slate-500">الطبيب</p>
                    <p className="mt-1 font-black text-brand-deep">{auth.profile?.full_name ?? '—'}</p>
                    <p className="mt-2 text-xs text-slate-500">الاسم مأخوذ من ملف التسجيل المهني.</p>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                    <p className="text-xs font-bold text-slate-500">المريض</p>
                    {prescriptionRecipient ? (
                      <>
                        <p className="mt-1 font-black text-brand-deep">{prescriptionRecipient.patient_name}</p>
                        <p className="mt-2 text-sm font-bold text-slate-600" dir="ltr">{prescriptionRecipient.patient_code}</p>
                      </>
                    ) : <p className="mt-1 text-sm text-slate-500">أدخل رمز المريض وموافقته لعرض بياناته.</p>}
                  </div>
                </div>
                <form onSubmit={submitPrescription} className="mt-5 space-y-4">
                  <Field
                    label="رمز المريض"
                    required
                    dir="ltr"
                    maxLength={18}
                    value={prescriptionPatientCode}
                    onChange={(event) => {
                      setPrescriptionPatientCode(event.target.value);
                      setPrescriptionRecipient(null);
                      setPrintedPrescription(null);
                    }}
                    placeholder="DZ-XXXXXXXXXXXX"
                  />
                  <Field
                    label="رمز موافقة المريض لإصدار الوصفة"
                    required
                    dir="ltr"
                    maxLength={70}
                    value={prescriptionCode}
                    onChange={(event) => {
                      setPrescriptionCode(event.target.value);
                      setPrescriptionRecipient(null);
                      setPrintedPrescription(null);
                    }}
                    placeholder="رمز يصدره المريض للطبيب المحدد"
                  />
                  <p className="text-xs leading-5 text-slate-500">
                    هذا رمز موافقة المريض، وليس رمزاً مؤقتاً للطبيب. يطابق هوية المريض ويُستخدم مرة واحدة عند حفظ الوصفة.
                  </p>
                  <button
                    type="button"
                    onClick={() => void verifyPrescriptionRecipient()}
                    disabled={prescriptionRecipientLoading || prescriptionBusy}
                    className="focus-ring w-full rounded-xl border border-sky-200 px-4 py-3 text-sm font-black text-brand-dark disabled:opacity-50"
                  >
                    {prescriptionRecipientLoading ? 'جارٍ التحقق…' : 'تحقق من المريض وموافقته'}
                  </button>
                  <datalist id="doctor-medicine-hints">{medicineHints.map((hint) => <option key={hint.id} value={hint.name} label={[hint.strength, hint.form].filter(Boolean).join(' · ')} />)}</datalist>
                  {medications.map((med, index) => <fieldset key={index} className="rounded-2xl border border-sky-100 p-4"><legend className="px-2 text-xs font-black text-sky-700">دواء {formatNumber(index + 1)}</legend><div className="grid gap-3 sm:grid-cols-2"><Field label="اسم الدواء" required maxLength={120} list="doctor-medicine-hints" autoComplete="off" value={med.name} onChange={(event) => { setMedicineQuery(event.target.value); setMedications((current) => current.map((item, i) => i === index ? { ...item, name: event.target.value } : item)); }} /><Field label="الجرعة/التركيز" required maxLength={120} value={med.dosage} onChange={(event) => setMedications((current) => current.map((item, i) => i === index ? { ...item, dosage: event.target.value } : item))} /><label className="block"><span className="mb-2 block text-sm font-extrabold text-slate-700">مرات/يوم</span><select value={med.frequency} onChange={(event) => setMedications((current) => current.map((item, i) => i === index ? { ...item, frequency: Number(event.target.value) } : item))} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3">{Array.from({length:12},(_,i)=>i+1).map((frequency)=><option key={frequency} value={frequency}>{formatNumber(frequency)}</option>)}</select></label><Field label="المسار" maxLength={80} value={med.route} onChange={(event) => setMedications((current) => current.map((item, i) => i === index ? { ...item, route: event.target.value } : item))} /><Field label="تاريخ البدء" type="date" required value={med.start} onChange={(event) => setMedications((current) => current.map((item, i) => i === index ? { ...item, start: event.target.value } : item))} /><Field label="تاريخ الانتهاء" type="date" value={med.end} onChange={(event) => setMedications((current) => current.map((item, i) => i === index ? { ...item, end: event.target.value } : item))} /><label className="block sm:col-span-2"><span className="mb-2 block text-sm font-extrabold text-slate-700">تعليمات الدواء</span><textarea value={med.instructions} onChange={(event) => setMedications((current) => current.map((item, i) => i === index ? { ...item, instructions: event.target.value } : item))} maxLength={1000} rows={2} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3" /></label></div>{medications.length > 1 && <button type="button" onClick={() => setMedications((current) => current.filter((_, i) => i !== index))} className="mt-3 text-xs font-bold text-red-700">حذف هذا الدواء</button>}</fieldset>)}
                  <button type="button" onClick={() => setMedications((current) => [...current, { name: '', dosage: '', frequency: 1, route: 'فموي', instructions: '', start: todayLocal(), end: '' }])} className="focus-ring w-full rounded-xl border border-sky-200 px-4 py-3 text-sm font-black text-brand-dark">إضافة دواء آخر</button>
                  <label className="block">
                    <span className="mb-2 block text-sm font-extrabold text-slate-700">إرسال نسخة للصيدلية المنشورة (اختياري)</span>
                    <button type="button" onClick={locateDoctor} className="mb-2 rounded-full border border-sky-200 px-3 py-1.5 text-xs font-bold text-brand-dark">رتّب الصيدليات حسب الأقرب إليّ</button>
                    <select value={selectedPharmacy} onChange={(event) => setSelectedPharmacy(event.target.value)} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3">
                      <option value="">لا ترسل للصيدلية</option>
                      {nearbyPharmacies.map((pharmacy) => {
                        const distance = doctorLocation && pharmacy.latitude != null && pharmacy.longitude != null
                          ? distanceInKilometers(doctorLocation.latitude, doctorLocation.longitude, pharmacy.latitude, pharmacy.longitude)
                          : null;
                        return <option key={pharmacy.id} value={pharmacy.id}>{pharmacy.name} — {pharmacy.wilaya ?? 'ولاية غير محددة'}{distance !== null ? ` · ${distance < 1 ? `${Math.round(distance * 1000)} م` : `${distance.toFixed(1)} كم`}` : ''}</option>;
                      })}
                    </select>
                    {(() => {
                      const selected = nearbyPharmacies.find((pharmacy) => pharmacy.id === selectedPharmacy);
                      return selected && (selected.address || (selected.latitude != null && selected.longitude != null))
                        ? <div className="mt-2 rounded-xl bg-sky-50 px-3 py-2 text-xs leading-5 text-slate-700">
                          {selected.address && <p>{selected.address}</p>}
                          {selected.latitude != null && selected.longitude != null && <a href={`https://www.openstreetmap.org/?mlat=${selected.latitude}&mlon=${selected.longitude}#map=16/${selected.latitude}/${selected.longitude}`} target="_blank" rel="noreferrer" className="font-bold text-sky-800 underline">عرض موقع الصيدلية على الخريطة</a>}
                        </div>
                        : null;
                    })()}
                  </label>
                  <button disabled={prescriptionBusy || prescriptionRecipientLoading} className="focus-ring w-full rounded-xl bg-brand-dark px-5 py-3.5 font-black text-white disabled:opacity-50">
                    {prescriptionBusy ? 'جارٍ الحفظ والإرسال…' : 'حفظ الوصفة في ملف المريض'}
                  </button>
                </form>
              </section>
              <aside className="space-y-6">
                <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm">
                  <p className="text-xs font-bold text-sky-700">قوالب محفوظة</p>
                  <h3 className="mt-1 text-lg font-black text-brand-deep">قوالب الطبيب</h3>
                  <div className="mt-4 flex gap-2">
                    <input value={templateName} onChange={(event) => setTemplateName(event.target.value)} maxLength={120} placeholder="اسم القالب" className="focus-ring min-h-12 min-w-0 flex-1 rounded-xl border border-slate-200 px-3" />
                    <button type="button" onClick={() => void saveTemplate()} className="focus-ring rounded-xl border border-brand-dark px-3 text-xs font-black">حفظ</button>
                  </div>
                  {templates.length ? (
                    <div className="mt-4 space-y-2">
                      {templates.map((template) => <button key={template.id} type="button" onClick={() => applyTemplate(template)} className="focus-ring w-full rounded-xl bg-sky-50 px-3 py-3 text-right text-sm font-bold text-brand-deep hover:bg-sky-100">{template.name}</button>)}
                    </div>
                  ) : <p className="mt-4 text-sm text-slate-500">لا توجد قوالب محفوظة بعد.</p>}
                </section>
                {printedPrescription && (
                  <section className="print-prescription rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm">
                    <header className="prescription-print-header flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
                      <div className="min-w-0">
                        {letterhead?.clinicName && <p className="text-lg font-black text-brand-deep">{letterhead.clinicName}</p>}
                        <p className="text-sm font-bold text-slate-700">{printedPrescription.doctorName}{letterhead?.specialty ? ` · ${letterhead.specialty}` : ''}</p>
                        {letterhead?.address && <p className="mt-1 text-xs text-slate-600">{letterhead.address}</p>}
                        {letterhead?.phone && <p className="mt-1 text-xs text-slate-600" dir="ltr">{letterhead.phone}</p>}
                        <h3 className="mt-3 text-2xl font-black text-brand-deep">وصفة طبية</h3>
                        <p className="mt-1 text-[11px] text-slate-500">Doctor DZ · ملف طبي موثّق</p>
                      </div>
                      {letterhead?.logoUrl
                        ? <img src={letterhead.logoUrl} alt="شعار العيادة" className="h-20 w-20 shrink-0 object-contain" />
                        : <span className="h-14 w-14 shrink-0 rounded-xl dz-logo-mark"><img src="/logo-mark.png" alt="" /></span>}
                    </header>
                    <dl className="mt-5 grid gap-3 sm:grid-cols-2">
                      <div><dt className="text-xs text-slate-500">الطبيب المعالج</dt><dd className="mt-1 font-black text-brand-deep">{printedPrescription.doctorName}</dd></div>
                      <div><dt className="text-xs text-slate-500">الرقم المهني</dt><dd className="mt-1 font-bold text-slate-700" dir="ltr">{printedPrescription.doctorCode ?? '—'}</dd></div>
                      <div><dt className="text-xs text-slate-500">اسم المريض</dt><dd className="mt-1 font-black text-brand-deep">{printedPrescription.patientName}</dd></div>
                      <div><dt className="text-xs text-slate-500">رمز المريض</dt><dd className="mt-1 font-bold text-slate-700" dir="ltr">{printedPrescription.patientCode}</dd></div>
                      <div className="sm:col-span-2"><dt className="text-xs text-slate-500">التاريخ</dt><dd className="mt-1 text-sm font-bold text-slate-700">{formatTimestamp(printedPrescription.issuedAt)}</dd></div>
                    </dl>
                    <div className="mt-6 border-t border-slate-200 pt-4">
                      <h4 className="text-sm font-black text-brand-deep">الأدوية الموصوفة</h4>
                      <div className="mt-3 space-y-3">
                        {printedPrescription.medications.map((med, index) => (
                          <article key={printedPrescription.medicationIds[index] ?? `${med.name}-${index}`} className="prescription-medication rounded-xl border border-slate-200 bg-slate-50 p-4">
                            <p className="font-black text-brand-deep">{formatNumber(index + 1)}. {med.name}</p>
                            <p className="mt-2 text-sm font-bold text-slate-700">{med.dosage} · {formatNumber(med.frequency)} مرة/يوم · {med.route}</p>
                            {med.instructions && <p className="mt-2 text-sm leading-6 text-slate-600">{med.instructions}</p>}
                            <p className="mt-2 text-xs text-slate-500">{formatDate(med.start)}{med.end ? ` — ${formatDate(med.end)}` : ''}</p>
                          </article>
                        ))}
                      </div>
                    </div>
                    <div className="prescription-signature flex justify-end">
                      <div className="w-56 border-t border-slate-500 pt-2 text-center text-sm font-bold text-slate-700">إمضاء الطبيب</div>
                    </div>
                    <p className="mt-4 text-xs text-slate-500">أُرسلت هذه الوصفة إلى ملف المريض بعد التحقق من موافقته.</p>
                    {letterhead && (!letterhead.clinicName || !letterhead.address || !letterhead.logoUrl) && (
                      <p className="no-print mt-4 rounded-xl bg-amber-50 px-3 py-2 text-xs leading-6 text-amber-900">
                        ترويسة الوصفة ناقصة: أضف اسم العيادة والعنوان من تبويب «العيادة»، والشعار والهاتف من{' '}
                        <Link href="/profile" className="font-bold underline">ملفي التعريفي</Link>.
                      </p>
                    )}
                    <button type="button" onClick={printPrescription} className="no-print focus-ring mt-5 w-full rounded-xl bg-brand-dark px-4 py-3 font-black text-white">طباعة الوصفة / حفظ PDF</button>
                  </section>
                )}
              </aside>
            </div>
          )}

          {tab === 'labs' && (
            <div className="grid gap-6 xl:grid-cols-[.72fr_1.28fr]">
              <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm"><p className="text-xs font-bold text-sky-700">اختيار المريض والمختبر</p><h2 className="mt-1 text-xl font-black text-brand-deep">طلب تحاليل أو تصوير</h2><form onSubmit={resolvePatientConsent} className="mt-4 space-y-3"><Field label="رمز إذن الملف" required dir="ltr" value={labCode} onChange={(event) => setLabCode(event.target.value)} /><button className="focus-ring w-full rounded-xl border border-brand-dark px-4 py-3 font-black text-brand-deep">ربط المريض بطلب التحاليل</button></form>{consent && <p className="mt-3 rounded-xl bg-sky-50 px-3 py-2 text-xs text-slate-600">المريض: {consent.patient_name} · {consent.patient_code}</p>}<form onSubmit={createLabRequest} className="mt-5 space-y-4"><label className="block"><span className="mb-2 block text-sm font-extrabold text-slate-700">المختبر المنشور</span><select value={selectedLab} onChange={(event) => setSelectedLab(event.target.value)} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3"><option value="">اختيار مختبر لاحقاً</option>{labs.map((lab)=><option key={lab.id} value={lab.id}>{lab.name} — {lab.wilaya ?? 'ولاية غير محددة'}</option>)}</select></label><div><span className="mb-2 block text-sm font-extrabold text-slate-700">الفحوص الشائعة</span><div className="grid grid-cols-2 gap-2">{['تعداد دم كامل','سكر صائم','كوليسترول','وظائف كبد','وظائف كلى','تحليل بول','هرمون TSH','فيتامين D','فحص خاص'].map((test)=><label key={test} className="flex items-start gap-2 rounded-xl border border-slate-100 px-3 py-2 text-xs"><input type="checkbox" checked={labTests.includes(test)} onChange={(event)=>setLabTests((current)=>event.target.checked?[...current,test]:current.filter((item)=>item!==test))} className="mt-0.5 accent-sky-700" /><span>{test}</span></label>)}</div></div><Field label="الموعد المطلوب للفحص" type="date" value={labDueDate} onChange={(event)=>setLabDueDate(event.target.value)} /><button disabled={labLoading} className="focus-ring w-full rounded-xl bg-brand-dark px-4 py-3 font-black text-white disabled:opacity-50">{labLoading?'جارٍ الحفظ…':'إنشاء الطلب الإلكتروني'}</button></form></section>
              <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm"><div className="flex items-end justify-between gap-3"><div><p className="text-xs font-bold text-sky-700">حالة الطلبات والنتائج</p><h2 className="mt-1 text-xl font-black text-brand-deep">طلبات التحاليل</h2></div><button type="button" onClick={() => void loadLabRequests()} disabled={!consent} className="focus-ring rounded-full border border-sky-200 px-4 py-2 text-xs font-bold disabled:opacity-50">تحديث</button></div>{labRequests.length ? <div className="mt-4 divide-y divide-sky-100">{labRequests.map((request)=><article key={request.id} className="py-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-black text-brand-deep">{request.lab_name ?? 'مختبر يُحدد لاحقاً'}</p><p className="mt-1 text-sm text-slate-600">{request.tests.join(' · ')}</p><p className="mt-1 text-xs text-slate-500">{formatTimestamp(request.created_at)}{request.due_date?` · مطلوب قبل ${formatDate(request.due_date)}`:''}</p></div><span className="rounded-full bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-800">{statusNames[request.status] ?? request.status}</span></div>{request.status==='received'&&<button type="button" onClick={()=>void reviewLabRequest(request.id)} className="focus-ring mt-3 rounded-lg border border-sky-200 px-3 py-2 text-xs font-bold">تسجيل أنه تمت المراجعة</button>}</article>)}</div>:<p className="mt-5 rounded-xl border border-dashed border-sky-200 p-6 text-center text-sm text-slate-500">افتح ملف المريض ثم أنشئ أول طلب أو حدّث القائمة.</p>}
                {dossier?.lab_results.length ? <div className="mt-6 border-t border-sky-100 pt-5"><h3 className="font-black text-brand-deep">اتجاهات النتائج</h3><div className="mt-3 space-y-3">{dossier.lab_results.map((lab)=><article key={lab.id} className="rounded-xl bg-sky-50/60 p-4"><div className="flex items-end justify-between gap-3"><div><p className="font-black text-brand-deep">{lab.test_type}</p><time className="text-xs text-slate-500">{formatDate(lab.tested_at)}</time></div>{lab.has_file&&consent&&<button type="button" onClick={()=>void downloadDossierPdf(lab.id)} className="rounded-lg border border-sky-200 px-3 py-2 text-xs font-bold">PDF</button>}</div>{Object.entries(lab.structured_values).slice(0,8).map(([name,value])=><p key={name} className="mt-2 text-xs text-slate-600">{name}: <b>{typeof value==='object'?JSON.stringify(value):String(value)}</b></p>)}</article>)}</div></div>:null}
              </section>
            </div>
          )}

          {tab === 'radiology' && (
            <div className="space-y-6">
              <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7">
                <p className="text-xs font-bold text-sky-700">طلب مرتبط بإذن المريض</p>
                <h2 className="mt-1 text-xl font-black text-brand-deep">طلب تصوير طبي</h2>
                <p className="mt-2 text-sm leading-6 text-slate-600">يُرسل الطلب إلى مركز موثّق محدد. يصلك التقرير مع مرفقات PDF والصور؛ رفع ملفات DICOM غير متاح.</p>
                {consent ? <p className="mt-3 rounded-xl bg-sky-50 px-3 py-2 text-xs text-slate-600">المريض: {consent.patient_name} · {consent.patient_code}</p> : (
                  <Notice kind="info">افتح ملف المريض بإذن نشط من تبويب «ملف المريض» أولاً.</Notice>
                )}
                <form onSubmit={createRadiologyOrder} className="mt-4 grid gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-2 block text-sm font-extrabold text-slate-700">مركز الأشعة الموثّق</span>
                    <select required value={radiologyCenterId} onChange={(event) => setRadiologyCenterId(event.target.value)} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3">
                      <option value="">اختر مركزاً</option>
                      {radiologyCenters.map((center) => <option key={center.id} value={center.id}>{center.name} — {center.wilaya ?? 'ولاية غير محددة'}</option>)}
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-2 block text-sm font-extrabold text-slate-700">نوع التصوير</span>
                    <select value={radiologyModality} onChange={(event) => setRadiologyModality(event.target.value)} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3">
                      <option value="radiography">أشعة سينية</option><option value="ultrasound">إيكوغرافي</option><option value="ct">سكانير</option><option value="mri">رنين مغناطيسي</option><option value="mammography">تصوير الثدي</option><option value="other">أخرى</option>
                    </select>
                  </label>
                  <Field label="منطقة الجسم" required minLength={2} maxLength={160} value={radiologyBodyRegion} onChange={(event) => setRadiologyBodyRegion(event.target.value)} />
                  <label className="block">
                    <span className="mb-2 block text-sm font-extrabold text-slate-700">الأولوية</span>
                    <select value={radiologyPriority} onChange={(event) => setRadiologyPriority(event.target.value as 'normal' | 'urgent')} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3">
                      <option value="normal">عادية</option><option value="urgent">عاجلة حسب تقييم الطبيب</option>
                    </select>
                  </label>
                  <label className="block sm:col-span-2">
                    <span className="mb-2 block text-sm font-extrabold text-slate-700">سبب الفحص والمعلومات اللازمة للتنفيذ</span>
                    <textarea required minLength={2} maxLength={1500} rows={3} value={radiologyIndication} onChange={(event) => setRadiologyIndication(event.target.value)} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3" />
                  </label>
                  <button disabled={!consent || radiologyLoading || !radiologyCenterId} className="focus-ring rounded-xl bg-brand-dark px-5 py-3 font-black text-white disabled:opacity-50 sm:col-span-2">
                    {radiologyLoading ? 'جارٍ الإرسال…' : 'إرسال طلب الأشعة'}
                  </button>
                </form>
              </section>
              <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7">
                <div className="flex items-center justify-between gap-3">
                  <div><p className="text-xs font-bold text-sky-700">المتابعة</p><h2 className="mt-1 text-xl font-black text-brand-deep">طلباتي ونتائج الأشعة</h2></div>
                  <button type="button" onClick={() => void loadDoctorRadiology()} disabled={radiologyLoading} className="focus-ring rounded-full border border-sky-200 px-4 py-2 text-xs font-bold disabled:opacity-50">تحديث</button>
                </div>
                {radiologyOrders.length ? <div className="mt-4 divide-y divide-sky-100">{radiologyOrders.map((order) => <article key={order.id} className="py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div><h3 className="font-black text-brand-deep">{order.center_name} · {order.body_region}</h3><p className="mt-1 text-sm text-slate-600">{({ radiography: 'أشعة سينية', ultrasound: 'إيكوغرافي', ct: 'سكانير', mri: 'رنين مغناطيسي', mammography: 'تصوير الثدي', other: 'أخرى' } as Record<string, string>)[order.modality] ?? order.modality}</p><p className="mt-1 text-xs text-slate-500">{formatTimestamp(order.created_at)} · {order.priority === 'urgent' ? 'عاجل' : 'عادي'}</p></div>
                    <span className="rounded-full bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-800">{({ requested: 'مطلوب', accepted: 'مقبول', scheduled: 'موعد محدد', in_progress: 'قيد الإنجاز', completed: 'مكتمل', rejected: 'مرفوض', canceled: 'ملغى', reviewed: 'تمت المراجعة' } as Record<string, string>)[order.status] ?? order.status}</span>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-700">{order.indication}</p>
                  {order.scheduled_at && <p className="mt-2 text-xs text-slate-500">موعد الفحص: {formatTimestamp(order.scheduled_at)}</p>}
                  {order.report && <div className="mt-3 rounded-xl bg-emerald-50 p-4 text-sm leading-7 text-emerald-950"><strong>التقرير</strong><p className="mt-1 whitespace-pre-wrap">{order.report}</p></div>}
                  <RadiologyAttachments orderId={order.id} files={radiologyAttachments} />
                  <div className="mt-3 flex flex-wrap gap-2">
                    {order.status === 'completed' && <button type="button" onClick={() => void (async () => {
                      const { error: rpcError } = await requireSupabaseClient().rpc('review_doctor_radiology_order', { p_order_id: order.id });
                      if (rpcError) setError(rpcError.message);
                      else { setNotice('تم تسجيل مراجعة نتيجة الأشعة.'); await loadDoctorRadiology(); }
                    })()} className="focus-ring rounded-lg border border-emerald-200 px-3 py-2 text-xs font-bold text-emerald-800">تسجيل مراجعة النتيجة</button>}
                    {['requested', 'accepted'].includes(order.status) && <button type="button" onClick={() => void (async () => {
                      const { error: rpcError } = await requireSupabaseClient().rpc('cancel_doctor_radiology_order', { p_order_id: order.id });
                      if (rpcError) setError(rpcError.message);
                      else { setNotice('تم إلغاء طلب الأشعة.'); await loadDoctorRadiology(); }
                    })()} className="focus-ring rounded-lg border border-rose-200 px-3 py-2 text-xs font-bold text-rose-800">إلغاء الطلب</button>}
                  </div>
                </article>)}</div> : <p className="mt-4 rounded-xl border border-dashed border-sky-200 p-6 text-center text-sm text-slate-500">لا توجد طلبات أشعة بعد.</p>}
              </section>
            </div>
          )}

          {tab === 'notifications' && (
            <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div><p className="text-xs font-bold text-sky-700">تحديثات فورية داخل البوابة</p><h2 className="mt-1 text-xl font-black text-brand-deep">الإشعارات</h2></div>
                <button type="button" onClick={() => void loadDoctorNotifications()} className="focus-ring rounded-full border border-sky-200 px-4 py-2 text-xs font-bold">تحديث القائمة</button>
              </div>
              {(notificationsError || realtimeError) && <div className="mt-4"><Notice>{notificationsError || realtimeError}</Notice></div>}
              {doctorNotifications.length ? <div className="mt-4 divide-y divide-sky-100">
                {doctorNotifications.map((item) => <article key={item.id} className={`flex flex-wrap items-start justify-between gap-3 py-4 ${item.read_at ? '' : 'rounded-xl bg-sky-50/60 px-3'}`}>
                  <div className="min-w-0">
                    <p className="font-black text-brand-deep">{item.title}{!item.read_at && <span className="mr-2 inline-block h-2 w-2 rounded-full bg-emerald-600" aria-label="غير مقروء" />}</p>
                    <p className="mt-1 text-sm text-slate-600">{item.message}</p>
                    <time className="mt-1 block text-xs text-slate-500">{formatTimestamp(item.created_at)}</time>
                    <Link href={item.resource_path} className="focus-ring mt-2 inline-block text-xs font-bold text-brand-dark underline">فتح مساحة الطبيب</Link>
                  </div>
                  {!item.read_at && <button type="button" onClick={() => void markDoctorNotificationRead(item.id)} className="focus-ring rounded-lg border border-sky-200 px-3 py-2 text-xs font-bold">تحديد كمقروء</button>}
                </article>)}
              </div> : <p className="mt-5 rounded-xl border border-dashed border-sky-200 p-6 text-center text-sm text-slate-500">لا توجد إشعارات حالياً.</p>}
            </section>
          )}

          {tab === 'referrals' && (
            <div className="space-y-6">
              <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div><p className="text-xs font-bold text-sky-700">إحالة بين أطباء موثّقين</p><h2 className="mt-1 text-xl font-black text-brand-deep">إنشاء إحالة</h2></div>
                  <button type="button" onClick={() => void loadDoctorReferrals()} disabled={referralsLoading} className="focus-ring rounded-full border border-sky-200 px-4 py-2 text-xs font-bold disabled:opacity-50">تحديث الإحالات</button>
                </div>
                <p className="mt-3 rounded-xl bg-sky-50/70 px-4 py-3 text-sm leading-6 text-slate-600">تتطلب الإحالة إذنين منفصلين: إذن ملف المريض للطبيب المُحيل، ورمز إحالة لمرة واحدة أصدره المريض للطبيب المستقبِل. لا تمنح الإحالة المستقبِل فتح الملف الطبي الكامل.</p>
                {consent && <p className="mt-3 text-xs text-slate-500">المريض المحدد بإذن الملف الحالي: {consent.patient_name} · {consent.patient_code}</p>}
                <form onSubmit={createDoctorReferral} className="mt-5 grid gap-3 sm:grid-cols-2">
                  <Field label="رمز إحالة المريض للطبيب المستقبِل" required dir="ltr" maxLength={70} value={referralCode} onChange={(event) => setReferralCode(event.target.value)} />
                  <Field label="التخصص المطلوب" required minLength={2} maxLength={120} value={referralSpecialty} onChange={(event) => setReferralSpecialty(event.target.value)} />
                  <Field label="سبب الإحالة" required minLength={2} maxLength={1000} value={referralReason} onChange={(event) => setReferralReason(event.target.value)} />
                  <label className="block">
                    <span className="mb-2 block text-sm font-extrabold text-slate-700">الأولوية حسب تقييمك</span>
                    <select value={referralUrgency} onChange={(event) => setReferralUrgency(event.target.value as 'routine' | 'urgent' | 'emergency')} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3">
                      <option value="routine">عادية</option><option value="urgent">عاجلة</option><option value="emergency">استعجالية</option>
                    </select>
                  </label>
                  <label className="block sm:col-span-2">
                    <span className="mb-2 block text-sm font-extrabold text-slate-700">ملخص الحالة المصرح بمشاركته</span>
                    <textarea value={referralSummary} onChange={(event) => setReferralSummary(event.target.value)} maxLength={3000} rows={4} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3" />
                  </label>
                  <button disabled={!consent || referralsLoading} className="focus-ring rounded-xl bg-brand-dark px-5 py-3 font-black text-white disabled:opacity-50 sm:col-span-2">
                    {referralsLoading ? 'جارٍ الإرسال…' : consent ? 'إرسال الإحالة' : 'افتح ملف المريض بإذن أولاً'}
                  </button>
                </form>
              </section>

              <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7">
                <h2 className="text-xl font-black text-brand-deep">الإحالات الواردة</h2>
                {referralsLoading ? <p className="mt-4 text-sm text-slate-500">جارٍ تحميل الإحالات…</p> : incomingReferrals.length ? <div className="mt-4 divide-y divide-sky-100">
                  {incomingReferrals.map((referral) => <article key={referral.id} className="py-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div><h3 className="font-black text-brand-deep">{referral.patient_name}</h3><p dir="ltr" className="mt-1 font-mono text-xs text-slate-500">{referral.patient_code}</p><p className="mt-2 text-sm text-slate-600">من: {referral.other_doctor_name} · الاختصاص: {referral.requested_specialty}</p></div>
                      <span className={`rounded-full px-3 py-1.5 text-xs font-bold ${referral.status === 'accepted' ? 'bg-emerald-50 text-emerald-800' : referral.status === 'rejected' || referral.status === 'revoked' ? 'bg-rose-50 text-rose-800' : 'bg-amber-50 text-amber-900'}`}>{referralStatusNames[referral.status]}</span>
                    </div>
                    <p className="mt-2 text-sm text-slate-700">السبب: {referral.reason}</p>
                    <p className="mt-1 text-xs text-slate-500">الأولوية: {referralUrgencyNames[referral.urgency]} · {formatTimestamp(referral.created_at)}</p>
                    {referral.case_summary && <p className="mt-3 whitespace-pre-wrap rounded-xl bg-sky-50/60 p-3 text-sm leading-6 text-slate-700">{referral.case_summary}</p>}
                    {referral.response_note && <p className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">ردك: {referral.response_note}</p>}
                    {referral.status === 'pending' && <div className="mt-3 space-y-2">
                      <textarea aria-label="ملاحظة للطبيب المُحيل" value={referralResponseNotes[referral.id] ?? ''} onChange={(event) => setReferralResponseNotes((current) => ({ ...current, [referral.id]: event.target.value }))} maxLength={1000} rows={2} placeholder="ملاحظة اختيارية للطبيب المُحيل" className="focus-ring w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={() => void respondToReferral(referral.id, 'accepted')} className="focus-ring rounded-lg bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">قبول الإحالة</button>
                        <button type="button" onClick={() => void respondToReferral(referral.id, 'rejected')} className="focus-ring rounded-lg bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">رفض الإحالة</button>
                      </div>
                    </div>}
                  </article>)}
                </div> : <p className="mt-4 rounded-xl border border-dashed border-sky-200 p-6 text-center text-sm text-slate-500">لا توجد إحالات واردة نشطة بموافقة المريض.</p>}
              </section>

              <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7">
                <h2 className="text-xl font-black text-brand-deep">الإحالات الصادرة</h2>
                {outgoingReferrals.length ? <div className="mt-4 divide-y divide-sky-100">
                  {outgoingReferrals.map((referral) => <article key={referral.id} className="py-4">
                    <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-black text-brand-deep">{referral.patient_name} · {referral.requested_specialty}</h3><p className="mt-1 text-sm text-slate-600">إلى: {referral.other_doctor_name} · {formatTimestamp(referral.created_at)}</p></div><span className={`rounded-full px-3 py-1.5 text-xs font-bold ${referral.status === 'accepted' ? 'bg-emerald-50 text-emerald-800' : referral.status === 'rejected' || referral.status === 'revoked' ? 'bg-rose-50 text-rose-800' : 'bg-amber-50 text-amber-900'}`}>{referralStatusNames[referral.status]}</span></div>
                    <p className="mt-2 text-sm text-slate-700">{referral.reason}</p>
                    {referral.case_summary && <p className="mt-2 whitespace-pre-wrap rounded-xl bg-sky-50/60 p-3 text-sm leading-6 text-slate-700">{referral.case_summary}</p>}
                    {referral.response_note && <p className="mt-3 rounded-xl bg-slate-50 p-3 text-sm text-slate-700">رد الطبيب المستقبِل: {referral.response_note}</p>}
                  </article>)}
                </div> : <p className="mt-4 rounded-xl border border-dashed border-sky-200 p-6 text-center text-sm text-slate-500">لا توجد إحالات صادرة.</p>}
              </section>
            </div>
          )}

          {tab === 'messages' && (
            <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div><p className="text-xs font-bold text-sky-700">تواصل كتابي خاص</p><h2 className="mt-1 text-xl font-black text-brand-deep">رسائل المرضى</h2></div>
                <button type="button" onClick={() => void loadDoctorConversations()} disabled={doctorConversationsLoading} className="focus-ring rounded-full border border-sky-200 px-4 py-2 text-xs font-bold disabled:opacity-50">تحديث</button>
              </div>
              <p className="mt-3 rounded-xl bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900">التواصل داخل المنصة بالرسائل النصية فقط؛ لا تتوفر مكالمات صوتية أو مرئية. الرسائل ليست للطوارئ ولا تضمن رداً فورياً، ولا تتضمن مرفقات أو إشعارات فورية، ولا تمنح بحد ذاتها إذناً لفتح الملف الطبي.</p>
              {doctorConversationsError && <p role="alert" className="mt-3 text-sm text-red-700">{doctorConversationsError}</p>}
              {doctorThreadError && <p role="alert" className="mt-3 text-sm text-red-700">{doctorThreadError}</p>}
              <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(220px,.7fr)_minmax(0,1.3fr)]">
                <div className="space-y-2" aria-label="قائمة محادثات المرضى">
                  {doctorConversations.map((conversation) => <button key={conversation.id} type="button" onClick={() => setSelectedDoctorConversationId(conversation.id)} aria-pressed={selectedDoctorConversationId === conversation.id} className={`focus-ring w-full rounded-xl border p-3 text-right ${selectedDoctorConversationId === conversation.id ? 'border-sky-300 bg-sky-50' : 'border-slate-100 bg-white'}`}>
                    <span className="flex items-center justify-between gap-2"><span className="font-black text-brand-deep">{conversation.patient_name}</span>{conversation.unread_count > 0 && <span className="rounded-full bg-sky-700 px-2 py-0.5 text-[11px] font-bold text-white">{conversation.unread_count}</span>}</span>
                    <span dir="ltr" className="mt-1 block font-mono text-[11px] text-slate-500">{conversation.patient_code}</span>
                    <span className="mt-1 block truncate text-xs text-slate-500">{conversation.last_message || 'لا توجد رسائل بعد'}</span>
                    <span className="mt-1 block text-[11px] text-slate-400">{conversation.status === 'active' ? 'مفتوحة' : 'مغلقة'} · {formatTimestamp(conversation.updated_at)}</span>
                  </button>)}
                  {!doctorConversationsLoading && doctorConversations.length === 0 && <p className="rounded-xl border border-dashed border-sky-200 p-4 text-center text-xs text-slate-500">لا توجد محادثات واردة. يبدأ المريض المحادثة باستخدام رمزك المهني.</p>}
                </div>
                <div className="min-h-64 rounded-2xl border border-slate-100 bg-slate-50/50 p-4">
                  {selectedDoctorConversation ? <>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                      <div><h3 className="font-black text-brand-deep">{selectedDoctorConversation.patient_name}</h3><p dir="ltr" className="mt-1 font-mono text-xs text-slate-500">{selectedDoctorConversation.patient_code}</p></div>
                      <div className="flex gap-2">
                        <button type="button" onClick={() => void loadDoctorMessages(selectedDoctorConversationId)} disabled={doctorMessagesLoading} className="focus-ring rounded-lg border border-sky-200 px-3 py-2 text-xs font-bold">تحديث الرسائل</button>
                        {selectedDoctorConversation.status === 'active' && <button type="button" onClick={() => void closeDoctorConversation(selectedDoctorConversationId)} className="focus-ring rounded-lg border border-red-200 px-3 py-2 text-xs font-bold text-red-700">إغلاق المحادثة</button>}
                      </div>
                    </div>
                    <div className="max-h-96 space-y-3 overflow-y-auto py-4" aria-live="polite">
                      {doctorMessagesLoading ? <p className="text-center text-xs text-slate-500">جارٍ تحميل الرسائل…</p> : doctorMessages.length ? doctorMessages.map((message) => <article key={message.id} className={`max-w-[90%] rounded-2xl p-3 ${message.sender_id === auth.user?.uid ? 'ml-auto bg-sky-100 text-brand-deep' : 'mr-auto bg-white text-slate-800 shadow-sm'}`}>
                        <p className="whitespace-pre-wrap break-words text-sm leading-6">{message.body}</p><time className="mt-2 block text-[10px] text-slate-500">{formatTimestamp(message.created_at)}</time>
                      </article>) : <p className="text-center text-xs text-slate-500">لا توجد رسائل في هذه المحادثة.</p>}
                    </div>
                    {selectedDoctorConversation.status === 'active' && <form onSubmit={sendDoctorMessage} className="border-t border-slate-200 pt-3">
                      <label className="sr-only" htmlFor="doctor-message-draft">نص الرسالة</label>
                      <textarea id="doctor-message-draft" value={doctorMessageDraft} onChange={(event) => setDoctorMessageDraft(event.target.value)} maxLength={4000} required rows={3} placeholder="اكتب رسالة نصية..." className="focus-ring w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm" />
                      <div className="mt-2 flex items-center justify-between gap-3"><span className="text-[11px] text-slate-500">{doctorMessageDraft.length}/4000</span><button disabled={!doctorMessageDraft.trim()} className="focus-ring rounded-xl bg-brand-dark px-4 py-2.5 text-sm font-black text-white disabled:opacity-50">إرسال</button></div>
                    </form>}
                    {selectedDoctorConversation.status === 'closed' && <p className="border-t border-slate-200 pt-3 text-center text-xs text-slate-500">المحادثة مغلقة للكتابة، ويمكن للمريض بدء محادثة جديدة.</p>}
                  </> : <p className="pt-16 text-center text-sm text-slate-500">اختر محادثة لعرض الرسائل.</p>}
                </div>
              </div>
            </section>
          )}

          {tab === 'mypatients' && <DoctorOwnPatients />}
          {tab === 'myappointments' && <DoctorOwnAppointments />}

          {tab === 'cabinet' && (
            <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7" aria-labelledby="doctor-cabinet-title">
              <p className="text-xs font-bold text-sky-700">إعدادات مساحة الطبيب</p>
              <h2 id="doctor-cabinet-title" className="mt-1 text-2xl font-black text-brand-deep">إدارة العيادة</h2>
              <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">أدخل بيانات عيادتك وساعات العمل والخدمات. لا تنشر هذه المعلومات في الدليل العام تلقائياً، ولا تتضمن هذه الصفحة إدارة الموظفين أو معالجة الدفع؛ وسيلة التواصل داخل المنصة هي الرسائل النصية فقط.</p>
              {cabinetLoading ? <Notice kind="info">جارٍ تحميل إعدادات العيادة…</Notice> : (
                <form onSubmit={saveDoctorCabinetSettings} className="mt-6 space-y-6">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="اسم العيادة" maxLength={160} value={cabinetForm.clinicName} onChange={(event) => setCabinetForm((current) => ({ ...current, clinicName: event.target.value }))} />
                    <label className="block sm:col-span-2"><span className="mb-2 block text-sm font-extrabold text-slate-700">العنوان</span><textarea rows={2} maxLength={300} value={cabinetForm.address} onChange={(event) => setCabinetForm((current) => ({ ...current, address: event.target.value }))} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3" /></label>
                    <Field label="رابط موقع الخريطة (اختياري)" type="url" maxLength={500} value={cabinetForm.mapUrl} onChange={(event) => setCabinetForm((current) => ({ ...current, mapUrl: event.target.value }))} placeholder="https://" />
                    <label className="block"><span className="mb-2 block text-sm font-extrabold text-slate-700">مدة الموعد</span><select value={cabinetForm.consultationDuration} onChange={(event) => setCabinetForm((current) => ({ ...current, consultationDuration: event.target.value }))} className="focus-ring w-full rounded-[14px] border border-slate-200 bg-white px-4 py-3">{[15, 20, 30, 45, 60].map((duration) => <option key={duration} value={duration}>{formatNumber(duration)} دقيقة</option>)}</select></label>
                    <Field label="سعر الاستشارة بالدينار الجزائري" type="number" min={0} max={10000000} step="0.01" value={cabinetForm.consultationPrice} onChange={(event) => setCabinetForm((current) => ({ ...current, consultationPrice: event.target.value }))} />
                  </div>

                  <fieldset>
                    <legend className="text-sm font-black text-brand-deep">أيام وساعات العمل</legend>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      {cabinetDays.map((day) => {
                        const interval = cabinetForm.workingHours[day.id];
                        return <div key={day.id} className="grid gap-2 rounded-xl border border-slate-100 p-3 sm:grid-cols-[minmax(100px,.7fr)_1fr_1fr] sm:items-center">
                          <label className="flex items-center gap-2 text-sm font-bold text-brand-deep"><input type="checkbox" checked={interval.enabled} onChange={(event) => setCabinetForm((current) => ({ ...current, workingHours: { ...current.workingHours, [day.id]: { ...current.workingHours[day.id], enabled: event.target.checked } } }))} className="h-4 w-4 accent-sky-700" />{day.label}</label>
                          <label className="text-xs font-bold text-slate-500">من<input type="time" value={interval.start} disabled={!interval.enabled} onChange={(event) => setCabinetForm((current) => ({ ...current, workingHours: { ...current.workingHours, [day.id]: { ...current.workingHours[day.id], start: event.target.value } } }))} className="focus-ring mt-1 w-full rounded-lg border border-slate-200 px-2 py-2 text-sm disabled:bg-slate-100" /></label>
                          <label className="text-xs font-bold text-slate-500">إلى<input type="time" value={interval.end} disabled={!interval.enabled} onChange={(event) => setCabinetForm((current) => ({ ...current, workingHours: { ...current.workingHours, [day.id]: { ...current.workingHours[day.id], end: event.target.value } } }))} className="focus-ring mt-1 w-full rounded-lg border border-slate-200 px-2 py-2 text-sm disabled:bg-slate-100" /></label>
                        </div>;
                      })}
                    </div>
                  </fieldset>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="block"><span className="mb-2 block text-sm font-extrabold text-slate-700">الخدمات (خدمة واحدة في كل سطر)</span><textarea rows={5} maxLength={2500} value={cabinetForm.services} onChange={(event) => setCabinetForm((current) => ({ ...current, services: event.target.value }))} placeholder={'طب عام\\nمتابعة'} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3" /></label>
                    <fieldset><legend className="text-sm font-extrabold text-slate-700">طرق الدفع المتاحة</legend><div className="mt-2 space-y-2">{[['cash', 'نقداً'], ['card', 'بطاقة'], ['bank_transfer', 'تحويل بنكي']].map(([value, label]) => <label key={value} className="flex items-center gap-3 rounded-xl border border-slate-100 px-3 py-3 text-sm font-bold"><input type="checkbox" checked={cabinetForm.paymentMethods.includes(value)} onChange={(event) => setCabinetForm((current) => ({ ...current, paymentMethods: event.target.checked ? [...current.paymentMethods, value] : current.paymentMethods.filter((method) => method !== value) }))} className="h-4 w-4 accent-sky-700" />{label}</label>)}</div></fieldset>
                  </div>
                  <button disabled={cabinetSaving} className="focus-ring min-h-12 w-full rounded-xl bg-brand-dark px-5 py-3 font-black text-white disabled:opacity-50">{cabinetSaving ? 'جارٍ الحفظ…' : 'حفظ إعدادات العيادة'}</button>
                </form>
              )}
            </section>
          )}

          {tab === 'profile' && (
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(280px,.65fr)]">
              <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7" aria-labelledby="professional-profile-title">
                <p className="text-xs font-bold text-sky-700">هوية الدليل العام</p>
                <h2 id="professional-profile-title" className="mt-1 text-xl font-black text-brand-deep">الملف المهني</h2>
                {profileLoading ? (
                  <Notice kind="info">جارٍ تحميل بيانات الملف المهني…</Notice>
                ) : (
                  <form onSubmit={saveProfessionalProfile} className="mt-5 space-y-5">
                    <dl className="grid gap-3 sm:grid-cols-2">
                      <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
                        <dt className="text-xs font-bold text-slate-500">الاسم الظاهر</dt>
                        <dd className="mt-1 font-black text-brand-deep">{professionalProfile?.full_name ?? auth.profile.full_name}</dd>
                      </div>
                      <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
                        <dt className="text-xs font-bold text-slate-500">حالة التحقق</dt>
                        <dd className="mt-1 font-black text-emerald-700">{professionalProfile?.status === 'ready' ? 'موثّق وجاهز للنشر' : 'غير جاهز للنشر'}</dd>
                      </div>
                    </dl>
                    <label className="block">
                      <span className="mb-2 block text-sm font-extrabold text-slate-700">الولاية</span>
                      <select value={profileWilaya} onChange={(event) => setProfileWilaya(event.target.value)} className="focus-ring w-full rounded-[14px] border border-slate-200 bg-white px-4 py-3">
                        <option value="">اختر الولاية</option>
                        {algerianWilayas.map((wilaya) => <option key={wilaya} value={wilaya}>{wilaya}</option>)}
                      </select>
                    </label>
                    <Field label="التخصص" value={profileSpecialty} onChange={(event) => setProfileSpecialty(event.target.value)} maxLength={120} placeholder="مثال: طب الأسرة" />
                    <label className={`flex min-h-16 items-center justify-between gap-4 rounded-2xl border border-emerald-100 bg-emerald-50/60 px-4 py-3 ${canPublishProfessionalProfile ? 'cursor-pointer' : 'cursor-not-allowed opacity-75'}`}>
                      <span>
                        <span className="block text-sm font-black text-brand-deep">النشر في الدليل العام</span>
                        <span id="profile-publication-status" className="mt-1 block text-xs leading-5 text-slate-600">
                          {canPublishProfessionalProfile
                            ? 'غير مُفعّل افتراضياً؛ لن يظهر ملفك إلا بموافقتك الصريحة.'
                            : professionalProfile?.status === 'blocked' || auth.profile.status === 'blocked'
                              ? 'النشر غير متاح لأن حالة الحساب موقوفة. تواصل مع الدعم.'
                              : professionalProfile?.status === 'pending' || auth.profile.status === 'pending'
                                ? 'النشر غير متاح حتى تكتمل مراجعة الحساب المهني.'
                                : 'النشر متاح فقط بعد تحميل الملف المهني والتحقق من جاهزية الحساب.'}
                        </span>
                      </span>
                      <input type="checkbox" checked={profileVisible} onChange={(event) => setProfileVisible(event.target.checked)} disabled={!canPublishProfessionalProfile || profileSaving} className="focus-ring h-5 w-5 shrink-0 accent-emerald-700 disabled:cursor-not-allowed" aria-label="تفعيل النشر في الدليل العام" aria-describedby="profile-publication-status" />
                    </label>
                    <button disabled={profileSaving} className="focus-ring min-h-12 w-full rounded-xl bg-brand-dark px-5 py-3 font-black text-white disabled:opacity-50">
                      {profileSaving ? 'جارٍ الحفظ…' : 'حفظ الملف المهني'}
                    </button>
                  </form>
                )}
              </section>
              <aside className="h-fit rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-6" aria-labelledby="privacy-preview-title">
                <div className="flex items-center justify-between gap-3">
                  <h2 id="privacy-preview-title" className="text-lg font-black text-brand-deep">معاينة الخصوصية</h2>
                  <span className={`rounded-full px-3 py-1 text-xs font-black ${profileVisible ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
                    {professionalProfile
                      ? profileVisible ? 'النشر مفعّل في النموذج' : 'النشر متوقف في النموذج'
                      : 'جارٍ تحميل النموذج'}
                  </span>
                </div>
                <div className="mt-3 space-y-2 rounded-xl bg-sky-50/70 px-3 py-3 text-xs leading-5">
                  <p className="font-bold text-brand-deep">
                    حالة الحفظ الحالية: {professionalProfile
                      ? professionalProfile.directory_visible
                        ? canPublishProfessionalProfile ? 'منشور في الدليل' : 'النشر محفوظ، لكن الدليل محجوب حتى جاهزية الحساب'
                        : 'خاص وغير منشور'
                      : 'جارٍ تحميل الحالة المحفوظة'}
                  </p>
                  <p className={hasUnsavedProfessionalProfileChanges ? 'font-bold text-amber-800' : 'text-slate-600'}>
                    حالة النموذج: {professionalProfile
                      ? hasUnsavedProfessionalProfileChanges ? 'تغييرات غير محفوظة' : 'مطابق للبيانات المحفوظة'
                      : 'غير متاح حتى اكتمال التحميل'}
                  </p>
                  <p className="text-slate-600">
                    {!professionalProfile
                      ? 'يتم تحميل البيانات المحفوظة قبل عرض معاينة الخصوصية.'
                      : hasUnsavedProfessionalProfileChanges
                        ? 'المعاينة تعرض التغييرات غير المحفوظة؛ لن يتغير ظهورك في الدليل قبل الضغط على حفظ.'
                        : 'المعاينة تعرض البيانات المحفوظة حالياً.'}
                  </p>
                </div>
                <p className="mt-3 text-sm leading-6 text-slate-600">يتضمن الدليل العام أربعة حقول فقط عند تفعيل النشر:</p>
                <ul className="mt-4 space-y-2" aria-label="الحقول المنشورة في الدليل">
                  {[
                    ['اسم العرض', professionalProfile?.full_name ?? auth.profile.full_name],
                    ['الفئة', 'طبيب'],
                    ['الولاية', profileWilaya || 'غير محددة'],
                    ['التخصص', profileSpecialty.trim() || 'غير محدد'],
                  ].map(([label, value]) => (
                    <li key={label} className="flex items-start justify-between gap-3 rounded-xl border border-slate-100 px-3 py-2.5">
                      <span className="text-xs font-bold text-slate-500">{label}</span>
                      <span className="text-sm font-black text-brand-deep">{value}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-4 border-t border-sky-50 pt-4 text-xs leading-5 text-slate-500">لن ينشر الهاتف أو البريد أو الوثائق أو رقم الترخيص أو بيانات المرضى أو حقول الحساب الحساسة.</p>
              </aside>
            </div>
          )}

          {tab === 'statistics' && (
            <section className="print-statistics space-y-6" aria-labelledby="doctor-statistics-title">
              <div className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold text-sky-700">تقارير من سجلات مساحة الطبيب</p>
                    <h2 id="doctor-statistics-title" className="mt-1 text-2xl font-black text-brand-deep">الإحصاءات والتقارير</h2>
                  </div>
                  <div className="no-print flex flex-wrap gap-2">
                    <button type="button" onClick={downloadStatisticsCsv} disabled={!statistics || statisticsLoading} className="focus-ring rounded-full border border-sky-200 px-4 py-2 text-xs font-bold disabled:opacity-50">تصدير CSV</button>
                    <button type="button" onClick={() => window.print()} disabled={!statistics || statisticsLoading} className="focus-ring rounded-full border border-sky-200 px-4 py-2 text-xs font-bold disabled:opacity-50">طباعة / حفظ PDF</button>
                    <button type="button" onClick={() => void loadStatistics()} disabled={statisticsLoading} className="focus-ring rounded-full bg-brand-dark px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
                      {statisticsLoading ? 'جارٍ التحديث…' : 'تحديث التقرير'}
                    </button>
                  </div>
                </div>
                <div className="no-print mt-5 flex flex-wrap gap-2" aria-label="فترات جاهزة للتقرير">
                  <button type="button" onClick={() => chooseStatisticsPeriod('today')} disabled={statisticsLoading} className="focus-ring rounded-xl border border-sky-200 px-4 py-2 text-sm font-bold text-brand-deep disabled:opacity-50">اليوم</button>
                  <button type="button" onClick={() => chooseStatisticsPeriod('week')} disabled={statisticsLoading} className="focus-ring rounded-xl border border-sky-200 px-4 py-2 text-sm font-bold text-brand-deep disabled:opacity-50">آخر 7 أيام</button>
                  <button type="button" onClick={() => chooseStatisticsPeriod('month')} disabled={statisticsLoading} className="focus-ring rounded-xl border border-sky-200 px-4 py-2 text-sm font-bold text-brand-deep disabled:opacity-50">هذا الشهر</button>
                </div>
                <form onSubmit={(event) => { event.preventDefault(); void loadStatistics(); }} className="no-print mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                  <Field label="من تاريخ" type="date" required value={statisticsStart} onChange={(event) => setStatisticsStart(event.target.value)} />
                  <Field label="إلى تاريخ" type="date" required value={statisticsEnd} onChange={(event) => setStatisticsEnd(event.target.value)} />
                  <button type="submit" disabled={statisticsLoading} className="focus-ring min-h-12 rounded-xl bg-brand-dark px-5 py-3 font-black text-white disabled:opacity-50">عرض الفترة</button>
                </form>
                {statistics && <p className="mt-4 text-xs text-slate-500">الفترة المعروضة: {formatDate(statistics.start_date)} — {formatDate(statistics.end_date)} · بالتوقيت المحلي للجزائر</p>}
              </div>

              {statisticsLoading && <Notice kind="info">جارٍ تحميل الإحصاءات من قاعدة البيانات…</Notice>}
              {!statisticsLoading && statistics && (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="مؤشرات الفترة">
                    {[
                      ['المواعيد', statistics.appointments, 'كل الحالات المسجلة'],
                      ['مرضى جدد', statistics.new_patients, 'أول موعد مسجل لكل مريض لدى الطبيب'],
                      ['الاستشارات المسجلة', statistics.consultations, 'حسب تاريخ حفظ الاستشارة'],
                      ['طلبات التحاليل', statistics.lab_requests, 'حسب تاريخ إنشاء الطلب'],
                      ['مواعيد لم يحضرها المريض', statistics.no_show, 'مُسجلة يدوياً من الطبيب'],
                      ['ملغاة أو مرفوضة', statistics.canceled + statistics.rejected, `${Number(statistics.cancellation_rate).toLocaleString(localeCode)}٪ من المواعيد`],
                      ['أدوية موصوفة', statistics.medications, 'عدد سجلات الأدوية، وليس عدد الوصفات'],
                      ['مواعيد مكتملة', statistics.completed, 'وفق حالة الموعد المسجلة'],
                    ].map(([label, value, detail]) => (
                      <article key={String(label)} className="rounded-[22px] border border-sky-100 bg-white p-5 shadow-sm">
                        <p className="text-xs font-bold text-slate-500">{label}</p>
                        <p className="mt-2 text-3xl font-black text-brand-deep">{formatNumber(Number(value))}</p>
                        <p className="mt-1 text-xs leading-5 text-slate-500">{detail}</p>
                      </article>
                    ))}
                  </div>

                  <div className="grid gap-6 xl:grid-cols-[1.3fr_.7fr]">
                    <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7" aria-labelledby="statistics-daily-title">
                      <h3 id="statistics-daily-title" className="text-lg font-black text-brand-deep">النشاط اليومي</h3>
                      <div className="mt-3 flex flex-wrap gap-4 text-xs font-bold text-slate-600" aria-label="دليل الرسم البياني">
                        <span className="flex items-center gap-2"><i aria-hidden="true" className="h-3 w-3 rounded-sm bg-sky-600" />المواعيد</span>
                        <span className="flex items-center gap-2"><i aria-hidden="true" className="h-3 w-3 rounded-sm bg-emerald-600" />الاستشارات</span>
                        <span className="flex items-center gap-2"><i aria-hidden="true" className="h-3 w-3 rounded-sm bg-amber-500" />طلبات التحاليل</span>
                      </div>
                      {statistics.daily.length ? (
                        <div className="mt-5 flex gap-2 overflow-x-auto border-b border-slate-100 pb-3" role="img" aria-label="رسم يومي للمواعيد والاستشارات وطلبات التحاليل">
                          {statistics.daily.map((day) => (
                            <div key={day.date} className="flex min-w-12 flex-1 flex-col items-center gap-2">
                              <div className="flex h-32 w-full items-end justify-center gap-1">
                                {[
                                  [day.appointments, 'bg-sky-600', 'مواعيد'],
                                  [day.consultations, 'bg-emerald-600', 'استشارات'],
                                  [day.lab_requests, 'bg-amber-500', 'طلبات تحاليل'],
                                ].map(([value, color, label]) => (
                                  <span
                                    key={String(label)}
                                    title={`${label}: ${formatNumber(Number(value))}`}
                                    className={`w-2.5 rounded-t ${color}`}
                                    style={{ height: `${Number(value) === 0 ? 0 : Math.max(5, (Number(value) / statisticsChartMax) * 100)}%` }}
                                  />
                                ))}
                              </div>
                              <time dateTime={day.date} className="text-[10px] text-slate-500">
                                {new Intl.DateTimeFormat(localeCode, { day: 'numeric', month: 'numeric' }).format(new Date(`${day.date}T12:00:00`))}
                              </time>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-5 rounded-xl border border-dashed border-sky-200 p-6 text-center text-sm text-slate-500">لا توجد بيانات يومية ضمن هذه الفترة.</p>
                      )}
                    </section>
                    <section className="rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7" aria-labelledby="statistics-status-title">
                      <h3 id="statistics-status-title" className="text-lg font-black text-brand-deep">حالات المواعيد</h3>
                      <dl className="mt-4 divide-y divide-sky-50">
                        {[
                          ['بانتظار التأكيد', statistics.pending],
                          ['مؤكدة', statistics.confirmed],
                          ['مكتملة', statistics.completed],
                          ['ملغاة', statistics.canceled],
                          ['مرفوضة', statistics.rejected],
                          ['لم يحضر', statistics.no_show],
                        ].map(([label, value]) => (
                          <div key={String(label)} className="flex items-center justify-between gap-3 py-3">
                            <dt className="text-sm text-slate-600">{label}</dt>
                            <dd className="font-black text-brand-deep">{formatNumber(Number(value))}</dd>
                          </div>
                        ))}
                      </dl>
                    </section>
                  </div>
                  <p className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-5 text-slate-600">
                    الأرقام مجمعة من بياناتك المسجلة فقط، ولا تعرض أسماء المرضى أو تفاصيلهم. لا يعرض التقرير الإيرادات لأن أسعار الاستشارات غير محفوظة في سجل المواعيد.
                  </p>
                </>
              )}
              {!statisticsLoading && !statistics && (
                <p className="rounded-xl border border-dashed border-sky-200 p-6 text-center text-sm text-slate-500">اختر فترة لعرض إحصاءات المواعيد والاستشارات والتحاليل.</p>
              )}
            </section>
          )}

          {tab === 'dashboard' && (
            <section className="mt-6 rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-7"><p className="text-xs font-bold text-sky-700">نتائج مشاركة مسبقة</p><h2 className="mt-1 text-xl font-black text-brand-deep">فتح نتيجة بمشاركة المريض</h2><form onSubmit={resolveShare} className="mt-4 flex flex-col gap-3 sm:flex-row"><input value={shareCode} onChange={(event)=>setShareCode(event.target.value)} dir="ltr" required maxLength={48} placeholder="رمز مشاركة النتائج" className="focus-ring min-h-12 flex-1 rounded-[14px] border border-slate-200 bg-slate-50 px-4 font-mono" /><button disabled={shareLoading} className="focus-ring rounded-xl border border-brand-dark px-5 py-3 font-black text-brand-dark disabled:opacity-50">{shareLoading?'جارٍ الفتح…':'عرض النتائج المصرح بها'}</button></form>{sharedResults && <div className="mt-5 space-y-3">{sharedResults.map((result)=><article key={result.result_id} className="rounded-2xl border border-slate-100 p-4"><div className="flex flex-wrap justify-between gap-3"><div><h3 className="font-black text-brand-deep">{result.test_type}</h3><p className="text-xs text-slate-500">{formatDate(result.tested_at)} · المختبر: {result.lab_name}</p></div>{result.has_file&&<button type="button" disabled={downloading===result.result_id} onClick={()=>void downloadShared(result.result_id)} className="rounded-lg border border-sky-200 px-3 py-2 text-xs font-bold">{downloading===result.result_id?'جارٍ التنزيل…':'تنزيل PDF'}</button>}</div></article>)}</div>}</section>
          )}
            </div>
          </div>
        </div>
      )}
    </PageFrame>
  );
}
