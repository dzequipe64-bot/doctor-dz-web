import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (...path) => readFileSync(join(process.cwd(), ...path), 'utf8');
const code = (sql) => sql.replace(/--.*/g, '');

test('Phase 3 migration keeps facility data private and independent from billing', () => {
  const sql = code(read('supabase', 'migrations', '047_healthcare_facilities_clinic_registration.sql'));

  assert.match(sql, /create table public\.healthcare_facilities/);
  assert.match(sql, /facility_type in \('clinic_private', 'hospital_private', 'hospital_public'\)/);
  assert.match(sql, /verification_status in \('DRAFT', 'PENDING_REVIEW', 'DOCUMENTS_REQUIRED', 'APPROVED', 'REJECTED', 'SUSPENDED'\)/);
  assert.match(sql, /access_status in \('INACTIVE', 'ACTIVE', 'SUSPENDED'\)/);
  assert.doesNotMatch(sql, /subscription|trial|payment/i);

  for (const table of ['healthcare_facilities', 'facility_documents', 'facility_members', 'facility_audit_logs', 'facility_notifications']) {
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`));
  }
  assert.match(sql, /revoke all on table[\s\S]*from public, anon, authenticated/);
  assert.doesNotMatch(sql, /grant (select|all)[^;]*to authenticated/i);
  assert.match(sql, /'facility-documents', 'facility-documents', false/);
});

test('Phase 3 RPCs require the service role, lock files under review and report missing items', () => {
  const sql = code(read('supabase', 'migrations', '047_healthcare_facilities_clinic_registration.sql'));

  for (const fn of ['save_facility_draft', 'add_facility_document', 'remove_facility_document', 'submit_facility_for_review', 'get_my_facility']) {
    assert.match(sql, new RegExp(`create or replace function public\\.${fn}`));
  }
  assert.equal((sql.match(/auth\.role\(\) is distinct from 'service_role'/g) ?? []).length, 6);
  assert.match(sql, /verification_status not in \('DRAFT', 'DOCUMENTS_REQUIRED'\)/);
  assert.match(sql, /Approved documents cannot be removed/);
  assert.match(sql, /'pending_authorization'/);
  assert.match(sql, /category::text = 'clinic'/);
  assert.match(sql, /'submitted', false, 'missing'/);
  assert.match(sql, /verification_status = 'PENDING_REVIEW'/);
  assert.match(sql, /grant execute on function[\s\S]*to service_role/);
});

test('Phase 3 facility-registration function verifies the clinic role and sniffs file contents', () => {
  const fn = read('supabase', 'functions', 'facility-registration', 'index.ts');

  assert.match(fn, /authorizeRequest\(request\)/);
  assert.match(fn, /facilityTypeByRole/);
  assert.match(fn, /account\.category !== decoded\.app_role/);
  assert.match(fn, /0x25, 0x50, 0x44, 0x46/);
  assert.match(fn, /MAX_BYTES = 10 \* 1024 \* 1024/);
  assert.match(fn, /crypto\.randomUUID\(\)/);
  assert.match(fn, /facility_logo/);
  assert.match(read('supabase', 'config.toml'), /\[functions\.facility-registration\][\s\S]*verify_jwt = false/);
});

test('Phase 3 UI sends clinics to their own registration flow without trial or payment wording', () => {
  const auth = read('app', 'auth', 'page.tsx');
  const register = read('app', 'components', 'facility-registration.tsx');
  const home = read('app', 'components', 'facility-home.tsx');

  assert.match(auth, /category === 'clinic'\) return '\/clinic'/);
  assert.match(register, /'المراجعة والإرسال'/);
  assert.match(register, /action: 'submit'/);
  assert.match(home, /action: 'mark-notifications-read'|mark-notifications-read/);
  assert.match(home, /لا تبدأ التجربة المجانية قبل اعتماد الإدارة/);
});

test('Phase 4 private hospital registration reuses the facility tables without billing', () => {
  const sql = code(read('supabase', 'migrations', '048_hospital_private_registration.sql'));
  const fn = read('supabase', 'functions', 'facility-registration', 'index.ts');
  const register = read('app', 'components', 'facility-registration.tsx');

  assert.match(sql, /add column bed_capacity integer/);
  assert.match(sql, /add column general_director text/);
  assert.match(sql, /'hospital_private', 'radiology_installations'|'hospital_private', 'civil_protection_opinion'/);
  assert.match(sql, /p_facility_type not in \('clinic_private', 'hospital_private'\)/);
  assert.match(sql, /category::text = expected_category/);
  assert.match(sql, /The facility type cannot be changed/);
  assert.match(sql, /f\.facility_type <> 'clinic_private' and f\.bed_capacity is null/);
  assert.doesNotMatch(sql, /subscription|trial|payment/i);
  assert.equal((sql.match(/auth\.role\(\) is distinct from 'service_role'/g) ?? []).length, 3);

  assert.match(fn, /hospital: 'hospital_private'/);
  assert.match(fn, /facilityTypeByRole\[decoded\.app_role/);
  assert.match(fn, /hospital: 'hospital_private'/);

  assert.match(register, /ما هو وضع مستشفاك؟/);
  assert.match(register, /الوصول إلى المنصة مجاني بلا اشتراك ولا دفع/);
  assert.match(read('app', 'hospital', 'register', 'page.tsx'), /kind="hospital"/);
  assert.match(read('app', 'auth', 'page.tsx'), /category === 'hospital'\) return '\/hospital'/);
});

test('Phase 5 public hospital registration is administrative and never commercial', () => {
  const sql = code(read('supabase', 'migrations', '049_hospital_public_registration.sql'));
  const fn = read('supabase', 'functions', 'facility-registration', 'index.ts');
  const register = read('app', 'components', 'facility-registration.tsx');

  assert.match(sql, /create table public\.facility_public_profiles/);
  assert.match(sql, /alter table public\.facility_public_profiles enable row level security/);
  assert.match(sql, /'hospital_public', 'creation_act'/);
  assert.match(sql, /'hospital_public', 'director_appointment'/);
  assert.match(sql, /'hospital_public', 'requester_authority'/);
  assert.doesNotMatch(sql, /'hospital_public', '(commercial_register|statutes|nif_document|nis_document)'/);
  assert.match(sql, /p_facility_type not in \('clinic_private', 'hospital_private', 'hospital_public'\)/);
  assert.match(sql, /f\.facility_type <> 'hospital_public'[\s\S]*legal_form = ''/);
  assert.match(sql, /الجهة الوصية/);
  assert.doesNotMatch(sql, /subscription|trial|payment/i);
  assert.equal((sql.match(/auth\.role\(\) is distinct from 'service_role'/g) ?? []).length, 3);

  assert.match(fn, /body\.facility_type === 'hospital_public'/);
  assert.match(fn, /draft\.public = pick/);
  assert.match(register, /لا يُطلب من المؤسسة العمومية سجل تجاري/);
  assert.match(register, /الحساب يُنشأ باسم المؤسسة لا باسم شخص/);
  assert.match(register, /facility_type: hospitalType/);
});

test('Phase 6 admin facility review is transactional, audited and never approves incomplete files', () => {
  const sql = code(read('supabase', 'migrations', '050_admin_facility_management.sql'));
  const fn = read('supabase', 'functions', 'admin-operations', 'index.ts');
  const ui = read('app', 'admin', 'facilities.tsx');

  for (const name of [
    'admin_facility_overview', 'admin_list_facilities', 'admin_get_facility', 'admin_review_facility',
    'admin_review_facility_document', 'admin_review_facility_service', 'admin_list_facility_requirements',
    'admin_save_facility_requirement',
  ]) {
    assert.match(sql, new RegExp(`create or replace function public\\.${name}`));
  }
  assert.equal((sql.match(/auth\.role\(\) is distinct from 'service_role'/g) ?? []).length, 8);
  assert.match(sql, /MISSING_APPROVED_DOCUMENTS/);
  assert.match(sql, /Only a file under review can be approved/);
  assert.match(sql, /p_action in \('reject', 'request_documents', 'suspend'\) and \(note is null or length\(note\) < 3\)/);
  assert.match(sql, /insert into public\.facility_audit_logs/);
  assert.match(sql, /insert into public\.facility_notifications/);
  assert.match(sql, /Only an approved facility can be suspended/);
  assert.doesNotMatch(sql, /subscription|payment|trial/i);
  assert.match(sql, /grant execute on function[\s\S]*to service_role/);

  assert.match(fn, /await requireAdmin\(context\)/);
  for (const action of ['facility-overview', 'facility-list', 'facility-detail', 'facility-document-url', 'facility-review', 'facility-document-review', 'facility-service-review', 'facility-requirements', 'facility-save-requirement']) {
    assert.match(fn, new RegExp(`action === '${action}'`));
  }
  assert.match(fn, /createSignedUrl\(document\.file_path, 60\)/);

  assert.match(ui, /decide\('approve'/);
  assert.match(ui, /request_documents/);
  assert.match(read('app', 'admin', 'AdminConsole.tsx'), /<FacilitiesAdmin invoke=\{invokeAdmin\} \/>/);
});

test('Phase 7: clinic subscription, trial after approval, hospitals never billed', () => {
  const sql = readFileSync(new URL('../supabase/migrations/051_clinic_subscriptions.sql', import.meta.url), 'utf8')
    .split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');
  assert.match(sql, /'clinic-professional-monthly'[\s\S]*1, 1500/);
  assert.match(sql, /'clinic-professional-yearly'[\s\S]*12, 12000/);
  assert.match(sql, /interval '1 month'/);
  assert.match(sql, /f\.verification_status = 'APPROVED'/);
  assert.match(sql, /function public\.block_hospital_billing/);
  for (const table of ['subscriptions', 'payment_attempts', 'manual_payment_submissions']) {
    assert.match(sql, new RegExp(`before insert on public\\.${table}`));
  }
  assert.doesNotMatch(sql, /category::text not in \('doctor', 'pharmacy', 'lab', 'radiology', 'clinic', 'hospital'\)/);
  assert.match(sql, /applicant\.category::text = 'hospital'/);
  assert.match(sql, /to service_role/);
  const plans = readFileSync(new URL('../app/plans/page.tsx', import.meta.url), 'utf8');
  assert.match(plans, /accountRole === 'hospital'/);
  assert.match(plans, /audience: 'clinic'/);
  const home = readFileSync(new URL('../app/components/facility-home.tsx', import.meta.url), 'utf8');
  assert.match(home, /kind === 'clinic' && user && <ClinicBillingCard/);
});

test('Phase 8: clinic portal is gated by approval and active access, admins get alerts', () => {
  const sql = code(read('supabase', 'migrations', '052_clinic_portal_and_admin_alerts.sql'));
  assert.match(sql, /create table public\.facility_admin_alerts/);
  assert.match(sql, /new\.verification_status = 'PENDING_REVIEW'/);
  assert.match(sql, /clinic_has_active_access\(p_owner_id\)/);
  assert.match(sql, /facility_type = 'clinic_private'/);
  assert.match(sql, /'pending_authorization' else 'declared'/);
  assert.doesNotMatch(sql, /grant [^;]*to (anon|authenticated)/);
  const edge = read('supabase', 'functions', 'facility-registration', 'index.ts');
  assert.match(edge, /hospital_update_operational_profile/);
  assert.match(edge, /SUBSCRIPTION_REQUIRED/);
  const admin = read('supabase', 'functions', 'admin-operations', 'index.ts');
  assert.match(admin, /'facility-alerts-seen'/);
  assert.match(read('app', 'clinic', 'manage', 'page.tsx'), /FacilityManage/);
  assert.match(read('app', 'admin', 'AdminConsole.tsx'), /facilityAlertCount/);
});

test('Phase 9: hospital portal needs approval only and never touches billing', () => {
  const sql = code(read('supabase', 'migrations', '053_hospital_portal.sql'));
  assert.match(sql, /facility_type in \('hospital_private', 'hospital_public'\)/);
  assert.match(sql, /access_status <> 'ACTIVE'/);
  assert.doesNotMatch(sql, /subscription|payment|trial|clinic_has_active_access/i);
  assert.doesNotMatch(sql, /grant [^;]*to (anon|authenticated)/);
  const manage = read('app', 'components', 'facility-manage.tsx');
  assert.match(manage, /!isClinic \|\| billing/);
  assert.match(read('app', 'hospital', 'manage', 'page.tsx'), /kind="hospital"/);
});

test('Phase 10a: facility staff roles, permissions and invitations', () => {
  const sql = code(read('supabase', 'migrations', '054_facility_staff_rbac.sql'));
  assert.match(sql, /add value if not exists 'facility_staff'/);
  assert.match(sql, /function public\.facility_role_permissions/);
  assert.match(sql, /Only the owner can assign management roles/);
  assert.match(sql, /expires_at timestamptz not null/);
  assert.match(sql, /interval '48 hours'/);
  assert.match(sql, /verification_status = 'APPROVED' and f\.access_status = 'ACTIVE'/);
  assert.doesNotMatch(sql, /grant [^;]*to (anon|authenticated)/);
  const edge = read('supabase', 'functions', 'facility-registration', 'index.ts');
  for (const gate of ["allow('billing.view')", "allow('profile.edit')", "allow('services.edit')", "allow('staff.manage')", "allow('registration')"]) {
    assert.ok(edge.includes(gate), gate);
  }
  const accept = read('supabase', 'functions', 'accept-facility-staff-invitation', 'index.ts');
  assert.match(accept, /accept_facility_staff_invitation/);
  assert.doesNotMatch(accept, /radiology/);
  assert.match(read('supabase', 'config.toml'), /accept-facility-staff-invitation/);
  assert.match(read('app', 'staff', 'accept-facility', 'page.tsx'), /accept-facility-staff-invitation/);
  assert.doesNotMatch(read('supabase', 'functions', 'assign-role', 'index.ts'), /facility_staff/);
});

test('Phase 11: public facility directory is opt-in, approved-only and subscription-aware for clinics only', () => {
  const sql = code(read('supabase', 'migrations', '055_facility_public_directory.sql'));
  assert.match(sql, /directory_visible boolean not null default false/);
  assert.match(sql, /f\.verification_status = 'APPROVED' and f\.access_status = 'ACTIVE'/);
  assert.match(sql, /and f\.directory_visible/);
  assert.match(sql, /f\.facility_type <> 'clinic_private'\s+or exists/);
  assert.match(sql, /grant select on public\.public_facility_directory to anon, authenticated/);
  const view = sql.slice(sql.indexOf('create or replace view'), sql.indexOf('revoke all on public.public_facility_directory'));
  assert.doesNotMatch(view, /review_note|legal|reviewed_by|f\.owner_id as/);
  assert.match(sql, /not between 18 and 38 or p_longitude not between -9 and 12/);
  assert.match(sql, /status in \('declared', 'approved'\)/);
  const edge = read('supabase', 'functions', 'facility-registration', 'index.ts');
  assert.match(edge, /set-visibility/);
  assert.match(edge, /publish-logo/);
  const directory = read('app', 'directory', 'page.tsx');
  assert.match(directory, /public_facility_directory/);
  assert.match(directory, /\['hospital', 'المستشفيات'\]/);
  assert.match(read('app', 'components', 'facility-manage.tsx'), /navigator\.geolocation/);
});

test('Phase 12 security audit: every facility migration function is locked down', async () => {
  const { readdirSync } = await import('node:fs');
  const files = readdirSync(join(process.cwd(), 'supabase', 'migrations'))
    .filter((name) => /^0(4[6-9]|5\d)_/.test(name));
  assert.ok(files.length >= 10);
  // CREATE OR REPLACE keeps the privileges of the first definition, so one revoke per name is enough.
  const allSql = files.map((file) => code(read('supabase', 'migrations', file))).join('\n');
  for (const file of files) {
    const sql = code(read('supabase', 'migrations', file));
    const definitions = [...sql.matchAll(/create or replace function public\.(\w+)\(([\s\S]*?)\)\s*returns[\s\S]*?\$\$;/g)];
    for (const [block, name] of definitions) {
      assert.match(block, /set search_path = ''/, `${file}: ${name} must pin search_path`);
      if (/security definer/.test(block)) {
        const revoked = [...allSql.matchAll(/revoke all on function([\s\S]*?);/g)]
          .some(([statement]) => statement.includes(`public.${name}(`) && /from public, anon, authenticated/.test(statement));
        assert.ok(revoked, `${file}: ${name} must revoke public access`);
      }
    }
    assert.doesNotMatch(sql, /grant [^;]*\bon public\.(healthcare_facilities|facility_\w+)[^;]* to (anon|authenticated)/, `${file}: facility tables are service-role only`);
    assert.doesNotMatch(sql, /disable row level security/);
  }
});

test('Phase 12: facility pages are bilingual and responsive-safe', () => {
  for (const component of ['facility-home', 'facility-manage', 'facility-registration']) {
    const source = read('app', 'components', `${component}.tsx`);
    assert.match(source, /<FacilityLocaleToggle \/>/, component);
    assert.match(source, /dir=\{dir\}/, component);
    assert.doesNotMatch(source, /dir="rtl"/, component);
  }
  const i18n = read('lib', 'facility-i18n.tsx');
  assert.match(i18n, /facility-portal-locale/);
  // Never ship an empty French string.
  assert.doesNotMatch(i18n, /':\s*'',/);
  for (const component of ['facility-manage', 'facility-registration']) {
    assert.match(read('app', 'components', `${component}.tsx`), /sm:|md:/, `${component} has responsive breakpoints`);
  }
});

test('Phase 10b: account codes, notices to registered accounts only, global audit mirror', () => {
  const sql = code(read('supabase', 'migrations', '056_account_codes_notices_audit.sql'));
  assert.match(sql, /'DZR-'/);
  assert.match(sql, /'DZC-'/);
  assert.match(sql, /'DZH-'/);
  assert.match(sql, /status = 'ready'\s+and user_id <> sender\.owner_id/);
  assert.match(sql, /Recipient is not registered/);
  assert.match(sql, /sent_today >= 20/);
  assert.match(sql, /\^\(DZ\|DZL\|DZR\|DZC\|DZH\)-\[A-F0-9\]\{12\}\$/);
  for (const action of ['approve', 'reject', 'request_documents', 'suspend', 'reactivate', 'reopen', 'erased']) {
    assert.ok(sql.includes(`'facility.${action}'`) || action === 'erased', action);
  }
  assert.match(sql, /'account\.erased'/);
  assert.match(sql, /before insert|after insert on public\.facility_audit_logs/);
  assert.match(sql, /grant execute on function public\.get_my_account_notices\(\) to authenticated/);
  assert.doesNotMatch(sql, /grant [^;]*on public\.account_notices[^;]* to (anon|authenticated)/);
  const edge = read('supabase', 'functions', 'facility-registration', 'index.ts');
  assert.match(edge, /allow\('notice\.send'\)/);
  assert.match(read('app', 'components', 'copy-code.tsx'), /navigator\.clipboard\.writeText/);
  assert.match(read('app', 'account', 'page.tsx'), /CopyCode/);
  assert.match(read('app', 'components', 'facility-home.tsx'), /CopyCode/);
  assert.match(read('app', 'directory', 'page.tsx'), /FacilityLocaleToggle/);
});

test('clinic departments and doctors stay server-only and write-gated', () => {
  const sql = code(read('supabase', 'migrations', '058_clinic_departments_doctors.sql'));
  assert.match(sql, /revoke all on public\.clinic_departments, public\.clinic_doctor_profiles, public\.clinic_doctor_schedules\s+from public, anon, authenticated/);
  for (const name of ['clinic_save_department', 'clinic_save_doctor']) {
    const body = sql.slice(sql.indexOf(`function public.${name}(`));
    assert.match(body.slice(0, body.indexOf('$$;')), /clinic_context\(p_actor_id, true\)/);
  }
  assert.match(sql, /facility_type <> 'clinic_private'/);
  assert.match(sql, /p_write and not active/);
});

test('clinic patients and appointments stay server-only, private and double-booking safe', () => {
  const sql = code(read('supabase', 'migrations', '061_clinic_patients_appointments.sql'));
  assert.match(sql, /revoke all on public\.clinic_patients, public\.clinic_appointments from public, anon, authenticated/);
  assert.match(sql, /exclude using gist \(\s*doctor_user_id extensions\.gist_text_ops with =,\s*tstzrange\(starts_at, ends_at\) with &&/);
  assert.match(sql, /'medical_view', actor_role in \('technical_director', 'nurse'\) or own_member is not null/);
  for (const name of ['clinic_save_patient', 'clinic_save_appointment', 'clinic_set_appointment_status']) {
    const body = sql.slice(sql.indexOf(`function public.${name}(`));
    assert.match(body.slice(0, body.indexOf('$$;')), /has_access/);
  }
});

test('clinic consultations are written by the treating doctor only and lock when closed', () => {
  const sql = code(read('supabase', 'migrations', '062_clinic_consultations.sql'));
  assert.match(sql, /revoke all on public\.clinic_consultations from public, anon, authenticated/);
  const save = sql.slice(sql.indexOf('function public.clinic_save_consultation('));
  assert.match(save, /own_member is null/);
  assert.match(save, /has_access/);
  assert.match(save, /doctor_user_id = p_actor_id and status = 'open'/);
});

test('clinic finance keeps money tables private, blocks overpayment and limits the secretary', () => {
  const sql = code(read('supabase', 'migrations', '063_clinic_finance.sql'));
  assert.match(sql, /revoke all on public\.clinic_price_items, public\.clinic_invoices, public\.clinic_payments, public\.clinic_expenses\s+from public, anon, authenticated/);
  assert.match(sql, /actor_role in \('general_director', 'administrator', 'accountant'\)/);
  assert.match(sql, /not manage and p_action not in \('create_invoice', 'add_payment'\)/);
  assert.match(sql, /for update;[\s\S]*amount > invoice\.total_dzd - paid/);
  assert.match(sql, /has_access/);
  assert.doesNotMatch(sql, /delete from/);
});

test('clinic stock never goes negative and a nurse can only take stock out', () => {
  const sql = code(read('supabase', 'migrations', '064_clinic_inventory.sql'));
  assert.match(sql, /revoke all on public\.clinic_stock_items[^;]*from public, anon, authenticated/);
  assert.match(sql, /quantity integer not null default 0 check \(quantity between 0 and 1000000\)/);
  assert.match(sql, /not manage and coalesce\(change, 0\) >= 0/);
  assert.match(sql, /has_access/);
  assert.doesNotMatch(sql, /delete from/);
});

test('clinic billing compares against the stored clinic_private type', () => {
  const sql = code(read('supabase', 'migrations', '065_fix_clinic_trial_type.sql'));
  assert.match(sql, /replace\(pg_catalog\.pg_get_functiondef/);
  assert.match(sql, /f\.facility_type = 'clinic_private' and f\.verification_status = 'APPROVED'/);
  assert.match(sql, /not exists \(select 1 from public\.subscriptions/);
});

test('patient account links need consent and never carry medical data', () => {
  const sql = code(read('supabase', 'migrations', '066_clinic_patient_link.sql'));
  assert.match(sql, /status text not null default 'pending'/);
  assert.match(sql, /revoke all on public\.clinic_patient_links from public, anon, authenticated/);
  assert.match(sql, /l\.account_user_id = auth\.jwt\(\) ->> 'sub'/);
  assert.match(sql, /where l\.patient_id = p_patient_id and l\.status = 'active'/);
  assert.doesNotMatch(sql, /allergies|diagnosis|medical_history|chronic_conditions/);
});

test('clinic exam requests reach a provider only after the patient approves', () => {
  const sql = code(read('supabase', 'migrations', '067_clinic_exam_requests.sql'));
  assert.match(sql, /status text not null default 'pending_patient'/);
  assert.match(sql, /revoke all on public\.clinic_exam_requests from public, anon, authenticated/);
  assert.match(sql, /r\.status in \('requested', 'accepted'\)/);
  assert.match(sql, /consultation\.doctor_user_id <> p_actor_id/);
  assert.match(sql, /r\.account_user_id = auth\.jwt\(\) ->> 'sub'/);
});

test('appointment requests come from patient accounts and are handled by the front desk', () => {
  const sql = code(read('supabase', 'migrations', '068_clinic_booking_requests.sql'));
  assert.match(sql, /revoke all on public\.clinic_booking_requests from public, anon, authenticated/);
  assert.match(sql, /category::text = 'patient' and status = 'ready'/);
  assert.match(sql, /if not \(context->>'front_desk'\)::boolean/);
  assert.match(sql, /public\.clinic_save_appointment\(p_actor_id/);
});

test('hospital portal has its own shell, shows planned modules as non-clickable and never claims data it lacks', () => {
  const shell = read('app', 'components', 'hospital-shell.tsx');
  const dashboard = read('app', 'components', 'hospital-dashboard.tsx');
  assert.match(read('app', 'hospital', 'layout.tsx'), /HospitalShell/);
  assert.match(shell, /pathname === '\/hospital\/register'/);
  // Planned entries carry no href, so they cannot be opened.
  assert.match(shell, /\{ href: '\/hospital\/emergency', icon: 'emergency', label: 'الاستعجالات' \}/);
  assert.match(dashboard, /verification_status === 'APPROVED'/);
  assert.match(dashboard, /<FacilityHome kind="hospital" \/>/);
  for (const section of ['team', 'services', 'visibility', 'notices', 'profile']) {
    assert.match(read('app', 'hospital', section, 'page.tsx'), new RegExp(`kind="hospital" section="${section}"`));
  }
});

test('the clinic owner can send notices and the portal explains who reads medical records', () => {
  const fn = read('supabase', 'functions', 'facility-registration', 'index.ts');
  assert.match(fn, /'registration', 'notice\.send'\]/);
  assert.match(fn, /includes\('consultation'\)/);
});

test('a doctor keeps private patient files and own appointments that no other account can read', () => {
  const sql = code(read('supabase', 'migrations', '069_doctor_own_patients.sql'));
  assert.match(sql, /revoke all on public\.doctor_own_patients, public\.doctor_own_appointments from public, anon, authenticated/);
  assert.match(sql, /auth\.jwt\(\) ->> 'app_role' is distinct from 'doctor'/);
  assert.match(sql, /where id = p_id and doctor_id = actor/);
  assert.match(sql, /errcode = '23P01'/);
  assert.doesNotMatch(sql, /grant execute on function public\.doctor_own_actor/);
  const page = read('app', 'doctor', 'share', 'page.tsx');
  assert.match(page, /tab === 'mypatients' && <DoctorOwnPatients \/>/);
  assert.match(page, /tab === 'myappointments' && <DoctorOwnAppointments \/>/);
});

test('linking a doctor file to a patient account needs the patient to accept and shows no medical data', () => {
  const sql = code(read('supabase', 'migrations', '070_doctor_patient_link.sql'));
  assert.match(sql, /\^DZ-\[A-F0-9\]\{12\}\$/);
  assert.match(sql, /link_status in \('pending', 'active'\)/);
  assert.match(sql, /errcode = 'CL005'/);
  // The patient view lists times and status only.
  const view = sql.slice(sql.indexOf('function public.get_my_doctor_links'), sql.indexOf('function public.respond_my_doctor_link'));
  assert.doesNotMatch(view, /reason|allergies|medical_history|notes/);
  assert.match(sql, /o\.link_account_id = auth\.jwt\(\) ->> 'sub'/);
});

test('hospital wards, rooms and beds are service-role only and gated by hospital role and approval', () => {
  const sql = code(read('supabase', 'migrations', '071_hospital_wards_beds.sql'));
  for (const table of ['hospital_wards', 'hospital_rooms', 'hospital_beds']) {
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`));
  }
  assert.match(sql, /revoke all on public\.hospital_wards, public\.hospital_rooms, public\.hospital_beds from public, anon, authenticated/);
  assert.doesNotMatch(sql, /grant execute on function public\.hospital_[a-z_]+\([^)]*\) to (anon|authenticated)/);
  assert.match(sql, /'APPROVED'/);
  const fn = read('supabase', 'functions', 'facility-registration', 'index.ts');
  assert.match(fn, /hospital_get_structure/);
  assert.match(fn, /hospital_set_bed_status/);
  assert.match(read('app', 'hospital', 'wards', 'page.tsx'), /mode="structure"/);
  assert.match(read('app', 'hospital', 'beds', 'page.tsx'), /mode="board"/);
  assert.match(read('app', 'components', 'hospital-shell.tsx'), /href: '\/hospital\/beds'/);
});

