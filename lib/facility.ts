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
  const { data, error } = await invokeFirebaseFunction(user, 'facility-registration', { body: payload });
  if (error) throw new Error(await errorDetail(error));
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
