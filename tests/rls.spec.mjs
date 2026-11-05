import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (...path) => readFileSync(join(process.cwd(), ...path), 'utf8');
const sql = read('supabase', 'migrations', '001_phase1_auth.sql');
const profileReadAccessMigration = read('supabase', 'migrations', '005_restore_profile_read_access.sql');
const medicalRecordsSql = read('supabase', 'migrations', '002_phase2_medical_records.sql');
const roleFunction = read('supabase', 'functions', 'assign-role', 'index.ts');
const claimSyncFunction = read('supabase', 'functions', 'sync-profile-claims', 'index.ts');
const firebaseLibrary = read('lib', 'firebase.ts');
const supabaseClient = read('lib', 'supabase.ts');
const profileClaimsSyncClient = read('lib', 'sync-profile-claims.ts');
const downloadHelper = read('lib', 'phase2-download.ts');
const authPage = read('app', 'auth', 'page.tsx');
const adminMigration = read('supabase', 'migrations', '003_admin_operations.sql');
const adminFunction = read('supabase', 'functions', 'admin-operations', 'index.ts');
const adminPage = read('app', 'admin', 'AdminConsole.tsx');
const adminRoute = read('app', 'admin', 'page.tsx');
const adminLoginRoute = read('app', 'admin', 'login', 'page.tsx');
const verificationPage = read('app', 'verification', 'page.tsx');
const billingMigration = read('supabase', 'migrations', '004_billing_content_reports.sql');
const manualPaymentMigration = read('supabase', 'migrations', '008_manual_subscription_payments.sql');
const publicPlanReadMigration = read('supabase', 'migrations', '009_public_plan_enabled_read.sql');
const professionalPlansMigration = read('supabase', 'migrations', '010_professional_subscription_plans.sql');
const manualSubscriptionGrantsMigration = read('supabase', 'migrations', '011_admin_manual_subscription_grants.sql');
const subscriptionStatusFunction = read('supabase', 'functions', 'subscription-status', 'index.ts');
const manualTransferFunction = read('supabase', 'functions', 'manual-transfer', 'index.ts');
const adminOperationsUi = read('app', 'admin', 'operations.tsx');
const publicPlansPage = read('app', 'plans', 'page.tsx');
const directoryPage = read('app', 'directory', 'page.tsx');
const patientMedicationSql = read('supabase', 'migrations', '006_patient_medications_reminders.sql');
const patientMedicalDataFunction = read('supabase', 'functions', 'patient-medical-data', 'index.ts');
const doctorPrescriptionFunction = read('supabase', 'functions', 'doctor-prescription', 'index.ts');
const patientDocumentsFunction = read('supabase', 'functions', 'patient-documents', 'index.ts');
const medicationReminderFunction = read('supabase', 'functions', 'medication-reminders', 'index.ts');
const dispatchMedicationRemindersFunction = read('supabase', 'functions', 'dispatch-medication-reminders', 'index.ts');
const medicationWorkspace = read('app', 'medical-file', 'medication-workspace.tsx');
const medicalFilePage = read('app', 'medical-file', 'page.tsx');
const phase2Ui = read('app', 'phase2-ui.tsx');
const doctorSharePage = read('app', 'doctor', 'share', 'page.tsx');
const serviceWorker = read('public', 'sw.js');
const pharmacyMigration = read('supabase', 'migrations', '007_pharmacy_operations.sql');
const pharmacyFunction = read('supabase', 'functions', 'pharmacy-operations', 'index.ts');
const pharmacyDashboard = read('app', 'pharmacy', 'page.tsx');
const pharmacyOrderPage = read('app', 'pharmacy', 'order', 'page.tsx');

test("profile identity uses the Firebase subject as text and RLS scopes reads by JWT subject", () => {
  assert.match(sql, /user_id\s+text\s+primary key/i);
  assert.match(sql, /user_id\s*=\s*\(auth\.jwt\(\)\s*->>\s*'sub'\)/i);
  assert.doesNotMatch(sql, /user_id\s+uuid/i);
});

test("client cannot write profiles and provisioning is service-role only", () => {
  assert.match(sql, /revoke all on table public\.profiles from public, anon, authenticated/i);
  assert.match(sql, /revoke all on function public\.provision_profile[\s\S]*?from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.provision_profile[\s\S]*?to service_role/i);
  assert.doesNotMatch(sql, /\bold\./i);
  assert.match(sql, /auth\.role\(\)\s+is distinct from 'service_role'/i);
  assert.match(sql, /insert into public\.profiles/i);
  assert.doesNotMatch(sql, /on conflict/i);
});

test("authenticated users regain profile read permission without expanding write access", () => {
  assert.match(profileReadAccessMigration, /grant select on table public\.profiles to authenticated/i);
  assert.doesNotMatch(profileReadAccessMigration, /grant\s+(?:all|insert|update|delete)\b/i);
  assert.doesNotMatch(profileReadAccessMigration, /to\s+(?:public|anon)\b/i);
  assert.match(sql, /create policy "Users can read their own profile"[\s\S]*?using \(user_id = \(auth\.jwt\(\) ->> 'sub'\)\)/i);
});

test("only public account categories can be provisioned and consent is recorded", () => {
  assert.match(sql, /patient.*doctor.*lab.*pharmacy/i);
  assert.doesNotMatch(sql, /\badmin\b/i);
  assert.match(sql, /consent_at timestamptz not null/i);
  assert.match(sql, /consent_version text not null/i);
});

test("Edge Function verifies a recent Firebase token and preserves existing custom claims", () => {
  assert.match(roleFunction, /verifyIdToken\(token, true\)/);
  assert.match(roleFunction, /decoded\.auth_time/);
  assert.match(roleFunction, /decoded\.uid/);
  assert.match(roleFunction, /firebaseUser\.customClaims/);
  assert.match(roleFunction, /\.\.\.previousClaims/);
  assert.match(roleFunction, /role:\s*'authenticated'/);
  assert.match(roleFunction, /allowedRoles/);
  assert.match(roleFunction, /provision_profile/);
  assert.match(roleFunction, /setCustomUserClaims/);
});