test('hospital admissions are service-role only, drive bed status and block manual flips of occupied beds', () => {
  const sql = code(read('supabase', 'migrations', '072_hospital_admissions.sql'));
  assert.match(sql, /alter table public\.hospital_admissions enable row level security/);
  assert.match(sql, /revoke all on public\.hospital_admissions from public, anon, authenticated/);
  assert.match(sql, /create unique index hospital_admissions_one_per_bed[\s\S]*where status = 'admitted'/);
  assert.match(sql, /errcode = 'CL009'/);
  assert.doesNotMatch(sql, /to (anon|authenticated)\s*;/);
  assert.match(read('supabase', 'functions', 'facility-registration', 'index.ts'), /hospital_discharge_admission/);
  assert.match(read('app', 'components', 'hospital-shell.tsx'), /href: '\/hospital\/admissions'/);
});

test('hospital emergency queue is service-role only and can turn a case into an admission', () => {
  const sql = code(read('supabase', 'migrations', '073_hospital_emergency.sql'));
  assert.match(sql, /alter table public\.hospital_emergency_cases enable row level security/);
  assert.match(sql, /revoke all on public\.hospital_emergency_cases from public, anon, authenticated/);
  assert.match(sql, /triage_level between 1 and 5/);
  assert.match(sql, /public\.hospital_admit\(/);
  assert.doesNotMatch(sql, /to (anon|authenticated)\s*;/);
  assert.match(read('supabase', 'functions', 'facility-registration', 'index.ts'), /hospital_er_admit/);
  assert.match(read('app', 'components', 'hospital-shell.tsx'), /href: '\/hospital\/emergency'/);
});

test('hospital theatres are service-role only and refuse overlapping surgeries', () => {
  const sql = code(read('supabase', 'migrations', '074_hospital_theatres.sql'));
  assert.match(sql, /alter table public\.hospital_surgeries enable row level security/);
  assert.match(sql, /revoke all on public\.hospital_theatres, public\.hospital_surgeries from public, anon, authenticated/);
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.match(sql, /errcode = '23P01'/);
  assert.doesNotMatch(sql, /to (anon|authenticated)\s*;/);
  assert.match(read('supabase', 'functions', 'facility-registration', 'index.ts'), /hospital_or_schedule/);
  assert.match(read('app', 'components', 'hospital-shell.tsx'), /href: '\/hospital\/theatres'/);
});

test('hospital reports are read-only, manager-only and need no new table', () => {
  const sql = code(read('supabase', 'migrations', '075_hospital_reports.sql'));
  assert.doesNotMatch(sql, /create table/);
  assert.doesNotMatch(sql, /\b(insert into|update public|delete from)\b/);
  assert.match(sql, /hospital_context\(p_actor_id, true\)/);
  assert.match(sql, /revoke all on function public\.hospital_report\(text, integer\) from public, anon, authenticated/);
  assert.match(read('supabase', 'functions', 'facility-registration', 'index.ts'), /hospital_report/);
  assert.match(read('app', 'components', 'hospital-shell.tsx'), /href: '\/hospital\/reports'/);
});

test('hospital shifts are service-role only, written by managers and limited to active members of the hospital', () => {
  const sql = code(read('supabase', 'migrations', '076_hospital_shifts.sql'));
  assert.match(sql, /alter table public\.hospital_shifts enable row level security/);
  assert.match(sql, /revoke all on public\.hospital_shifts from public, anon, authenticated/);
  assert.match(sql, /unique \(member_id, shift_date, kind\)/);
  assert.match(sql, /hospital_context\(p_actor_id, true\)->>'facility_id'\)::uuid;\s*new_id/);
  assert.match(sql, /status = 'active'/);
  assert.doesNotMatch(sql, /to (anon|authenticated)\s*;/);
  assert.match(read('supabase', 'functions', 'facility-registration', 'index.ts'), /hospital_shift_save/);
  assert.match(read('app', 'components', 'hospital-shell.tsx'), /href: '\/hospital\/shifts'/);
});

