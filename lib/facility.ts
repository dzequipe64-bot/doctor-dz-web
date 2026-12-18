import type { User } from 'firebase/auth';
import { invokeFirebaseFunction } from '@/lib/supabase';

export type VerificationStatus =
  | 'DRAFT' | 'PENDING_REVIEW' | 'DOCUMENTS_REQUIRED' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';

export const verificationStatusLabels: Record<VerificationStatus, string> = {
  DRAFT: 'مسودة',
  PENDING_REVIEW: 'قيد المراجعة',
  DOCUMENTS_REQUIRED: 'وثائق إضافية مطلوبة',
  APPROVED: 'معتمدة',
  REJECTED: 'مرفوضة',
  SUSPENDED: 'موقوفة',
};

export const documentStatusLabels: Record<string, string> = {
  pending: 'بانتظار المراجعة',
  approved: 'مقبولة',
  rejected: 'مرفوضة',
};

export type FacilityGeneral = {
  official_name: string; commercial_name: string; description: string; facility_kind: string;
  address: string; wilaya: string | null; commune: string; postal_code: string;
  latitude: string | number | null; longitude: string | number | null;
  phone: string; phone_secondary: string; contact_email: string; website: string; working_hours: string;
  other_services: string;
  directory_visible?: boolean; public_logo_path?: string | null;
  verification_status: VerificationStatus; access_status: string;
  submitted_at: string | null; review_note: string | null;
  bed_capacity?: number | null; room_count?: number | null; building_count?: number | null;
  has_emergency?: boolean; has_operating_theatre?: boolean; technical_platform?: string;
};
export type FacilityLegal = {
  legal_form: string; company_name: string; owner_name: string; legal_representative: string;
  general_director?: string; headquarters_address: string; commercial_register: string; nif: string; nis: string; other_identifiers: string;
};
export type FacilityDirector = {
  full_name: string; specialty: string; order_number: string; phone: string; email: string; diploma: string;
};
export type FacilityDocument = {
  id: string; doc_type: string; original_name: string; status: 'pending' | 'approved' | 'rejected';
  admin_comment: string | null; uploaded_at: string; validated_at: string | null; expires_at: string | null;
};
export type FacilityRequirement = { doc_type: string; label: string; condition_note: string; required: boolean };
export type FacilityService = { code: string; status: string };
export type FacilityCatalogItem = { code: string; label: string; requires_authorization: boolean };
export type FacilityNotification = { id: string; title: string; message: string; created_at: string; read_at: string | null };

export type FacilitySnapshot = {
  facility: FacilityGeneral | null;
  has_logo: boolean;
  legal: FacilityLegal | null;
  public?: FacilityPublic | null;
  facility_type?: string;
  director: FacilityDirector | null;
  services: FacilityService[];
  catalog: FacilityCatalogItem[];
  requirements: FacilityRequirement[];
  documents: FacilityDocument[];
  notifications: FacilityNotification[];
  account_code?: string | null;
  my_role?: string | null;
  my_permissions?: string[];
};

export const legalForms = [
  'مؤسسة فردية (شخص طبيعي)',
  'شركة ذات مسؤولية محدودة (SARL)',
  'شركة ذات شخص وحيد (EURL)',
  'شركة مساهمة (SPA)',
  'شركة تضامن (SNC)',
  'أخرى',
];

export const hospitalKinds = [
  'مستشفى متعدد التخصصات',
  'مستشفى تخصصي',
  'مستشفى جراحي',
  'أخرى',
];

export const clinicKinds = [
  'عيادة متعددة التخصصات',
  'عيادة تخصصية',
  'عيادة جراحية',
  'عيادة استشارات',
  'أخرى',
];

async function errorDetail(error: { message: string; context?: unknown }) {
  if (error.context instanceof Response) {
    try {
      const payload = await error.context.json() as { error?: string };
      if (payload.error) return payload.error;
    } catch {
      // Fall back to the generic message below.
    }
  }
  return error.message;
}

export async function facilityRequest<T extends Record<string, unknown>>(
  user: User,
  payload: Record<string, unknown> | FormData,
): Promise<T> {
  let { data, error } = await invokeFirebaseFunction(user, 'facility-registration', { body: payload });
  // A dropped connection or a stale token is retried once before the user sees an error.
  if (error && error.name === 'FunctionsFetchError') {
    await user.getIdToken(true).catch(() => undefined);
    ({ data, error } = await invokeFirebaseFunction(user, 'facility-registration', { body: payload }));
  }
  if (error) {
    if (error.name === 'FunctionsFetchError') throw new Error('تعذّر الاتصال بالخادم. تحقق من الإنترنت وأعد المحاولة.');
    throw new Error(await errorDetail(error));
  }
  if (data?.error) throw new Error(String(data.error));
  return data as T;
}

export function formatDate(value: string | null | undefined) {
  if (!value) return '';
  return new Intl.DateTimeFormat('ar-DZ-u-nu-latn', { dateStyle: 'long' }).format(new Date(value));
}