test("Supabase uses Firebase ID tokens without fabricating a Supabase session", () => {
  assert.match(supabaseClient, /accessToken:\s*async\s*\(\)\s*=>/);
  assert.match(supabaseClient, /user\.getIdToken\(\)/);
  assert.doesNotMatch(supabaseClient, /setSession/);
  assert.match(supabaseClient, /typeof window === 'undefined'/);
  assert.match(supabaseClient, /if \(!supabaseClient\)\s*\{\s*supabaseClient = createSupabaseClient/);
});

test("registration and sign-in use distinct Firebase email/password operations", () => {
  assert.match(authPage, /mode === 'register'\s*\?\s*await registerWithEmail/);
  assert.match(authPage, /:\s*await signInWithEmailPassword/);
  assert.match(authPage, /verifyExistingProfile/);
  assert.match(authPage, /useRouter/);
  assert.match(authPage, /if \(destination\) router\.replace\(destination\)/);
  assert.match(authPage, /category === 'patient'\) return '\/medical-file'/);
  assert.match(authPage, /category === 'doctor'\) return '\/doctor\/share'/);
  assert.match(authPage, /category === 'lab'\) return '\/lab'/);
  assert.match(authPage, /status === 'pending'\) return '\/verification'/);
  assert.match(authPage, /status === 'blocked'\) return null/);
  assert.match(authPage, /consent_version:\s*CONSENT_VERSION/);
  assert.match(authPage, /getIdTokenResult\(true\)/);
  assert.match(authPage, /refreshedToken\.claims\.app_role !== category/);
});