test('hospital stock never goes negative, logs every movement and is service-role only', () => {
  const sql = code(read('supabase', 'migrations', '077_hospital_stock.sql'));
  assert.match(sql, /quantity integer not null default 0 check \(quantity >= 0\)/);
  assert.match(sql, /revoke all on public\.hospital_stock_items, public\.hospital_stock_moves from public, anon, authenticated/);
  assert.match(sql, /for update;/);
  assert.match(sql, /errcode = 'CL011'/);
  assert.match(sql, /insert into public\.hospital_stock_moves/);
  assert.doesNotMatch(sql, /to (anon|authenticated)\s*;/);
  assert.match(read('supabase', 'functions', 'facility-registration', 'index.ts'), /hospital_stock_move/);
  assert.match(read('app', 'components', 'hospital-shell.tsx'), /href: '\/hospital\/stock'/);
});

test('hospital invoices cap payments at the balance, keep lines fixed and restrict billing to finance roles', () => {
  const sql = code(read('supabase', 'migrations', '078_hospital_invoices.sql'));
  assert.match(sql, /alter table public\.hospital_invoices enable row level security/);
  assert.match(sql, /revoke all on public\.hospital_invoices, public\.hospital_invoice_lines, public\.hospital_invoice_payments from public, anon, authenticated/);
  assert.match(sql, /check \(paid <= total\)/);
  assert.match(sql, /errcode = 'CL012'/);
  assert.match(sql, /'accountant', 'medical_secretary'/);
  assert.match(sql, /for update;/);
  assert.doesNotMatch(sql, /update public\.hospital_invoice_lines|delete from public\.hospital_invoice_lines/);
  assert.doesNotMatch(sql, /to (anon|authenticated)\s*;/);
  assert.match(read('supabase', 'functions', 'facility-registration', 'index.ts'), /hospital_invoice_pay/);
  assert.match(read('app', 'components', 'hospital-shell.tsx'), /href: '\/hospital\/invoices'/);
  assert.match(read('app', 'components', 'hospital-dashboard.tsx'), /href: '\/hospital\/invoices'/);
});