export type FacilityPublic = {
  supervising_authority: string; director_name: string; administrative_manager: string; it_manager: string;
  requester_name: string; requester_title: string; requester_phone: string; requester_email: string;
};

export const publicKinds = [
  'مؤسسة عمومية استشفائية (EPH)',
  'مؤسسة عمومية للصحة الجوارية (EPSP)',
  'مركز استشفائي جامعي (CHU)',
  'مؤسسة استشفائية جامعية (EHU)',
  'مؤسسة استشفائية متخصصة (EHS)',
  'أخرى',
];

export type ClinicBillingState =
  | 'NOT_STARTED' | 'TRIAL_ACTIVE' | 'TRIAL_EXPIRED' | 'PAYMENT_PENDING' | 'ACTIVE' | 'SUBSCRIPTION_EXPIRED';

export const billingStateLabels: Record<ClinicBillingState, string> = {
  NOT_STARTED: 'لم يبدأ — تبدأ التجربة بعد موافقة الإدارة',
  TRIAL_ACTIVE: 'تجربة مجانية نشطة',
  TRIAL_EXPIRED: 'انتهت التجربة المجانية',
  PAYMENT_PENDING: 'إثبات الدفع قيد المراجعة',
  ACTIVE: 'اشتراك نشط',
  SUBSCRIPTION_EXPIRED: 'انتهى الاشتراك',
};

export type ClinicBilling = {
  billing_applicable: boolean;
  state?: ClinicBillingState;
  ends_at?: string | null;
  days_left?: number | null;
  payment_pending_since?: string | null;
  last_rejection?: { reason: string | null; at: string } | null;
  plans?: { id: string; name: string; duration_months: number; price_dzd: number; promo_price_dzd: number | null }[];
};

export const staffRoleLabels: Record<string, string> = {
  general_director: 'المدير العام', technical_director: 'المدير التقني', administrator: 'مسؤول إداري',
  department_head: 'رئيس مصلحة', doctor: 'طبيب', nurse: 'ممرض', technician: 'تقني',
  medical_secretary: 'سكرتير طبي', accountant: 'محاسب', stock_manager: 'مسؤول مخزون', it_manager: 'مسؤول معلوماتية',
};
export type StaffList = {
  members: { id: string; role: string; status: string; name: string; email: string | null; created_at: string }[];
  invites: { id: string; email: string; role: string; expires_at: string }[];
};

export type ClinicDepartment = {
  id: string; name: string; description: string; working_hours: string; status: 'active' | 'inactive'; doctor_count: number;
};
export type ClinicDoctor = {
  member_id: string; name: string; email: string | null; status: 'active' | 'disabled'; department_id: string | null;
  specialty: string; consultation_minutes: number; schedule: { weekday: number; starts: string; ends: string }[];
};
export type ClinicStructure = {
  can_manage: boolean; has_access: boolean; departments: ClinicDepartment[]; doctors: ClinicDoctor[];
};

export const appointmentStatusLabels: Record<string, string> = {
  scheduled: 'محجوز', confirmed: 'مؤكد', arrived: 'وصل المريض', completed: 'منتهٍ', canceled: 'ملغى', no_show: 'لم يحضر',
};
export type ClinicCare = {
  has_access: boolean; front_desk: boolean; admin_details: boolean; appointments_view: boolean;
  medical_view: boolean; medical_edit: boolean;
};
export type ClinicPatientRow = { id: string; file_number: number; full_name: string; phone: string | null; birth_date: string | null };
export type ClinicPatientList = ClinicCare & { total: number; patients: ClinicPatientRow[] };
export type ClinicPatient = {
  id: string; file_number: number; full_name: string; birth_date: string | null; sex: string;
  phone: string; email: string; address: string;
  medical: { allergies: string; chronic_conditions: string; medical_history: string } | null;
  visits: { starts_at: string; status: string; doctor: string }[];
};
export type ClinicAppointment = {
  id: string; patient_id: string; patient: string; file_number: number; member_id: string; doctor: string;
  department: string | null; status: string; reason: string; date: string; time: string; own: boolean | null;
};
export type ClinicAppointmentList = ClinicCare & {
  appointments: ClinicAppointment[]; doctors: { member_id: string; name: string; minutes: number }[];
};
export type ClinicStats = {
  patients_total: number; today_total: number; today: ClinicAppointment[]; monthly: { month: string; count: number }[];
};

export type PrescriptionLine = { medicine: string; dosage: string; frequency: string; duration: string };
export type ClinicConsultationList = {
  has_access: boolean; can_write: boolean;
  patients: { id: string; file_number: number; full_name: string }[];
  consultations: { id: string; patient: string; file_number: number; doctor: string; diagnosis: string; status: 'open' | 'closed'; created_at: string }[];
};
export type ClinicConsultation = {
  id: string; patient_id: string; appointment_id: string | null; status: 'open' | 'closed'; created_at: string;
  symptoms: string; examination: string; observations: string; diagnosis: string; report: string;
  lab_requests: string; radiology_requests: string; prescription: PrescriptionLine[];
  can_edit: boolean; patient: string; birth_date: string | null; allergies: string; doctor: string; clinic: string;
};