test("sign-in repairs Firebase claims from the server-owned profile before the RLS profile read", () => {
  assert.match(claimSyncFunction, /auth\.verifyIdToken\(token, true\)/);
  assert.match(claimSyncFunction, /\.from\('profiles'\)[\s\S]*?\.select\('category, app_role'\)[\s\S]*?\.eq\('user_id', decoded\.uid\)/);
  assert.match(claimSyncFunction, /profile\.app_role !== profile\.category/);
  assert.match(claimSyncFunction, /role:\s*'authenticated',\s*app_role:\s*profile\.category/);
  assert.doesNotMatch(claimSyncFunction, /body\.app_role|body\.category/);
  assert.match(profileClaimsSyncClient, /functions\/v1\/sync-profile-claims/);
  assert.match(profileClaimsSyncClient, /'x-firebase-token':\s*await user\.getIdToken\(true\)/);
  assert.match(profileClaimsSyncClient, /await user\.getIdTokenResult\(true\)/);
  assert.match(profileClaimsSyncClient, /refreshedToken\.claims\.role !== 'authenticated'/);
  assert.match(profileClaimsSyncClient, /refreshedToken\.claims\.app_role !== result\.app_role/);
  assert.match(profileClaimsSyncClient, /response\.status === 404\) throw new MissingProfileError/);
  assert.match(profileClaimsSyncClient, /إنشاء حساب جديد لن يصلح هذا الربط/);
  assert.doesNotMatch(profileClaimsSyncClient, /أكمل إنشاء الملف أو تواصل مع الدعم/);
  assert.doesNotMatch(profileClaimsSyncClient, /body:\s*\{\s*app_role|body:\s*\{\s*category/);
  assert.match(claimSyncFunction, /request\.headers\.get\('x-firebase-token'\)/);
  assert.match(profileClaimsSyncClient, /apikey:\s*supabaseAnonKey/);
  assert.match(authPage, /await syncProfileClaims\(user\);[\s\S]*?\.from\('profiles'\)/);
  assert.match(read('app', 'phase2-ui.tsx'), /await syncProfileClaims\(nextUser, requiredRole\);[\s\S]*?\.from\('profiles'\)/);
  assert.match(authPage, /تعذر التحقق من ملف الحساب الآن/);
  assert.match(read('app', 'phase2-ui.tsx'), /تعذر التحقق من ملف الحساب الآن/);
  assert.match(read('supabase', 'config.toml'), /\[functions\.sync-profile-claims\]\s+verify_jwt = false/);
});

test('patient workspace offers retry, private orientation, accessible trends, and section navigation', () => {
  assert.match(medicalFilePage, /onClick=\{auth\.retry\}/);
  assert.match(medicalFilePage, /مرحباً، \{auth\.profile\.full_name\}/);
  assert.match(medicalFilePage, /#measurements/);
  assert.match(medicalFilePage, /#medications/);
  assert.match(medicalFilePage, /#documents/);
  assert.match(medicationWorkspace, /id="measurements"/);
  assert.match(medicationWorkspace, /id="medications"/);
  assert.match(medicationWorkspace, /id="documents"/);
  assert.match(medicationWorkspace, /أحدث \{rows\.length\} قراءات/);
  assert.match(medicationWorkspace, /dateTime=\{row\.measured_at\}/);
  assert.doesNotMatch(medicationWorkspace, /role="img" aria-label=\{`مخطط وصفي/);
});

test("email sign-in offers Firebase password reset without disclosing whether an account exists", () => {
  assert.match(firebaseLibrary, /sendPasswordResetEmail\(auth, email\)/);
  assert.match(authPage, /mode === 'login' && \(\s*<button[\s\S]*?onClick=\{handlePasswordReset\}/);
  assert.match(authPage, /إذا كان هذا البريد مسجلاً، فستصلك رسالة تحتوي على رابط آمن/);
});

test('patient profile recovery offers accurate actions and explains the medical sharing code', () => {
  assert.match(phase2Ui, /if \(!data\) \{[\s\S]*?setProfileMissing\(true\)/);
  assert.match(medicalFilePage, /onClick=\{handleRecoverySignOut\}/);
  assert.match(medicalFilePage, /signOutCurrentUser/);
  assert.match(medicalFilePage, /إنشاء حساب جديد لن يصلح هذا الربط/);
  assert.doesNotMatch(medicalFilePage, /تواصل مع الدعم|href="\/auth\?mode=register"/);
  assert.match(medicalFilePage, /رمز مشاركة النتائج يمنح الطبيب المحدد وصولاً مؤقتاً/);
  assert.match(authPage, /new URLSearchParams\(window\.location\.search\)\.get\('mode'\)/);
});

test('existing email registration error is translated and offers login without clearing the email', () => {
  assert.match(authPage, /code === 'auth\/email-already-in-use'/);
  assert.match(authPage, /هذا البريد الإلكتروني مسجّل مسبقاً/);
  assert.match(authPage, /action: 'login'/);
  assert.match(authPage, /onAction=\{\(\) => changeMode\('login'\)\}/);
  assert.match(authPage, /setMode\(nextMode\);[\s\S]*?setMessage\(null\)/);
  assert.doesNotMatch(authPage, /setEmail\(''\)/);
});

test("the conflicting Next role-assignment API route is removed", () => {
  assert.equal(existsSync(join(process.cwd(), 'app', 'api', 'assign-role', 'route.ts')), false);
});

test('medical record tables enable RLS and do not grant direct authenticated result inserts', () => {
  for (const table of ['patient_lab_links', 'lab_results', 'share_codes', 'access_log', 'share_lookup_limits', 'lab_upload_limits']) {
    assert.match(medicalRecordsSql, new RegExp(`create table public\\.${table}\\b`, 'i'));
    assert.match(medicalRecordsSql, new RegExp(`alter table public\\.${table} enable row level security`, 'i'));
  }
  assert.match(
    medicalRecordsSql,
    /revoke all on public\.patient_lab_links, public\.lab_results, public\.share_codes,[\s\S]*?from public, anon, authenticated/i,
  );
  assert.doesNotMatch(medicalRecordsSql, /grant insert[\s\S]*?to authenticated/i);
  assert.match(medicalRecordsSql, /create policy "Patients can read their own lab results"/i);
  assert.doesNotMatch(medicalRecordsSql, /create policy[^;]*doctor[^;]*on public\.lab_results/i);
  assert.match(medicalRecordsSql, /create or replace function public\.claim_lab_upload_slot/i);
  assert.match(medicalRecordsSql, /return upload_count <= 20/i);
});

test('lab access requires explicit patient linkage and verified lab status', () => {
  assert.match(medicalRecordsSql, /encode\(extensions\.gen_random_bytes\(8\), 'hex'\)/i);
  assert.match(medicalRecordsSql, /create or replace function public\.connect_patient_to_lab/i);
  assert.match(medicalRecordsSql, /p\.professional_code = upper\(trim\(p_lab_code\)\)[\s\S]*?p\.category = 'lab'[\s\S]*?p\.status = 'ready'/i);
  assert.match(medicalRecordsSql, /p_lab_code is null/);
  assert.match(medicalRecordsSql, /create or replace function public\.find_linked_patient/i);
  assert.match(medicalRecordsSql, /create or replace function public\.create_lab_result_if_consented/i);
  assert.match(medicalRecordsSql, /create_lab_result_if_consented[\s\S]*?consent_status = 'active'/i);
  assert.match(medicalRecordsSql, /create or replace function public\.revoke_patient_lab_access/i);
  assert.match(medicalRecordsSql, /l\.consent_status = 'active'/i);
  assert.match(medicalRecordsSql, /p\.status = 'ready'/i);
});

test('share codes are hashed, bounded, revocable, rate limited, and audited on access', () => {
  assert.match(medicalRecordsSql, /code_hash text not null unique check \(code_hash ~ '\^\[a-f0-9\]\{64\}\$'\)/i);
  assert.match(medicalRecordsSql, /p_expires_at > now\(\) \+ interval '7 days'/i);
  assert.match(medicalRecordsSql, /create or replace function public\.resolve_patient_share_code/i);
  assert.match(medicalRecordsSql, /attempt_count > 10/i);
  assert.match(medicalRecordsSql, /if attempt_count > 10 then\s+return;/i);
  assert.match(medicalRecordsSql, /insert into public\.access_log \(result_id, patient_id, viewer_id, viewer_role\)/i);
  assert.match(medicalRecordsSql, /has_file boolean/i);
  assert.match(medicalRecordsSql, /visibility = 'visible'/i);
});

test('medical files use SHA-256 metadata and a private PDF-only storage bucket', () => {
  assert.match(medicalRecordsSql, /file_sha256 ~ '\^\[a-f0-9\]\{64\}\$'/i);
  assert.match(medicalRecordsSql, /values \('medical-results', 'medical-results', false, 15728640, array\['application\/pdf'\]\)/i);
  const uploadFn = read('supabase', 'functions', 'upload-lab-result', 'index.ts');
  const downloadFn = read('supabase', 'functions', 'download-lab-result', 'index.ts');
  assert.match(uploadFn, /authorizeRequest/);
  assert.ok(uploadFn.indexOf("supabase.rpc('claim_lab_upload_slot'") < uploadFn.indexOf('request.formData()'));
  const platformHelper = read('supabase', 'functions', '_shared', 'platform.ts');
  assert.match(platformHelper, /verifyIdToken\(token, true\)/);
  assert.match(platformHelper, /decoded\.role !== 'authenticated'/);
  assert.match(platformHelper, /new Response\('تعذر التحقق من جلسة Firebase\. سجّل الدخول مجدداً\.', \{ status: 401 \}\)/);
  assert.match(platformHelper, /createClient\(requiredEnv\('SUPABASE_URL'\), requiredEnv\('SUPABASE_ANON_KEY'\), \{[\s\S]*accessToken: async \(\) => token/);
  assert.match(downloadFn, /userSupabase\.rpc\('resolve_patient_share_code'/);
  assert.match(uploadFn, /crypto\.subtle\.digest\('SHA-256'/);
  assert.match(uploadFn, /patient_lab_links/);
  assert.match(uploadFn, /supabase\.rpc\('create_lab_result_if_consented'/);
  assert.doesNotMatch(uploadFn, /\.from\('lab_results'\)\s*\.insert/);
  assert.match(downloadFn, /createSignedUrl\(result\.file_path, signedUrlLifetimeSeconds/);
  assert.match(downloadFn, /viewer\.status !== 'ready'/);
  assert.match(downloadFn, /actualHash !== result\.file_sha256/);
  assert.match(downloadFn, /resolve_patient_share_code/);
  assert.match(downloadFn, /code\.replace\(\/\[\\s-\]\/g, ''\)\.toUpperCase\(\)/);
  assert.match(downloadFn, /\^\[A-F0-9\]\{32\}\$/);
  assert.match(downloadHelper, /data\.signed_url/);
  assert.match(downloadHelper, /parsedUrl\.origin !== new URL\(supabaseUrl\)\.origin/);
  assert.match(downloadHelper, /actualHash !== expectedHash/);
  assert.match(read('supabase', 'config.toml'), /\[functions\.upload-lab-result\]\s+verify_jwt = false/);
  assert.match(read('supabase', 'config.toml'), /\[functions\.download-lab-result\]\s+verify_jwt = false/);
  assert.match(medicalRecordsSql, /alter publication supabase_realtime add table public\.lab_results/i);
});

test('verification documents and administrative records are private and service-role managed', () => {
  for (const table of ['verification_submissions', 'admin_audit_log', 'admin_user_blocks']) {
    assert.match(adminMigration, new RegExp(`create table public\\.${table}\\b`, 'i'));
    assert.match(adminMigration, new RegExp(`alter table public\\.${table} enable row level security`, 'i'));
  }
  assert.match(adminMigration, /values\s*\(\s*'verification-documents',\s+'verification-documents',\s+false/i);
  assert.match(adminMigration, /grant all on public\.verification_submissions, public\.admin_audit_log, public\.admin_user_blocks\s+to service_role/i);
  assert.match(adminMigration, /grant select \(\s*user_id, category, status, review_reason, submitted_at, reviewed_at\s*\) on public\.verification_submissions to authenticated/i);
  assert.match(adminMigration, /Applicants can read their verification status[\s\S]*?user_id = \(auth\.jwt\(\) ->> 'sub'\)/i);
  assert.doesNotMatch(adminMigration, /create policy[^;]*admin[^;]*on public\.lab_results/i);
  assert.doesNotMatch(adminMigration, /grant[^;]*on public\.lab_results[^;]*admin/i);
});

test('professional verification status is server-loaded without blocking document submission or exposing document paths', () => {
  const statusHandler = adminFunction.slice(
    adminFunction.indexOf('async function verificationStatus'),
    adminFunction.indexOf('function validDocument'),
  );
  assert.match(statusHandler, /professionalRoles\.has\(decoded\.app_role\)/);
  assert.match(statusHandler, /\.eq\('user_id', decoded\.uid\)/);
  assert.match(statusHandler, /\.select\('status, review_reason, submitted_at, category'\)/);
  assert.doesNotMatch(statusHandler, /document_path|license_number/);
  assert.match(adminFunction, /action === 'verification-status'\) return await verificationStatus\(context\)/);
  assert.match(verificationPage, /action: 'verification-status'/);
  assert.match(verificationPage, /statusError/);
  assert.match(verificationPage, /const canSubmit = category in categoryNames && profileStatus === 'pending' && submission\?\.status !== 'pending'/);
  assert.match(verificationPage, /documentGuidance/);
  assert.match(read('app', 'page.tsx'), /href="\/admin"[^>]*>لوحة الإدارة/);
});

test('privileged admin requests require a trusted claim, TOTP, recent auth, and an active profile', () => {
  assert.match(adminFunction, /verifyIdToken\(token, true\)/);
  assert.match(adminFunction, /decoded\.admin !== true/);
  assert.match(adminFunction, /sign_in_second_factor === 'totp'/);
  assert.match(adminFunction, /auth_time[\s\S]*?<= 600/);
  assert.match(adminFunction, /firebaseUser\.customClaims\?\.admin !== true/);
  assert.match(adminFunction, /profile\.status !== 'ready'/);
  assert.match(adminFunction, /createSignedUrl\(submission\.document_path, 60\)/);
  assert.doesNotMatch(adminFunction, /return jsonResponse\(\{\s*[^}]*document_path/);
});

test('verification review and user status changes update profile state transactionally and append audit rows', () => {
  assert.match(adminMigration, /create or replace function public\.admin_review_verification/i);
  assert.match(adminMigration, /for update;[\s\S]*?review_reason = nullif\(trim\(p_reason\)/i);
  assert.match(adminMigration, /set status = 'ready', updated_at = now\(\)/i);
  assert.match(adminMigration, /insert into public\.admin_audit_log \(actor_id, action, target_id, metadata\)/i);
  assert.match(adminMigration, /create or replace function public\.admin_set_user_blocked/i);
  assert.match(adminMigration, /previous_status = excluded\.previous_status/i);
  assert.match(adminMigration, /set status = b\.previous_status, updated_at = now\(\)/i);
});

test('admin role changes remain server-side and preserve existing Firebase claims', () => {
  assert.match(adminFunction, /await requireAdmin\(context\)/);
  assert.match(adminFunction, /setCustomUserClaims\(targetId, \{ \.\.\.previousClaims, admin: grant \}\)/);
  assert.match(adminFunction, /admin\.role\.granted/);
  assert.match(adminFunction, /admin\.role\.revoked/);
  assert.match(adminFunction, /targetId === context\.decoded\.uid/);
  assert.match(read('supabase', 'config.toml'), /\[functions\.admin-operations\]\s+verify_jwt = false/);
  assert.match(adminPage, /TotpMultiFactorGenerator\.assertionForSignIn/);
  assert.match(adminPage, /TotpMultiFactorGenerator\.assertionForEnrollment/);
  assert.match(verificationPage, /functions\.invoke\('admin-operations'/);
  assert.match(authPage, /href="\/verification"/);
});

test('admin login route reuses the existing MFA gate and returns authorized users to the dashboard', () => {
  assert.match(adminRoute, /return <AdminConsole \/>/);
  assert.match(adminLoginRoute, /return <AdminConsole redirectAfterMfa \/>/);
  assert.match(adminPage, /useState<SessionState>\(redirectAfterMfa \? 'signed-out' : 'checking'\)/);
  assert.match(adminPage, /if \(redirectAfterMfa && sessionState === 'ready'\) router\.replace\('\/admin'\)/);
  assert.match(adminPage, /if \(redirectAfterMfa\) router\.replace\('\/admin'\)/);
  assert.match(adminPage, /id="admin-password" dir="ltr"/);
  assert.match(adminPage, /id="signin-totp" dir="ltr"/);
  assert.match(adminPage, /id="totp-enroll-code" dir="ltr"/);
});

test('admin dashboard only reads aggregate result counts and never exposes result contents', () => {
  const dashboardQuery = adminFunction.slice(adminFunction.indexOf('async function getDashboard'), adminFunction.indexOf('async function listUsers'));
  assert.match(dashboardQuery, /\.from\('lab_results'\)\s*\.select\('id', \{ count: 'exact', head: true \}\)/);
  assert.match(dashboardQuery, /eq\('visibility', 'visible'\)/);
  assert.match(dashboardQuery, /eq\('visibility', 'hidden'\)/);
  assert.match(dashboardQuery, /eq\('visibility', 'declined'\)/);
  assert.doesNotMatch(adminPage, /\.from\(['"]lab_results['"]\)|structured_values|file_path|file_sha256/);
  assert.match(adminPage, /لا تعرض هذه اللوحة محتوى النتائج الطبية/);
});

test('admin audit displays a specific Arabic label for every financial and content action', () => {
  for (const [action, label] of [
    ["'plan.created'", 'إنشاء خطة اشتراك'],
    ["'subscription.manually_granted'", 'منح أو تمديد اشتراك إدارياً'],
    ["'manual-payment.approved'", 'اعتماد إثبات تحويل وتفعيل اشتراك'],
    ["'refund.recorded'", 'تسجيل إحالة استرداد'],
    ["'content.updated'", 'تعديل محتوى عام'],
    ["'directory.updated'", 'تعديل ظهور ملف في الدليل'],
  ]) {
    assert.ok(adminPage.includes(`${action}: '${label}'`), `missing audit label for ${action}`);
  }
});

test('billing rows are private, public plans expose only the enabled plan DTO, and browser cannot mutate subscriptions', () => {
  for (const table of ['subscription_plans', 'subscriptions', 'payment_attempts', 'payment_events', 'refund_records']) {
    assert.match(billingMigration, new RegExp(`alter table public\\.${table} enable row level security`, 'i'));
  }
  assert.match(billingMigration, /revoke all on public\.subscription_plans, public\.subscriptions, public\.payment_attempts,[\s\S]*?from public, anon, authenticated/i);
  assert.match(billingMigration, /create view public\.public_subscription_plans[\s\S]*?where enabled/i);
  assert.doesNotMatch(billingMigration, /create policy[^;]*on public\.(subscriptions|payment_attempts|payment_events|refund_records)/i);
  assert.doesNotMatch(publicPlansPage, /\.from\(['"]subscriptions['"]\)|\.from\(['"]payment_attempts['"]\)|\.insert\(/i);
});

test('billing plan seeds match the specified monthly promotion and annual effective price', () => {
  assert.match(billingMigration, /\('patient-advanced-monthly',[^\n]*,\s*1,\s*2000,\s*1000\)/);
  assert.match(billingMigration, /\('professional-ad-monthly',[^\n]*,\s*1,\s*2000,\s*1000\)/);
  assert.match(billingMigration, /\('patient-advanced-yearly',[^\n]*,\s*12,\s*9900,\s*null\)/);
  assert.match(billingMigration, /\('professional-ad-yearly',[^\n]*,\s*12,\s*9900,\s*null\)/);
});

test('professional plan migration repairs Arabic data and seeds all nine exact role-term prices', () => {
  const rows = [...professionalPlansMigration.matchAll(
    /\('(?:doctor|pharmacy|lab)-professional-(?:monthly|six-months|yearly)',\s*'[^']*',\s*'[^']*',\s*'(doctor|pharmacy|lab)',\s*(1|6|12),\s*(1500|6000|9990),\s*null,\s*true\)/g,
  )].map(([, audience, duration, amount]) => [audience, Number(duration), Number(amount)]);
  assert.equal(rows.length, 9);
  for (const audience of ['doctor', 'pharmacy', 'lab']) {
    assert.deepEqual(rows.filter(([role]) => role === audience).map(([, duration, amount]) => [duration, amount]), [
      [1, 1500],
      [6, 6000],
      [12, 9990],
    ]);
  }
  assert.match(professionalPlansMigration, /subscription_plans_audience_check[\s\S]*?'doctor', 'pharmacy', 'lab'/);
  assert.match(professionalPlansMigration, /payment_attempts_duration_months_check[\s\S]*?in \(1, 6, 12\)/);
  assert.match(professionalPlansMigration, /update public\.subscription_plans[\s\S]*?set name = case plan_key[\s\S]*?enabled = false/i);
  assert.match(professionalPlansMigration, /on conflict \(plan_key\) do update/i);
  assert.match(professionalPlansMigration, /اشتراك الطبيب/);
});

test('synthetic manual-payment flow rejects mismatched roles and never activates before admin approval', () => {
  const submitRpc = professionalPlansMigration.slice(
    professionalPlansMigration.indexOf('create or replace function public.submit_manual_payment'),
  );
  const manualSubmit = submitRpc.slice(0, submitRpc.indexOf('create or replace function public.review_manual_payment'));
  const reviewRpc = manualPaymentMigration.slice(
    manualPaymentMigration.indexOf('create or replace function public.review_manual_payment'),
  );
  assert.match(manualSubmit, /selected_plan\.audience = 'doctor' and applicant\.category = 'doctor'/);
  assert.match(manualSubmit, /selected_plan\.audience = 'pharmacy' and applicant\.category = 'pharmacy'/);
  assert.match(manualSubmit, /selected_plan\.audience = 'lab' and applicant\.category = 'lab'/);
  assert.match(manualSubmit, /if not eligible then[\s\S]*?هذه الخطة غير متاحة لفئة حسابك/);
  assert.match(manualSubmit, /'processing', 'awaiting_manual_review'/);
  assert.doesNotMatch(manualSubmit, /insert into public\.subscriptions/i);
  assert.match(reviewRpc, /if p_decision = 'approved' then[\s\S]*?insert into public\.subscriptions/i);
  assert.match(adminFunction, /'doctor', 'pharmacy', 'lab'/);
  assert.match(adminFunction, /\[1, 6, 12\]\.includes\(Number\(body\.duration_months\)\)/);
  assert.match(adminOperationsUi, /<option value=\{6\}>٦ أشهر<\/option>/);
  assert.match(publicPlansPage, /'doctor', 'pharmacy', 'lab'/);
  assert.match(publicPlansPage, /plan\.description/);
  assert.match(publicPlansPage, /رفع الملف لا يفعّل الاشتراك/);
});

test('payment attempts retain wilaya snapshots for manual transfer and historical revenue reports', () => {
  assert.match(billingMigration, /wilaya_snapshot text/i);
  assert.match(manualPaymentMigration, /applicant\.wilaya/);
  const reportRpc = billingMigration.slice(billingMigration.indexOf('create or replace function public.admin_get_reports'));
  assert.match(reportRpc, /coalesce\(nullif\(trim\(wilaya_snapshot\), ''\), 'غير محدد'\)/);
  assert.doesNotMatch(reportRpc, /join public\.profiles p on p\.user_id = a\.user_id/i);
});

test('manual transfer keeps proofs private and activates subscriptions only from one audited admin review', () => {
  assert.match(manualPaymentMigration, /provider = 'legacy_chargily'[\s\S]*?where provider = 'chargily'/i);
  assert.match(manualPaymentMigration, /check \(provider in \('legacy_chargily', 'manual_transfer'\)\)/i);
  assert.match(manualPaymentMigration, /alter table public\.manual_payment_submissions enable row level security/i);
  assert.match(manualPaymentMigration, /grant all on public\.manual_payment_submissions to service_role/i);
  assert.match(manualPaymentMigration, /public\.submit_manual_payment/);
  assert.match(manualPaymentMigration, /public\.review_manual_payment/);
  assert.match(manualPaymentMigration, /where id = attempt\.id and status = 'processing'/i);
  assert.match(manualPaymentMigration, /insert into public\.subscriptions/i);
  assert.match(manualPaymentMigration, /'manual-payment\.' \|\| p_decision/i);
  assert.match(manualPaymentMigration, /drop function public\.apply_verified_chargily_event/i);
  assert.match(manualTransferFunction, /hasExpectedSignature/);
  assert.match(manualTransferFunction, /manual-payment-proofs/);
  assert.match(adminFunction, /await requireAdmin\(context\)/);
  assert.match(adminFunction, /action === 'manual-payment-queue'/);
  assert.match(adminFunction, /action === 'manual-payment-proof'/);
  assert.match(adminFunction, /action === 'review-manual-payment'/);
  assert.match(adminFunction, /action === 'grant-subscription'/);
  assert.match(adminOperationsUi, /موافقة وتفعيل الاشتراك/);
  assert.match(adminOperationsUi, /سبب الرفض/);
  assert.match(adminOperationsUi, /action:\s*'grant-subscription'/);
  assert.doesNotMatch(adminFunction, /\.from\(['"]subscriptions['"]\)\s*\.insert|\.from\(['"]subscriptions['"]\)\s*\.update/i);
  assert.match(billingMigration, /admin_cancel_subscription/);
  assert.doesNotMatch(billingMigration.slice(billingMigration.indexOf('create or replace function public.admin_cancel_subscription'), billingMigration.indexOf('create or replace function public.admin_record_refund')), /insert into public\.subscriptions|set ends_at\s*=/i);
});

test('direct subscription grants are server-authorized, audited, carried forward, and excluded from paid metrics', () => {
  const grantRpc = manualSubscriptionGrantsMigration.slice(
    manualSubscriptionGrantsMigration.indexOf('create or replace function public.admin_grant_subscription'),
    manualSubscriptionGrantsMigration.indexOf('revoke all on function public.admin_grant_subscription'),
  );
  assert.match(manualSubscriptionGrantsMigration, /alter column payment_attempt_id drop not null/);
  assert.match(manualSubscriptionGrantsMigration, /source text not null default 'paid'/);
  assert.match(manualSubscriptionGrantsMigration, /source = 'manual_grant' and payment_attempt_id is null/);
  assert.match(manualSubscriptionGrantsMigration, /granted_by text/);
  assert.match(manualSubscriptionGrantsMigration, /grant_reason text/);
  assert.match(grantRpc, /auth\.role\(\) is distinct from 'service_role'/);
  assert.match(grantRpc, /for update/i);
  assert.match(grantRpc, /target\.category not in \('doctor', 'lab', 'pharmacy'\)/);
  assert.match(grantRpc, /target\.status <> 'ready'/);
  assert.match(grantRpc, /selected_plan\.audience <> target\.category/);
  assert.match(grantRpc, /greatest\(now\(\), coalesce\(max\(ends_at\), now\(\)\)\)/i);
  assert.match(grantRpc, /'manual_grant', p_actor_id, trim\(p_reason\)/);
  assert.match(grantRpc, /'subscription\.manually_granted'/);
  assert.doesNotMatch(grantRpc, /insert into public\.payment_attempts/i);
  assert.match(manualSubscriptionGrantsMigration, /source = 'paid' and status = 'active'/);
  assert.match(manualSubscriptionGrantsMigration, /where source = 'paid'/);
  assert.match(manualSubscriptionGrantsMigration, /grant execute on function public\.admin_grant_subscription\(text, uuid, text, text\)\s+to service_role/i);
  assert.match(adminFunction, /await requireAdmin\(context\)/);
  assert.match(adminFunction, /action === 'subscription-user-search'/);
  assert.match(adminFunction, /action === 'grant-subscription'/);
  assert.match(adminFunction, /\.in\('category', \[\.\.\.professionalRoles\]\)[\s\S]*?\.eq\('status', 'ready'\)/);
  assert.match(adminFunction, /rpc\('admin_grant_subscription'/);
  assert.match(adminOperationsUi, /لا ينشئ دفعة أو إيراداً مدفوعاً/);
  assert.match(adminOperationsUi, /تبدأ المدة الجديدة بعد نهايته/);
  assert.match(adminOperationsUi, /منحة إدارية/);
  assert.doesNotMatch(adminOperationsUi, /لا يمكن منح اشتراك أو تمديده من لوحة الإدارة/);
  assert.match(subscriptionStatusFunction, /\.lte\('starts_at'/);
  assert.doesNotMatch(adminOperationsUi, /setCustomUserClaims|claims\.admin|app_role\s*=/);
});

test('public payment UI uses CCP transfer and reports server-verified review status', () => {
  assert.match(publicPlanReadMigration, /grant select \(enabled\) on public\.subscription_plans to anon, authenticated/i);
  assert.match(publicPlansPage, /accountNumber/);
  assert.match(publicPlansPage, /manual-transfer/);
  assert.match(publicPlansPage, /لن يتفعّل إلا بعد موافقة الإدارة/);
  assert.doesNotMatch(publicPlansPage, /pay\.chargily\.net|chargily/i);
  assert.match(read('app', 'payment', 'result', 'page.tsx'), /قيد مراجعة الإدارة/);
  assert.match(read('app', 'payment', 'result', 'page.tsx'), /manual-transfer/);
  assert.match(read('app', 'payment', 'result', 'page.tsx'), /قيد مراجعة الإدارة/);
  assert.match(read('app', 'payment', 'result', 'page.tsx'), /subscription-status/);
  assert.doesNotMatch(read('app', 'payment', 'result', 'page.tsx'), /searchParams|checkout\.paid|setActive/);
  assert.equal(existsSync(join(process.cwd(), 'supabase', 'functions', 'chargily-checkout', 'index.ts')), false);
  assert.equal(existsSync(join(process.cwd(), 'supabase', 'functions', 'chargily-webhook', 'index.ts')), false);
  assert.equal(existsSync(join(process.cwd(), 'supabase', 'functions', '_shared', 'payment-provider.ts')), false);
});

test('public directory and banners are minimum-field DTOs with HTTPS destinations', () => {
  const directoryView = billingMigration.slice(
    billingMigration.indexOf('create view public.public_professional_directory'),
    billingMigration.indexOf('grant select on public.public_professional_directory'),
  );
  assert.match(directoryView, /select full_name as display_name, category, wilaya, specialty/i);
  assert.doesNotMatch(directoryView, /\b(email|phone|user_id|patient_code|professional_code|structured_values|file_path)\b/i);
  assert.ok(billingMigration.includes("destination_url ~* '^https://"));
  assert.match(billingMigration, /create view public\.public_active_banners/i);
  assert.match(directoryPage, /\.select\('display_name, category, wilaya, specialty'\)/);
  assert.doesNotMatch(directoryPage, /email|phone|user_id|medical/i);
  assert.match(adminOperationsUi, /لا يُنشر البريد أو الهاتف أو Firebase UID أو أي معلومة طبية/);
  assert.match(read('app', 'auth', 'page.tsx'), /الولاية \(اختياري للتقارير والدليل\)/);
  const supabaseClient = read('lib', 'supabase.ts');
  const publicClient = supabaseClient.slice(supabaseClient.indexOf('export function requirePublicSupabaseClient'));
  assert.match(publicClient, /createClient\(supabaseUrl, supabaseAnonKey/);
  assert.doesNotMatch(publicClient, /accessToken|SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(read('app', 'plans', 'page.tsx'), /requirePublicSupabaseClient/);
  const publicBanners = read('app', 'components', 'public-banners.tsx');
  assert.match(publicBanners, /requirePublicSupabaseClient/);
  assert.match(publicBanners, /setLoadFailed\(true\)/);
  assert.match(publicBanners, /role="status"/);
  assert.match(publicBanners, /تعذر تحميل الإعلانات حالياً/);
  assert.match(publicBanners, /if \(!banners\.length && !loadFailed\) return null/);
});

test('reports are database aggregates with a missing-wilaya bucket and never access medical result contents', () => {
  const reportRpc = billingMigration.slice(billingMigration.indexOf('create or replace function public.admin_get_reports'));
  assert.match(reportRpc, /new_users/);
  assert.match(reportRpc, /active_paid_subscriptions/);
  assert.match(reportRpc, /churn_denominator/);
  assert.match(reportRpc, /paid_conversions/);
  assert.match(reportRpc, /union select 'غير محدد'/);
  assert.match(reportRpc, /status = 'paid' and a\.paid_at >= p_start and a\.paid_at < p_end/i);
  assert.match(reportRpc, /payment_attempts a[\s\S]*?wilaya_snapshot/);
  assert.doesNotMatch(reportRpc, /lab_results|structured_values|file_path|file_sha256/i);
  assert.match(adminFunction, /تعذر إعداد التقرير من قاعدة البيانات؛ لم تُعرض أرقام بديلة/);
  assert.match(adminFunction, /if \(error \|\| !data\) return jsonResponse/);
  assert.match(billingMigration, /foreign key \(wilaya\) references public\.algerian_wilayas\(name\)/i);
  const wilayaSource = read('lib', 'wilayas.ts');
  const wilayas = [...wilayaSource.matchAll(/^[\t ]{2}'([^']+)'[,]?$/gm)].map((match) => match[1]);
  assert.equal(wilayas.length, 58);
  assert.equal(new Set(wilayas).size, 58);
});

test('subscription expiry is explicitly scheduled and all new admin changes are audited', () => {
  assert.match(billingMigration, /select cron\.schedule\([\s\S]*?doctor-dz-expire-paid-subscriptions[\s\S]*?17 2 \* \* \*/i);
  assert.match(billingMigration, /create or replace function public\.expire_paid_subscriptions/i);
  for (const action of ['plan.created', 'plan.updated', 'subscription.canceled', 'refund.recorded', 'content.created', 'content.updated', 'content.deleted', 'directory.updated']) {
    assert.ok(billingMigration.includes(`'${action}'`), `missing audit action ${action}`);
  }
});

test('finance and content forms use integer DZD values, text fields, time windows and HTTPS URLs', () => {
  assert.match(adminOperationsUi, /type="number"/);
  assert.match(adminOperationsUi, /min=\{1\} max=\{100000000\} step=\{1\}/);
  assert.match(adminOperationsUi, /type="url" required pattern="https:\/\/\.\+"/);
  assert.match(adminOperationsUi, /type="datetime-local"/);
  assert.match(adminOperationsUi, /سجل مرجعي يدوي فقط/);
  assert.match(adminOperationsUi, /لا يثبت عودتها/);
  assert.match(read('supabase', 'config.toml'), /\[functions\.manual-transfer\]\s+verify_jwt = false/);
  assert.match(read('README.md'), /004_billing_content_reports\.sql/);
  assert.match(read('README.md'), /008_manual_subscription_payments\.sql/);
  assert.match(read('README.md'), /إثباتات الدفع قيد المراجعة/);
});

test('patient medical data tables use narrow self-only reads and protect all writes', () => {
  for (const table of [
    'patient_health_profiles',
    'patient_measurements',
    'patient_medications',
    'medication_taken_logs',
    'prescription_authorizations',
    'prescription_consent_events',
    'patient_medical_documents',
    'medication_push_subscriptions',
    'medication_reminder_deliveries',
  ]) {
    assert.match(patientMedicationSql, new RegExp(`alter table public\\.${table} enable row level security`, 'i'));
  }
  assert.match(patientMedicationSql, /revoke all on public\.patient_health_profiles,[\s\S]*?from public, anon, authenticated/i);
  assert.doesNotMatch(patientMedicationSql, /grant\s+(?:all|insert|update|delete)\s+on public\.patient_medications\s+to authenticated/i);
  assert.doesNotMatch(patientMedicationSql, /create policy[^;]*on public\.(?:prescription_authorizations|medication_push_subscriptions|medication_reminder_deliveries)/i);
  assert.match(patientMedicationSql, /create policy "Patients can read their own medications"[\s\S]*?patient_id = \(auth\.jwt\(\) ->> 'sub'\)/i);
});

test('doctor-written prescriptions require a patient-issued, doctor-bound, expiring, single-use authorization', () => {
  assert.match(patientMedicationSql, /create or replace function public\.create_patient_medication_authorization/);
  assert.match(patientMedicationSql, /create or replace function public\.create_doctor_prescription/);
  assert.match(patientMedicationSql, /p_doctor_code[\s\S]*?category = 'doctor' and p\.status = 'ready'/);
  assert.match(patientMedicationSql, /a\.doctor_id = requesting_doctor/);
  assert.match(patientMedicationSql, /a\.used_at is null and a\.revoked_at is null[\s\S]*?a\.expires_at > now\(\)/);
  assert.match(patientMedicationSql, /update public\.prescription_authorizations set used_at = now\(\)/);
  assert.match(patientMedicationSql, /'doctor', requesting_doctor, doctor_name/);
  assert.match(patientMedicationSql, /p_expires_at > now\(\) \+ interval '24 hours'/);
  assert.match(doctorPrescriptionFunction, /authorizeRequest\(request\)/);
  assert.match(doctorPrescriptionFunction, /decoded\.app_role !== 'doctor'/);
  assert.match(doctorSharePage, /invokeFirebaseFunction\(auth\.user, 'doctor-prescription'/);
  assert.match(doctorSharePage, /لا يمكن إنشاء إذن أو انتحال موافقة المريض/);
});

test('patient medical mutations are Firebase-authenticated and document bytes are server-validated', () => {
  assert.match(supabaseClient, /invokeFirebaseFunction/);
  assert.match(supabaseClient, /'x-firebase-token': token/);
  assert.match(supabaseClient, /Authorization: `Bearer \$\{token\}`/);
  assert.match(read('supabase', 'functions', '_shared', 'platform.ts'), /request\.headers\.get\('x-firebase-token'\)/);
  assert.match(patientMedicalDataFunction, /authorizeRequest\(request\)/);
  assert.match(patientMedicalDataFunction, /decoded\.app_role !== 'patient'/);
  assert.match(patientMedicalDataFunction, /userSupabase\.rpc\(rpcName/);
  assert.match(patientDocumentsFunction, /decoded\.app_role !== 'patient'/);
  assert.match(patientDocumentsFunction, /maxFileSize = 8 \* 1024 \* 1024/);
  assert.match(patientDocumentsFunction, /validFileBytes\(file\.type, bytes\)/);
  assert.match(patientDocumentsFunction, /createSignedUrl\(document\.storage_path, 60\)/);
  assert.match(patientDocumentsFunction, /eq\('patient_id', decoded\.uid\)/);
  assert.match(patientMedicationSql, /values \('patient-documents', 'patient-documents', false, 8388608/);
  assert.match(medicationWorkspace, /invokeFirebaseFunction\(user, 'patient-documents'/);
  assert.match(medicationWorkspace, /invokeFirebaseFunction\(user, 'patient-medical-data'/);
  assert.doesNotMatch(medicationWorkspace, /localStorage/);
});

test('Web Push subscriptions are owner-bound and scheduled deliveries contain no medication details', () => {
  assert.match(medicationReminderFunction, /authorizeRequest\(request\)/);
  assert.match(medicationReminderFunction, /existing\.user_id !== decoded\.uid/);
  assert.match(medicationReminderFunction, /fcm\.googleapis\.com/);
  assert.match(dispatchMedicationRemindersFunction, /REMINDER_DISPATCH_SECRET/);
  assert.match(dispatchMedicationRemindersFunction, /x-reminder-secret/);
  assert.match(dispatchMedicationRemindersFunction, /VAPID_PRIVATE_KEY/);
  assert.match(dispatchMedicationRemindersFunction, /timeZone: 'Africa\/Algiers'/);
  assert.match(dispatchMedicationRemindersFunction, /حان موعد تذكيرك الدوائي/);
  assert.doesNotMatch(dispatchMedicationRemindersFunction, /medication\.name|medication\.dosage|medication\.instructions/);
  assert.match(serviceWorker, /showNotification/);
  assert.match(serviceWorker, /notificationclick/);
  assert.match(read('supabase', 'config.toml'), /\[functions\.dispatch-medication-reminders\]\s+verify_jwt = false/);
  assert.match(medicationWorkspace, /NEXT_PUBLIC_VAPID_PUBLIC_KEY/);
  assert.doesNotMatch(medicationWorkspace, /VAPID_PRIVATE_KEY/);
});

test('pharmacy data is service-role-only and inventory/order writes are transactional and owner-bound', () => {
  for (const table of [
    'pharmacy_inventory',
    'pharmacy_orders',
    'pharmacy_order_items',
    'pharmacy_order_events',
    'pharmacy_inventory_events',
  ]) {
    assert.match(pharmacyMigration, new RegExp(`alter table public\\.${table} enable row level security`, 'i'));
  }
  assert.match(pharmacyMigration, /revoke all on public\.pharmacy_inventory,[\s\S]*?from public, anon, authenticated/i);
  assert.match(pharmacyMigration, /grant all on public\.pharmacy_inventory,[\s\S]*?to service_role/i);
  assert.match(pharmacyMigration, /create or replace function public\.save_pharmacy_inventory[\s\S]*?auth\.role\(\) is distinct from 'service_role'/i);
  assert.match(pharmacyMigration, /where id = p_inventory_id and pharmacy_id = p_pharmacy_id[\s\S]*?for update/i);
  assert.match(pharmacyMigration, /create or replace function public\.place_pharmacy_order[\s\S]*?auth\.role\(\) is distinct from 'service_role'/i);
  assert.match(pharmacyMigration, /select \* into product[\s\S]*?and i\.pharmacy_id = p_pharmacy_id[\s\S]*?for update/i);
  assert.match(pharmacyMigration, /stock_quantity = stock_quantity - item\.quantity/i);
  assert.match(pharmacyMigration, /create or replace function public\.transition_pharmacy_order[\s\S]*?auth\.role\(\) is distinct from 'service_role'/i);
  assert.match(pharmacyMigration, /allowed := selected_order\.status = 'pending' and p_next_status = 'canceled'/i);
  assert.match(pharmacyMigration, /update public\.pharmacy_inventory[\s\S]*?stock_quantity = stock_quantity \+ item\.quantity/i);
});

test('pharmacy Edge Function enforces verified roles and never exposes pharmacy orders to admins', () => {
  assert.match(pharmacyFunction, /authorizeRequest\(request\)/);
  assert.match(pharmacyFunction, /decoded\.app_role !== role/);
  assert.match(pharmacyFunction, /profile\.category !== role \|\| profile\.status !== 'ready'/);
  assert.match(pharmacyFunction, /eq\('pharmacy_id', pharmacy\.user_id\)/);
  assert.match(pharmacyFunction, /eq\('patient_id', patient\.user_id\)/);
  assert.match(pharmacyFunction, /eq\('directory_visible', true\)/);
  assert.match(pharmacyFunction, /place_pharmacy_order/);
  assert.match(pharmacyFunction, /transition_pharmacy_order/);
  assert.doesNotMatch(pharmacyFunction, /decoded\.app_role === 'admin'|role === 'admin'/);
  assert.doesNotMatch(pharmacyFunction, /lab_results|structured_values|file_path|patient_medications/);
});

test('pharmacy pages use secure Edge Function calls and real-data empty states', () => {
  assert.match(pharmacyDashboard, /useVerifiedProfile\('pharmacy'\)/);
  assert.match(pharmacyDashboard, /invokeFirebaseFunction/);
  assert.match(pharmacyDashboard, /لا توجد طلبات بعد/);
  assert.match(pharmacyDashboard, /لم تُضف أصنافاً بعد/);
  assert.match(pharmacyDashboard, /لا يتصل بمزوّد توصيل/);
  assert.match(pharmacyOrderPage, /useVerifiedProfile\('patient'\)/);
  assert.match(pharmacyOrderPage, /invokeFirebaseFunction/);
  assert.match(pharmacyOrderPage, /لا توجد صيدليات منشورة للطلب حالياً/);
  assert.match(pharmacyOrderPage, /لا يوفر التطبيق خدمة توصيل أو دفع إلكتروني/);
  assert.doesNotMatch(pharmacyDashboard, /سارة محمد|أمينة طاهر|12<\/h2>/);
  assert.doesNotMatch(pharmacyOrderPage, /localStorage/);
});