test('review triage only flags requests, never decides them, and stays service-role only', () => {
  const sql = code(read('supabase', 'migrations', '079_review_triage.sql'));
  assert.match(sql, /alter table public\.review_triage_flags enable row level security/);
  assert.match(sql, /revoke all on public\.review_triage_flags from public, anon, authenticated/);
  assert.match(sql, /revoke all on function public\.run_review_triage\(\) from public, anon, authenticated/);
  assert.doesNotMatch(sql, /update public\.(verification_submissions|manual_payment_submissions|profiles|payment_attempts)/);
  assert.doesNotMatch(sql, /insert into public\.subscriptions|admin_review_verification|review_manual_payment\(/);
  assert.doesNotMatch(sql, /to (anon|authenticated)\s*;/);
  const edge = read('supabase', 'functions', 'admin-operations', 'index.ts');
  assert.match(edge, /run_review_triage/);
  assert.match(read('app', 'admin', 'triage.tsx'), /لا يتحقق من صحة الوثيقة/);
});

test('medicine catalogue is read-only for signed-in users and searched with escaped patterns', () => {
  const sql = code(read('supabase', 'migrations', '080_medicines_catalogue.sql'));
  assert.match(sql, /alter table public\.medicines enable row level security/);
  assert.match(sql, /grant select on public\.medicines to authenticated/);
  assert.doesNotMatch(sql, /grant (all|insert|update|delete)[^;]*on public\.medicines to authenticated/);
  assert.match(sql, /escape '\\'/);
  assert.match(sql, /least\(greatest\(coalesce\(p_limit, 8\), 1\), 15\)/);
  const page = read('app', 'doctor', 'share', 'page.tsx');
  assert.match(page, /search_medicines/);
  assert.match(page, /doctor-medicine-hints/);
  assert.match(read('scripts', 'medicines-to-sql.mjs'), /on conflict do nothing/);
});

test('medicine catalogue learns only drug names from doctor prescriptions and hides single-doctor spellings', () => {
  const sql = code(read('supabase', 'migrations', '081_medicines_learn_from_prescriptions.sql'));
  assert.match(sql, /after insert on public\.patient_medications/);
  assert.match(sql, /when \(new\.source = 'doctor'\)/);
  assert.match(sql, /perform public\.learn_medicine\(new\.name, new\.prescribed_by, 1\)/);
  assert.doesNotMatch(sql, /new\.(dosage|instructions|patient_id)/);
  assert.match(sql, /source = 'import' or doctors_count >= 2/);
  assert.match(sql, /exception when others then/);
  assert.match(sql, /alter table public\.medicine_usage|revoke all on public\.medicine_usage from public, anon, authenticated/);
  assert.match(sql, /revoke all on function public\.learn_medicine\(text, text, integer\) from public, anon, authenticated/);
  assert.doesNotMatch(sql, /grant [^;]*on public\.medicine_usage to (anon|authenticated)/);
});

test('commune list covers every wilaya and sign-up validates the commune against its wilaya', () => {
  const data = JSON.parse(read('public', 'data', 'communes.json'));
  const wilayas = [...read('lib', 'wilayas.ts').matchAll(/'([^']+)'/g)].map((match) => match[1]);
  assert.equal(Object.keys(data).length, 58);
  assert.deepEqual(Object.keys(data).sort(), [...wilayas].sort());
  assert.ok(Object.values(data).every((list) => Array.isArray(list) && list.length > 0));
  assert.equal(Object.values(data).flat().length, 1541);
  const sql = code(read('supabase', 'migrations', '082_algerian_communes.sql'));
  assert.match(sql, /alter table public\.algerian_communes enable row level security/);
  assert.match(sql, /revoke all on public\.algerian_communes from public, anon, authenticated/);
  assert.doesNotMatch(sql, /to (anon|authenticated)\s*;/);
  assert.match(sql, /before update of wilaya on public\.profiles/);
  const role = read('supabase', 'functions', 'assign-role', 'index.ts');
  assert.match(role, /from\('algerian_communes'\)/);
  const auth = read('app', 'auth', 'page.tsx');
  assert.equal((auth.match(/<CommuneSelect /g) ?? []).length, 2);
  assert.match(auth, /commune: wilaya && commune \? commune : null/);
  assert.match(read('app', 'components', 'facility-registration.tsx'), /<CommuneSelect /);
});

test('sign-up sends the email verification link without blocking and platform emails never throw', () => {
  const auth = read('app', 'auth', 'page.tsx');
  assert.match(auth, /await sendEmailVerificationLink\(user\)\.catch\(\(\) => undefined\)/);
  const email = read('supabase', 'functions', '_shared', 'email.ts');
  assert.match(email, /RESEND_API_KEY/);
  assert.doesNotMatch(email, /re_[A-Za-z0-9]{10,}/);
  assert.match(email, /return false/);
  const admin = read('supabase', 'functions', 'admin-operations', 'index.ts');
  assert.match(admin, /notifyDecisionByEmail\(/);
  assert.doesNotMatch(admin, /review_reason[^\n]*sendEmail|sendEmail[^\n]*reason/);
});

test('radiology verification picks the commune from its wilaya and facility decisions are emailed generically', () => {
  const page = read('app', 'verification', 'page.tsx');
  assert.match(page, /useCommuneOptions\(centerWilaya, commune\)/);
  assert.doesNotMatch(page, /id="center-commune" value=\{commune\} onChange=\{\(event\) => setCommune\(event\.target\.value\)\} maxLength/);
  const admin = read('supabase', 'functions', 'admin-operations', 'index.ts');
  assert.match(admin, /facilityDecisionEmails\[String\(body\.decision\)\]/);
  assert.doesNotMatch(admin, /notifyDecisionByEmail\([^)]*body\.note/);
});

test('email reminders are opt-in, generic and de-duplicated', () => {
  const sql = code(read('supabase', 'migrations', '083_email_reminders.sql'));
  assert.match(sql, /email_enabled boolean not null default false/);
  assert.match(sql, /revoke all on public\.reminder_email_preferences from public, anon, authenticated/);
  assert.match(sql, /revoke all on public\.appointment_reminder_deliveries from public, anon, authenticated/);
  assert.match(sql, /primary key \(appointment_id, starts_at, channel\)/);
  assert.doesNotMatch(sql, /to (anon|authenticated)\s*;/);
  const dispatch = read('supabase', 'functions', 'dispatch-medication-reminders', 'index.ts');
  assert.match(dispatch, /eq\('email_enabled', true\)/);
  assert.match(dispatch, /eq\('reminder_requested', true\)/);
  assert.match(dispatch, /emailedThisSlot/);
  assert.doesNotMatch(dispatch, /sendEmail\([^)]*(medication\.name|dosage|reason|doctor)/);
  assert.doesNotMatch(dispatch, /requiredEnv\('VAPID/);
  const reminders = read('supabase', 'functions', 'medication-reminders', 'index.ts');
  assert.match(reminders, /action === 'email-set'/);
  assert.match(read('app', 'medical-file', 'medication-workspace.tsx'), /أوافق وأفعّل تذكيرات البريد/);
});

test('reminder scheduling keeps its URL and secret in Vault and runs only for trusted roles', () => {
  const raw = read('supabase', 'migrations', '084_schedule_reminder_dispatch.sql');
  const sql = code(raw);
  assert.match(sql, /vault\.decrypted_secrets where name = 'reminder_dispatch_secret'/);
  assert.match(sql, /if target_url is null or shared_secret is null then\s+return;/);
  assert.match(sql, /revoke all on function public\.dispatch_reminders\(\) from public, anon, authenticated/);
  assert.match(sql, /'\* \* \* \* \*'/);
  assert.doesNotMatch(sql, /supabase\.co\/functions/);
  assert.doesNotMatch(sql, /x-reminder-secret['"]?\s*,\s*'[^']{8,}'/);
});