export type HospitalBed = { id: string; label: string; status: 'available' | 'occupied' | 'cleaning' | 'maintenance' | 'out_of_service' };
export type HospitalRoom = { id: string; name: string; floor: string; status: 'active' | 'inactive'; beds: HospitalBed[] };
export type HospitalWard = { id: string; name: string; kind: string; description: string; status: 'active' | 'inactive'; rooms: HospitalRoom[] };
export type HospitalStructure = {
  can_manage: boolean; can_update_status: boolean;
  summary: { beds: number; available: number; occupied: number; cleaning: number; unavailable: number };
  wards: HospitalWard[];
};
export const wardKindLabels: Record<string, string> = {
  general: 'جناح عام', surgery: 'جراحة', maternity: 'أمومة وتوليد', pediatrics: 'طب الأطفال',
  intensive_care: 'العناية المركزة', emergency: 'الاستعجالات', medicine: 'طب باطني', other: 'أخرى',
};
export const bedStatusLabels: Record<string, string> = {
  available: 'شاغر', occupied: 'مشغول', cleaning: 'قيد التنظيف', maintenance: 'صيانة', out_of_service: 'خارج الخدمة',
};

export type HospitalAdmission = {
  id: string;
  patient_name: string;
  birth_date: string | null;
  sex: string;
  phone: string;
  reason: string;
  diagnosis: string;
  attending_doctor: string;
  bed_id: string | null;
  bed_label: string;
  status: 'admitted' | 'discharged';
  admitted_at: string;
  discharged_at: string | null;
  discharge_summary: string;
};

export type HospitalAdmissions = { can_admit: boolean; items: HospitalAdmission[] };

export type EmergencyCase = {
  id: string;
  patient_name: string;
  age_years: number | null;
  sex: string;
  phone: string;
  complaint: string;
  triage_level: number;
  status: 'waiting' | 'in_care' | 'closed';
  assigned_doctor: string;
  outcome: string;
  note: string;
  arrived_at: string;
  started_at: string | null;
  closed_at: string | null;
};

export type EmergencyBoard = { waiting: number; in_care: number; items: EmergencyCase[] };

export type Surgery = {
  id: string;
  theatre_id: string;
  theatre_name: string;
  patient_name: string;
  procedure_name: string;
  surgeon: string;
  anesthetist: string;
  scheduled_start: string;
  duration_minutes: number;
  status: 'scheduled' | 'in_progress' | 'completed' | 'canceled';
  note: string;
  started_at: string | null;
  ended_at: string | null;
};

export type TheatreBoard = {
  can_manage: boolean;
  can_schedule: boolean;
  theatres: { id: string; name: string; status: 'active' | 'inactive' }[];
  surgeries: Surgery[];
};

export type HospitalReport = {
  days: number;
  beds: { total: number; occupied: number; available: number };
  wards: { name: string; beds: number; occupied: number }[];
  admissions: { current: number; admitted: number; discharged: number; avg_stay_days: number };
  emergency: {
    cases: number; waiting: number; avg_wait_minutes: number; critical: number;
    outcomes: { discharged: number; admitted: number; referred: number; left: number };
  };
  surgeries: { completed: number; canceled: number; upcoming: number; hours: number };
  daily: { day: string; admissions: number; emergency: number }[];
};

export type RosterShift = { id: string; member_id: string; name: string; role: string; date: string; kind: 'morning' | 'evening' | 'night' | 'oncall'; place: string; note: string };
export type Roster = {
  can_manage: boolean;
  my_member_id: string | null;
  members: { id: string; name: string; role: string }[];
  shifts: RosterShift[];
};

export type StockItem = {
  id: string; name: string; category: 'medicine' | 'supply' | 'equipment' | 'other'; unit: string;
  quantity: number; min_level: number; expiry_date: string | null; location: string; status: 'active' | 'inactive';
};
export type StockBoard = {
  can_manage_items: boolean;
  can_dispense: boolean;
  summary: { items: number; low: number; out: number; expiring: number; expired: number };
  items: StockItem[];
};
export type StockMove = { kind: 'in' | 'out' | 'adjust'; delta: number; balance_after: number; reason: string; created_at: string };

export type HospitalInvoice = {
  id: string; number: number; patient_name: string; total: number; paid: number;
  status: 'open' | 'paid' | 'canceled'; note: string; created_at: string;
};
export type InvoiceBoard = {
  summary: { open: number; outstanding: number; collected_month: number };
  items: HospitalInvoice[];
};
export type InvoiceDetail = {
  lines: { description: string; quantity: number; unit_price: number }[];
  payments: { amount: number; method: string; note: string; created_at: string }[];
};
