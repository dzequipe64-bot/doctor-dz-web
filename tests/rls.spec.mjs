import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHmac, webcrypto } from 'node:crypto';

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
const nextConfig = read('next.config.mjs');
const firebaseHostingConfig = read('firebase.json');
const appManifest = read('app', 'manifest.ts');
const adminMigration = read('supabase', 'migrations', '003_admin_operations.sql');
const adminFunction = read('supabase', 'functions', 'admin-operations', 'index.ts');
const adminPage = read('app', 'admin', 'AdminConsole.tsx');
const adminRoute = read('app', 'admin', 'page.tsx');
const adminLoginRoute = read('app', 'admin', 'login', 'page.tsx');
const verificationPage = read('app', 'verification', 'page.tsx');
const billingMigration = read('supabase', 'migrations', '004_billing_content_reports.sql');
const wilayaEncodingMigration = read('supabase', 'migrations', '033_repair_algerian_wilaya_encoding.sql');
const wilayasSource = read('lib', 'wilayas.ts');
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
const appStyles = read('app', 'globals.css');
const doctorSharePage = read('app', 'doctor', 'share', 'page.tsx');
const doctorLocale = read('app', 'doctor', 'locale.tsx');
const serviceWorker = read('public', 'sw.js');
const pharmacyMigration = read('supabase', 'migrations', '007_pharmacy_operations.sql');
const pharmacyLocationsMigration = read('supabase', 'migrations', '025_pharmacy_locations.sql');
const pharmacyLocationRemovalMigration = read('supabase', 'migrations', '026_disable_pharmacy_location_updates.sql');
const pharmacyProfessionalPortalMigration = read('supabase', 'migrations', '027_pharmacy_professional_portal.sql');
const pharmacyOperationsExtensionMigration = read('supabase', 'migrations', '028_pharmacy_operations_extensions.sql');
const pharmacyGovernanceMigration = read('supabase', 'migrations', '029_pharmacy_governance_documents_offline.sql');
const pharmacyClosureMigration = read('supabase', 'migrations', '030_pharmacy_closure_correction_documents.sql');
const chargilyMigration = read('supabase', 'migrations', '032_chargily_test_checkouts.sql');
const chargilyCheckoutFunction = read('supabase', 'functions', 'chargily-checkout', 'index.ts');
const chargilyWebhookFunction = read('supabase', 'functions', 'chargily-webhook', 'index.ts');
const chargilySignatureSource = read('supabase', 'functions', '_shared', 'chargily-signature.js');
globalThis.crypto ??= webcrypto;
const { verifyChargilySignature } = await import(
  `data:text/javascript;base64,${Buffer.from(chargilySignatureSource).toString('base64')}`
);
const pharmacyFunction = read('supabase', 'functions', 'pharmacy-operations', 'index.ts');
const pharmacyDashboard = read('app', 'pharmacy', 'page.tsx');
const pharmacyOrderPage = read('app', 'pharmacy', 'order', 'page.tsx');
const professionalTrialMigration = read('supabase', 'migrations', '031_professional_trials_and_medicine_search.sql');
const doctorActivityMigration = read('supabase', 'migrations', '012_doctor_prescription_activity.sql');
const doctorWorkspaceMigration = read('supabase', 'migrations', '013_doctor_workspace.sql');
const doctorProfessionalProfileMigration = read('supabase', 'migrations', '014_doctor_professional_profile.sql');
const doctorStatisticsMigration = read('supabase', 'migrations', '015_doctor_workspace_statistics.sql');
const doctorFollowUpMigration = read('supabase', 'migrations', '016_doctor_follow_up_appointments.sql');
const doctorReferralsMigration = read('supabase', 'migrations', '017_doctor_referrals.sql');
const doctorMessagingMigration = read('supabase', 'migrations', '018_doctor_patient_messaging.sql');
const doctorCabinetMigration = read('supabase', 'migrations', '019_doctor_cabinet_settings.sql');
const accountRolesMigration = read('supabase', 'migrations', '020_account_roles.sql');
const doctorStaffMigration = read('supabase', 'migrations', '021_doctor_staff.sql');
const radiologyMigration = read('supabase', 'migrations', '022_radiology_workflow.sql');
const radiologyDetailsMigration = read('supabase', 'migrations', '034_radiology_verification_details.sql');
const radiologyAppointmentsMigration = read('supabase', 'migrations', '035_radiology_appointments.sql');
const doctorNotificationsMigration = read('supabase', 'migrations', '023_doctor_notifications.sql');
const prescriptionPatientIdentityMigration = read('supabase', 'migrations', '024_doctor_prescription_patient_identity.sql');
const doctorStaffInvitationFunction = read('supabase', 'functions', 'accept-doctor-staff-invitation', 'index.ts');
const doctorStaffManagerPage = read('app', 'doctor', 'staff', 'page.tsx');
const doctorStaffWorkspacePage = read('app', 'staff', 'page.tsx');
const doctorStaffAcceptPage = read('app', 'staff', 'accept', 'page.tsx');
const radiologyDashboardPage = read('app', 'radiology', 'page.tsx');
const radiologyOrdersPage = read('app', 'radiology', 'orders', 'page.tsx');
const radiologyAppointmentsPage = read('app', 'radiology', 'appointments', 'page.tsx');
const radiologyPatientsPage = read('app', 'radiology', 'patients', 'page.tsx');
const radiologyExamsPage = read('app', 'radiology', 'exams', 'page.tsx');
const radiologyReportsPage = read('app', 'radiology', 'reports', 'page.tsx');
const radiologyLayout = read('app', 'radiology', 'layout.tsx');
const patientMedicalDataFunctionSource = read('supabase', 'functions', 'patient-medical-data', 'index.ts');

test('doctor portal locale selector persists its choice and localizes the shared workspace', () => {
  assert.match(doctorLocale, /localStorage\.getItem\(storageKey\)/);
  assert.match(doctorLocale, /localStorage\.setItem\(storageKey, locale\)/);
  assert.match(doctorLocale, /document\.documentElement\.lang = locale/);
  assert.match(doctorLocale, /document\.documentElement\.dir = locale === 'ar' \? 'rtl' : 'ltr'/);
  assert.match(doctorLocale, /<option value="ar">العربية<\/option>/);
  assert.match(doctorLocale, /<option value="fr">Français<\/option>/);
  assert.match(doctorLocale, /<option value="en">English<\/option>/);
  assert.match(phase2Ui, /doctorNavigation && <DoctorLanguageSelector \/>/);
  assert.match(phase2Ui, /translateDoctorText\(link\.label, locale\)/);
  assert.match(doctorLocale, /'Tableau de bord': \['لوحة التحكم', 'Tableau de bord', 'Dashboard'\]/);
  assert.match(doctorLocale, /'موظفو العيادة': \['موظفو العيادة', 'Équipe du cabinet', 'Clinic staff'\]/);
  assert.match(doctorLocale, /'Votre espace de travail': \['مساحة عملك', 'Votre espace de travail', 'Your workspace'\]/);
});

test('portal navigation only shows links relevant to the current account workspace', () => {
  const navigation = phase2Ui.slice(phase2Ui.indexOf('function getPhase2NavigationLinks'), phase2Ui.indexOf('export function Phase2Header'));
  const doctorLinks = navigation.slice(navigation.indexOf('if (doctorNavigation)'), navigation.indexOf("if (active === 'patient'"));
  const patientLinks = navigation.slice(navigation.indexOf("if (active === 'patient'"), navigation.indexOf("if (active === 'pharmacy')"));
  const pharmacyLinks = navigation.slice(navigation.indexOf("if (active === 'pharmacy')"), navigation.indexOf("if (active === 'lab')"));
  assert.match(doctorLinks, /href: '\/doctor\/share'[\s\S]*?href: '\/directory\?category=pharmacy'[\s\S]*?href: '\/doctor\/staff'/);
  assert.match(patientLinks, /href: '\/medical-file'[\s\S]*?href: '\/pharmacy\/order', label: 'البحث عن دواء'/);
  assert.doesNotMatch(doctorLinks, /href: '\/pharmacy'/);
  assert.doesNotMatch(patientLinks, /href: '\/pharmacy'/);
  assert.match(pharmacyLinks, /return \[\{ href: '\/pharmacy'/);
  assert.doesNotMatch(pharmacyLinks, /\/medical-file|\/pharmacy\/order/);
});

test('pharmacy workspace only manages medicine availability and public profile', () => {
  assert.match(pharmacyDashboard, /الأدوية والتوفر/);
  assert.match(pharmacyDashboard, /الملف العام/);
  assert.match(pharmacyDashboard, /href=["']\/pharmacy\/order/);
  assert.doesNotMatch(pharmacyDashboard, /البيع عند الكاونتر|المبيعات المسجلة|سعر البيع الفعلي|الصندوق|الموردون/);
});

test('pharmacy professional portal has lots, FEFO sales, suppliers and no online purchase route', () => {
  assert.match(pharmacyProfessionalPortalMigration, /create table public\.pharmacy_lots/);
  assert.match(pharmacyProfessionalPortalMigration, /create table public\.pharmacy_suppliers/);
  assert.match(pharmacyProfessionalPortalMigration, /create table public\.pharmacy_counter_sales/);
  assert.match(pharmacyProfessionalPortalMigration, /create table public\.pharmacy_cash_sessions/);
  assert.match(pharmacyProfessionalPortalMigration, /create table public\.pharmacy_stocktakes/);
  assert.match(pharmacyProfessionalPortalMigration, /create or replace function public\.record_pharmacy_counter_sale/);
  assert.match(pharmacyProfessionalPortalMigration, /order by expiry_date asc nulls last, received_at asc/);
  assert.match(pharmacyProfessionalPortalMigration, /revoke all on[\s\S]*from public, anon, authenticated/);
  assert.doesNotMatch(pharmacyFunction, /create-order|patientCatalog|place_pharmacy_order|create_order/);
  assert.doesNotMatch(pharmacyOrderPage, /create-order|addProduct|submitOrder|cart|سلة/);
});

test('pharmacy API allows only directory management and availability updates', () => {
  assert.match(pharmacyOperationsExtensionMigration, /create or replace function public\.save_pharmacy_profile/);
  assert.match(pharmacyOperationsExtensionMigration, /create or replace function public\.open_pharmacy_cash_session/);
  assert.match(pharmacyOperationsExtensionMigration, /create or replace function public\.record_pharmacy_stocktake/);
  assert.match(pharmacyOperationsExtensionMigration, /create or replace function public\.record_pharmacy_return/);
  assert.match(pharmacyFunction, /body\.action === 'save-profile'/);
  assert.match(pharmacyFunction, /body\.action === 'update-availability'/);
  assert.match(pharmacyFunction, /اقتصر مسار الصيدلية على إدارة دليل الأدوية والملف العام/);
  assert.doesNotMatch(pharmacyFunction, /counter-sale|save-supplier|receive-purchase|open-cash|record-stocktake|record-return|create-order|place_pharmacy_order|delivery_method/);
});

test('pharmacy governance includes staff permissions audit documents and offline outbox', () => {
  assert.match(pharmacyGovernanceMigration, /create table public\.pharmacy_audit_events/);
  assert.match(pharmacyGovernanceMigration, /create table public\.pharmacy_documents/);
  assert.match(pharmacyGovernanceMigration, /create table public\.pharmacy_offline_outbox/);
  assert.match(pharmacyGovernanceMigration, /create or replace function public\.set_pharmacy_staff_membership/);
  assert.match(pharmacyGovernanceMigration, /create or replace function public\.queue_pharmacy_offline_operation/);
  assert.doesNotMatch(pharmacyFunction, /set-staff|queue-offline/);
  assert.doesNotMatch(pharmacyDashboard, /الموظفون والصلاحيات والتدقيق|التقارير والتصدير/);
});

test('pharmacy closures corrections staff revocation and document archiving are audited', () => {
  assert.match(pharmacyClosureMigration, /create or replace function public\.correct_pharmacy_counter_sale/);
  assert.match(pharmacyClosureMigration, /create or replace function public\.close_pharmacy_cash_session/);
  assert.match(pharmacyClosureMigration, /create or replace function public\.revoke_pharmacy_staff_membership/);
  assert.match(pharmacyClosureMigration, /create or replace function public\.archive_pharmacy_document/);
  assert.doesNotMatch(pharmacyFunction, /correct-sale|close-cash|revoke-staff|archive-document/);
  assert.doesNotMatch(pharmacyDashboard, /تصحيح وإلغاء|إغلاق الصندوق/);
});

test('pharmacy locations are pharmacy-owned, displayed only in public listings, and sortable by distance', () => {
  assert.match(pharmacyLocationsMigration, /create or replace function public\.update_pharmacy_location/);
  assert.match(pharmacyLocationsMigration, /auth\.jwt\(\) ->> 'app_role' is distinct from 'pharmacy'/);
  assert.match(pharmacyLocationsMigration, /latitude between -90 and 90/);
  assert.match(pharmacyLocationsMigration, /longitude between -180 and 180/);
  assert.match(pharmacyLocationsMigration, /grant execute on function public\.update_pharmacy_location[\s\S]*to authenticated/);
  assert.match(pharmacyLocationRemovalMigration, /revoke all on function public\.update_pharmacy_location[\s\S]*from public, anon, authenticated, service_role/);
  assert.match(pharmacyLocationsMigration, /create or replace view public\.public_professional_directory[\s\S]*pharmacy_address as address, latitude, longitude/);
  assert.match(pharmacyLocationsMigration, /create or replace function public\.get_doctor_workspace_pharmacies[\s\S]*'address', p\.pharmacy_address[\s\S]*'latitude', p\.latitude[\s\S]*'longitude', p\.longitude/);
  assert.doesNotMatch(pharmacyFunction, /save-location|update_pharmacy_location/);
  assert.doesNotMatch(pharmacyDashboard, /pharmacy-location-form|locationAddress|saveLocation/);
  assert.match(directoryPage, /getCurrentPosition/);
  assert.match(directoryPage, /directoryDistance/);
  assert.match(pharmacyOrderPage, /public_pharmacy_medicine_catalogue/);
  assert.doesNotMatch(pharmacyOrderPage, /submitOrder|addProduct|create-order|cart/);
  assert.match(professionalTrialMigration, /source in \('paid', 'manual_grant', 'trial'\)/);
  assert.match(professionalTrialMigration, /listing_number <= 10/);
  assert.match(professionalTrialMigration, /new\.category not in \('doctor', 'pharmacy', 'lab', 'radiology'\)/);
  assert.match(professionalTrialMigration, /new\.ends_at := new\.starts_at \+ make_interval/);
  assert.match(professionalTrialMigration, /price_dzd = case when duration_months = 1 then 1500 else 12000 end/);
  const catalogueView = professionalTrialMigration.slice(
    professionalTrialMigration.indexOf('create or replace view public.public_pharmacy_medicine_catalogue'),
    professionalTrialMigration.indexOf('create or replace view public.public_professional_directory'),
  );
  assert.doesNotMatch(catalogueView, /sale_price_dzd|purchase_price_dzd|patient_id|checkout/i);
  assert.match(professionalTrialMigration, /profile\.pharmacy_address as address, profile\.latitude, profile\.longitude/);
  assert.match(professionalTrialMigration, /subscription\.ends_at > now\(\)/);
  assert.match(doctorSharePage, /رتّب الصيدليات حسب الأقرب إليّ/);
  assert.match(doctorSharePage, /عرض موقع الصيدلية على الخريطة/);
});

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

test('database wilaya seed uses UTF-8 bytes that match every displayed option', () => {
  const names = [...wilayasSource.matchAll(/'([^']+)'/g)].map((match) => match[1]);
  assert.equal(names.length, 58);
  for (const name of names) {
    const hex = Buffer.from(name, 'utf8').toString('hex');
    assert.ok(wilayaEncodingMigration.includes(`decode('${hex}', 'hex')`), `Missing UTF-8 seed for ${name}`);
  }
  assert.match(wilayaEncodingMigration, /on conflict \(name\) do nothing/i);
});

test("Edge Function verifies a recent Firebase token and preserves existing custom claims", () => {
  assert.match(roleFunction, /verifyIdToken\(token, true\)/);
  assert.match(roleFunction, /decoded\.auth_time/);
  assert.match(roleFunction, /decoded\.uid/);
  assert.match(roleFunction, /firebaseUser\.customClaims/);
  assert.match(roleFunction, /\.\.\.previousClaims/);
  assert.match(roleFunction, /role:\s*'authenticated'/);
  assert.match(roleFunction, /allowedRoles/);
  assert.match(roleFunction, /'patient', 'doctor', 'lab', 'pharmacy', 'radiology'/);
  assert.match(roleFunction, /provision_profile/);
  assert.match(roleFunction, /Profile provisioning failed', \{ code: errorCode \}/);
  assert.match(roleFunction, /رمز الخطأ \$\{errorCode\}/);
  assert.match(roleFunction, /setCustomUserClaims/);
});

test('registration can safely retry provisioning for the already-authenticated Firebase identity', () => {
  assert.match(authPage, /action\?: 'login' \| 'retry-provisioning'/);
  assert.match(authPage, /onAuthStateChanged\(auth/);
  assert.match(authPage, /token\.claims\.app_role \? null : user/);
  assert.match(authPage, /getFirebaseAuth\(\)\?\.currentUser/);
  assert.match(authPage, /يجب الاطلاع على سياسة الخصوصية والموافقة عليها قبل إكمال الحساب/);
  assert.match(authPage, /استكمال إنشاء ملف الحساب/);
  assert.match(authPage, /إعادة محاولة إكمال الحساب/);
  assert.match(authPage, /finishRegistration\(user\)/);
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

test('professional subscriptions are visible from category selection and professional workspaces', () => {
  // The category picker shows names only; prices live on the plans page.
  assert.doesNotMatch(authPage, /1500 دج|شهر مجاني|مراجعة المستندات/);
  assert.match(authPage, /password !== passwordConfirmation/);
  assert.doesNotMatch(authPage, /شهر مجاني بعد اعتماد الحساب|تفاصيل اشتراك/);
  assert.doesNotMatch(authPage, /status: 'قيد المراجعة'/);
  assert.match(phase2Ui, /professionalPlanAudience[\s\S]*?href: `\/plans#plans-\$\{planAudience\}`/);
  assert.match(doctorLocale, /'الاشتراك والأسعار': \['الاشتراك والأسعار', 'Abonnement et tarifs', 'Subscription & pricing'\]/);
});

test('Firebase Hosting static export preserves the normal Next.js config and disables runtime image optimization', () => {
  assert.match(nextConfig, /process\.env\.FIREBASE_STATIC_EXPORT === 'true'/);
  assert.match(nextConfig, /output:\s*'export'/);
  assert.match(nextConfig, /images:\s*\{\s*unoptimized:\s*true\s*\}/);
  assert.match(firebaseHostingConfig, /"public":\s*"out"/);
  assert.match(firebaseHostingConfig, /"cleanUrls":\s*true/);
  assert.match(appManifest, /export const dynamic = 'force-static'/);
});

test("sign-in repairs Firebase claims from the server-owned profile before the RLS profile read", () => {
  assert.match(claimSyncFunction, /auth\.verifyIdToken\(token, true\)/);
  assert.match(claimSyncFunction, /'patient', 'doctor', 'lab', 'pharmacy', 'doctor_staff', 'radiology'/);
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

test('auth keeps sessions on this device and workspaces provide confirmed sign-out', () => {
  assert.match(firebaseLibrary, /await setPersistence\(auth, browserLocalPersistence\);[\s\S]*?signInWithEmailAndPassword/);
  assert.match(firebaseLibrary, /await setPersistence\(auth, browserLocalPersistence\);[\s\S]*?return signInWithPhoneNumber/);
  assert.match(phase2Ui, /window\.confirm\(confirmation\)/);
  assert.match(phase2Ui, /await signOutCurrentUser\(\);[\s\S]*?router\.replace\('\/auth\?mode=login'\)/);
  assert.match(phase2Ui, /لن يُحذف حسابك أو بياناتك/);
  assert.doesNotMatch(authPage, /شهر مجاني بعد اعتماد الحساب/);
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
  assert.match(authPage, /message\.action === 'retry-provisioning' \? void retryRegistration\(\) : changeMode\('login'\)/);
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
  assert.match(adminFunction, /'Access-Control-Allow-Headers':\s*'[^']*x-firebase-token'/);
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

test('privileged admin requests require trusted claims, TOTP, and recent auth without requiring a user profile', () => {
  assert.match(adminFunction, /verifyIdToken\(token, true\)/);
  assert.match(adminFunction, /decoded\.admin !== true/);
  assert.match(adminFunction, /sign_in_second_factor === 'totp'/);
  assert.match(adminFunction, /auth_time[\s\S]*?<= 3600/);
  assert.match(adminFunction, /firebaseUser\.customClaims\?\.admin !== true/);
  assert.match(adminFunction, /if \(profile && profile\.status !== 'ready'\)/);
  assert.match(adminFunction, /decoded\.admin !== true && !hasProfileClaims/);
  assert.match(adminFunction, /decoded\.role !== 'authenticated' \|\| !profileRoles\.has\(decoded\.app_role\)/);
  assert.match(adminFunction, /decoded\.role !== 'authenticated' \|\| !professionalRoles\.has\(decoded\.app_role\)/);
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
  assert.match(adminPage, /function normalizeTotpCode/);
  assert.match(adminPage, /setTotpCode\(normalizeTotpCode\(event\.target\.value\)\)/);
  assert.match(adminPage, /onInvalid=\{\(\) => setError\('أدخل رمز المصادقة كاملاً، 6 أرقام\.'\)\}/);
  assert.match(verificationPage, /functions\.invoke\('admin-operations'/);
  assert.match(authPage, /href="\/verification"/);
});

test('admin login route reuses the existing MFA gate and returns authorized users to the dashboard', () => {
  assert.match(adminRoute, /return <AdminConsole \/>/);
  assert.match(adminLoginRoute, /return <AdminConsole redirectAfterMfa \/>/);
  assert.match(adminPage, /useState<SessionState>\(redirectAfterMfa \? 'signed-out' : 'checking'\)/);
  assert.doesNotMatch(adminPage, /syncProfileClaims\(nextUser\)/);
  assert.match(adminPage, /token\.claims\.admin !== true/);
  assert.match(adminPage, /token\.claims\.firebase/);
  assert.match(adminPage, /sign_in_second_factor === 'totp'/);
  assert.match(adminPage, /setError\(getErrorMessage\(caught\)\);\s+setSessionState\('auth-error'\)/);
  assert.match(adminPage, /إعادة المحاولة دون تسجيل الدخول مجدداً/);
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

test('all verified professional categories including radiology receive one free month on approval', () => {
  assert.match(professionalTrialMigration, /new\.category not in \('doctor', 'pharmacy', 'lab', 'radiology'\)/);
  assert.match(professionalTrialMigration, /when \(new\.status = 'ready' and old\.status <> 'ready'\)/);
  assert.match(professionalTrialMigration, /plan_key = new\.category::text \|\| '-professional-monthly'/);
  assert.match(professionalTrialMigration, /now\(\) \+ interval '1 month', 'trial'/);
  assert.match(professionalTrialMigration, /create unique index if not exists subscriptions_one_professional_trial_per_user_idx/);
  assert.match(professionalTrialMigration, /on conflict \(user_id\) where source = 'trial' do nothing/);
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
  assert.match(professionalTrialMigration, /selected_plan\.audience = applicant\.category::text and applicant\.category in \('doctor', 'pharmacy', 'lab', 'radiology'\)/);
  assert.match(manualSubmit, /if not eligible then[\s\S]*?هذه الخطة غير متاحة لفئة حسابك/);
  assert.match(manualSubmit, /'processing', 'awaiting_manual_review'/);
  assert.doesNotMatch(manualSubmit, /insert into public\.subscriptions/i);
  assert.match(reviewRpc, /if p_decision = 'approved' then[\s\S]*?insert into public\.subscriptions/i);
  assert.match(adminFunction, /'doctor', 'pharmacy', 'lab', 'radiology'/);
  assert.match(adminFunction, /\[1, 12\]\.includes\(Number\(body\.duration_months\)\)/);
  assert.match(adminOperationsUi, /<option value=\{12\}>سنة<\/option>/);
  assert.match(publicPlansPage, /'doctor', 'pharmacy', 'lab'/);
  assert.match(publicPlansPage, /plan\.description/);
  assert.match(publicPlansPage, /رفعه لا يفعّل الاشتراك/);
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
  assert.match(professionalTrialMigration, /target\.category not in \('doctor', 'lab', 'pharmacy', 'radiology'\)/);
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

test('public payment UI offers Chargily and manual transfer with server-verified status', () => {
  assert.match(publicPlanReadMigration, /grant select \(enabled\) on public\.subscription_plans to anon, authenticated/i);
  assert.match(publicPlansPage, /accountNumber/);
  assert.doesNotMatch(publicPlansPage, /aria-label="تعليمات التحويل"/);
  assert.match(publicPlansPage, /الاشتراك الآن/);
  assert.match(publicPlansPage, /user\?\.email \|\| user\?\.phoneNumber/);
  assert.match(publicPlansPage, /<details open/);
  assert.match(publicPlansPage, /manual-transfer/);
  assert.match(publicPlansPage, /تم استلام إثبات التحويل\. سيبقى الاشتراك قيد المراجعة ولن يتفعّل إلا بعد موافقة الإدارة/);
  assert.match(publicPlansPage, /يُفعّل الاشتراك تلقائياً بعد تأكيد الدفع من Chargily/);
  assert.match(publicPlansPage, /pay\.chargily\.dz/);
  assert.match(publicPlansPage, /chargily-checkout/);
  assert.ok(publicPlansPage.includes('(\\/test)?\\/checkouts'));
  assert.match(publicPlansPage, /username \|\| checkoutUrl\.password/);
  assert.match(read('app', 'payment', 'result', 'page.tsx'), /قيد مراجعة الإدارة/);
  assert.match(read('app', 'payment', 'result', 'page.tsx'), /manual-transfer/);
  assert.match(read('app', 'payment', 'result', 'page.tsx'), /قيد مراجعة الإدارة/);
  assert.match(read('app', 'payment', 'result', 'page.tsx'), /chargily-checkout/);
  assert.match(read('app', 'payment', 'result', 'page.tsx'), /توقيع إشعار Chargily/);
  assert.match(read('app', 'payment', 'result', 'page.tsx'), /subscription-status/);
  assert.doesNotMatch(read('app', 'payment', 'result', 'page.tsx'), /get\(['"](?:status|checkout\.paid)['"]\)|setActive/);
  assert.match(read('supabase', 'config.toml'), /\[functions\.chargily-checkout\]\s+verify_jwt = false/);
  assert.match(read('supabase', 'config.toml'), /\[functions\.chargily-webhook\]\s+verify_jwt = false/);
  assert.equal(existsSync(join(process.cwd(), 'supabase', 'functions', '_shared', 'payment-provider.ts')), false);
});

test('Chargily signatures authenticate the exact raw payload and reject malformed signatures', async () => {
  const secret = 'chargily-test-secret';
  const payload = new TextEncoder().encode('{"id":"evt_test","type":"checkout.paid"}');
  const signature = createHmac('sha256', secret).update(payload).digest('hex');
  assert.equal(await verifyChargilySignature(payload, signature, secret), true);
  assert.equal(await verifyChargilySignature(new TextEncoder().encode('{"id":"evt_other"}'), signature, secret), false);
  assert.equal(await verifyChargilySignature(payload, 'not-a-signature', secret), false);
  assert.equal(await verifyChargilySignature(payload, signature, ''), false);
});

test('Chargily checkout and webhook keep test and live apart and activate only signed, matching payment events', () => {
  const eventRpc = chargilyMigration.slice(chargilyMigration.indexOf('create or replace function public.apply_chargily_checkout_event'));
  assert.match(chargilyCheckoutFunction, /mode !== 'test' && mode !== 'live'/);
  assert.match(chargilyCheckoutFunction, /mode === 'live' && secretKey\.startsWith\('test_'\)/);
  assert.match(chargilyCheckoutFunction, /https:\/\/pay\.chargily\.net\/test\/api\/v2/);
  assert.match(chargilyCheckoutFunction, /checkout\.livemode !== \(mode === 'live'\)/);
  assert.match(chargilyCheckoutFunction, /checkout\.amount !== attempt\.amount_dzd/);
  assert.match(chargilyWebhookFunction, /verifyChargilySignature\(rawBody, signature, secretKey\)/);
  assert.match(chargilyWebhookFunction, /request\.body\?\.getReader\(\)/);
  assert.doesNotMatch(chargilyWebhookFunction, /request\.arrayBuffer\(\)/);
  assert.match(chargilyWebhookFunction, /String\(event\.livemode\) !== String\(liveMode\)/);
  assert.match(chargilyWebhookFunction, /p_livemode: liveMode/);
  const liveMigration = read('supabase', 'migrations', '043_chargily_live_mode.sql');
  assert.match(liveMigration, /auth\.role\(\) is distinct from 'service_role'/);
  assert.match(liveMigration, /amount_dzd = p_amount/);
  assert.match(liveMigration, /on conflict \(provider_event_id\) do nothing/);
  assert.match(eventRpc, /on conflict \(provider_event_id\) do nothing/i);
  assert.match(eventRpc, /p_livemode is distinct from false/i);
  assert.match(eventRpc, /amount_dzd = p_amount/i);
  assert.match(eventRpc, /currency = lower\(p_currency\)/i);
  assert.match(eventRpc, /p_event_type = 'checkout\.paid' and p_provider_status = 'paid'/i);
  assert.match(eventRpc, /insert into public\.subscriptions/i);
  assert.match(eventRpc, /metadata_attempt_id/);
  assert.match(eventRpc, /metadata_user_id/);
  assert.match(eventRpc, /metadata_plan_id/);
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
  // Contacts come only from the opt-in professional profile, never from account credentials.
  const profileView = read('supabase', 'migrations', '042_professional_profiles.sql');
  const publicColumns = profileView.slice(profileView.indexOf('create or replace view public.public_professional_directory'));
  assert.doesNotMatch(publicColumns, /profile\.(email|phone|professional_code)\b|medical|patient/i);
  assert.match(publicColumns, /profile\.status = 'ready'[\s\S]*profile\.directory_visible[\s\S]*subscriptions/);
  assert.match(profileView, /revoke all on table public\.professional_profiles from public, anon, authenticated/);
  assert.match(directoryPage, /const baseColumns = 'display_name, category, wilaya, specialty, address, latitude, longitude'/);
  assert.doesNotMatch(directoryPage, /email|user_id|medical/i);
  assert.match(directoryPage, /البحث في الدليل/);
  assert.match(directoryPage, /الصيدليات/);
  assert.match(phase2Ui, /label: 'الصيدليات'/);
  assert.match(phase2Ui, /\/directory\?category=pharmacy/);
  assert.match(adminOperationsUi, /لا يُنشر بريد الحساب أو Firebase UID أو أي معلومة طبية/);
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
  assert.match(doctorSharePage, /رمز موافقة المريض/);
  assert.match(doctorSharePage, /get_doctor_prescription_patient/);
});

test('prescription patient identity is matched to consent before save and included in print preview', () => {
  assert.match(prescriptionPatientIdentityMigration, /upper\(patient\.patient_code\) = normalized_patient_code/);
  assert.match(prescriptionPatientIdentityMigration, /pa\.doctor_id = requesting_doctor/);
  assert.match(prescriptionPatientIdentityMigration, /pa\.used_at is null[\s\S]*?pa\.expires_at > now\(\)/);
  assert.match(prescriptionPatientIdentityMigration, /perform public\.resolve_doctor_prescription_recipient\(p_authorization_hash, p_patient_code\)/);
  assert.match(prescriptionPatientIdentityMigration, /revoke all on function public\.create_doctor_prescription_batch\(text, jsonb, text\)[\s\S]*?from public, anon, authenticated/i);
  assert.match(prescriptionPatientIdentityMigration, /grant execute on function public\.get_doctor_prescription_patient\(text, text\),[\s\S]*?to authenticated/i);
  assert.match(doctorSharePage, /\.rpc\('get_doctor_prescription_patient'/);
  assert.match(doctorSharePage, /\.rpc\('create_doctor_prescription_batch_for_patient'/);
  assert.match(doctorSharePage, /doctorName: auth\.profile\?\.full_name/);
  assert.match(doctorSharePage, /patientCode: recipient\.patient_code/);
  assert.match(doctorSharePage, /printedPrescription\.doctorName/);
  assert.match(doctorSharePage, /printedPrescription\.doctorCode/);
  assert.match(doctorSharePage, /printedPrescription\.patientName/);
  assert.match(doctorSharePage, /printedPrescription\.patientCode/);
  assert.match(doctorSharePage, /onClick=\{printPrescription\}/);
  assert.match(doctorSharePage, /طباعة الوصفة \/ حفظ PDF/);
});

test('doctor activity RPC returns only verified-doctor aggregates and safe prescription fields', () => {
  assert.match(doctorActivityMigration, /create or replace function public\.get_doctor_prescription_activity\(\)/);
  assert.match(doctorActivityMigration, /security definer/i);
  assert.match(doctorActivityMigration, /set search_path = ''/i);
  assert.match(doctorActivityMigration, /auth\.jwt\(\) ->> 'app_role' is distinct from 'doctor'/);
  assert.match(doctorActivityMigration, /p\.category = 'doctor'[\s\S]*?p\.status = 'ready'/);
  assert.match(doctorActivityMigration, /today_count/);
  assert.match(doctorActivityMigration, /active_authorizations_count/);
  assert.match(doctorActivityMigration, /recent_prescriptions/);
  assert.match(doctorActivityMigration, /m\.source = 'doctor'[\s\S]*?m\.prescribed_by = requesting_doctor/);
  assert.match(doctorActivityMigration, /m\.name,[\s\S]*?m\.dosage,[\s\S]*?m\.instructions,[\s\S]*?m\.frequency_per_day,[\s\S]*?m\.start_date,[\s\S]*?m\.end_date,[\s\S]*?m\.created_at/);
  assert.doesNotMatch(doctorActivityMigration, /patient_id|structured_values|file_path|code_hash/);
  assert.match(doctorActivityMigration, /revoke all on function public\.get_doctor_prescription_activity\(\)[\s\S]*?from public, anon, authenticated/);
  assert.match(doctorActivityMigration, /grant execute on function public\.get_doctor_prescription_activity\(\)[\s\S]*?to authenticated/);
  assert.match(doctorSharePage, /\.rpc\('get_doctor_prescription_activity'\)/);
  assert.match(doctorSharePage, /window\.print\(\)/);
  assert.match(doctorSharePage, /downloadLabResult/);
  assert.match(doctorSharePage, /resolve_patient_share_code/);
  assert.match(doctorSharePage, /استُهلكت موافقته لمرة واحدة/);
});

test('doctor professional profiles use narrow JWT-derived RPC updates and privacy-safe auditing', () => {
  assert.match(doctorProfessionalProfileMigration, /create or replace function public\.get_doctor_professional_profile/i);
  assert.match(doctorProfessionalProfileMigration, /create or replace function public\.update_doctor_professional_profile\s*\(\s*p_wilaya text,\s*p_specialty text,\s*p_visible boolean/i);
  assert.match(doctorProfessionalProfileMigration, /auth\.jwt\(\)\s*->>\s*'sub'/i);
  assert.match(doctorProfessionalProfileMigration, /auth\.jwt\(\)\s*->>\s*'app_role'\s+is distinct from 'doctor'/i);
  assert.match(doctorProfessionalProfileMigration, /category\s*=\s*'doctor'[\s\S]*?status\s*=\s*'ready'/i);
  assert.match(doctorProfessionalProfileMigration, /length\(next_specialty\)\s+not between 2 and 120/i);
  assert.match(doctorProfessionalProfileMigration, /length\(next_wilaya\).*?between 2 and 80/i);
  assert.match(doctorProfessionalProfileMigration, /from public\.algerian_wilayas where name = next_wilaya/i);
  assert.match(doctorProfessionalProfileMigration, /revoke insert, update, delete on table public\.profiles/i);
  assert.match(doctorProfessionalProfileMigration, /grant execute on function public\.update_doctor_professional_profile[\s\S]*?to authenticated/i);
  assert.match(doctorProfessionalProfileMigration, /changed_fields/i);
  assert.match(doctorProfessionalProfileMigration, /visibility_before[\s\S]*?visibility_after/i);
  assert.doesNotMatch(doctorProfessionalProfileMigration, /email|phone|license|patient_id|file_path/i);
  assert.match(doctorSharePage, /الملف المهني/);
  assert.match(doctorSharePage, /get_doctor_professional_profile/);
  assert.match(doctorSharePage, /update_doctor_professional_profile/);
  assert.match(doctorSharePage, /معاينة الخصوصية/);
  assert.match(doctorSharePage, /النشر في الدليل العام/);
  assert.match(doctorSharePage, /لن ينشر الهاتف أو البريد أو الوثائق/i);
  assert.match(doctorSharePage, /canPublishProfessionalProfile = auth\.profile\?\.status === 'ready' && professionalProfile\?\.status === 'ready'/);
  assert.match(doctorSharePage, /disabled=\{!canPublishProfessionalProfile \|\| profileSaving\}/);
  assert.match(doctorSharePage, /النشر غير متاح حتى تكتمل مراجعة الحساب المهني/);
  assert.match(doctorSharePage, /حالة الحفظ الحالية/);
  assert.match(doctorSharePage, /النشر محفوظ، لكن الدليل محجوب حتى جاهزية الحساب/);
  assert.match(doctorSharePage, /حالة النموذج/);
  assert.match(doctorSharePage, /تغييرات غير محفوظة/);
  assert.match(doctorSharePage, /compactRestrictedDoctor=\{!auth\.loading && !auth\.user\}/);
  assert.match(phase2Ui, /role-visual-stage--restricted/);
  assert.match(appStyles, /\.role-visual-stage--restricted \.role-visual-object \{ flex-basis: 60px; height: 60px; \}/);
});

test('expanded doctor workspace uses real consented RPC-backed appointments, dossier, prescriptions and lab requests', () => {
  assert.match(doctorWorkspaceMigration, /create table public\.doctor_appointments/);
  assert.match(doctorWorkspaceMigration, /create table public\.doctor_availability_slots/);
  assert.match(doctorWorkspaceMigration, /create table public\.doctor_leave_days/);
  assert.match(doctorWorkspaceMigration, /duration_minutes integer not null check \(duration_minutes in \(15, 20, 30, 45, 60\)\)/);
  assert.match(doctorWorkspaceMigration, /mode text not null check \(mode in \('in_person', 'remote'\)\)/);
  assert.match(doctorWorkspaceMigration, /status text not null default 'pending'[\s\S]*?check \(status in \('pending', 'confirmed', 'changed', 'rejected', 'canceled', 'completed', 'no_show'\)\)/);
  assert.match(doctorWorkspaceMigration, /create table public\.doctor_consultations/);
  assert.match(doctorWorkspaceMigration, /create table public\.doctor_private_notes/);
  assert.match(doctorWorkspaceMigration, /create table public\.doctor_lab_requests/);
  assert.match(doctorWorkspaceMigration, /create table public\.doctor_prescription_dispatches/);
  assert.match(doctorWorkspaceMigration, /create or replace function public\.get_doctor_patient_dossier/);
  assert.match(doctorWorkspaceMigration, /create or replace function public\.save_doctor_consultation/);
  assert.match(doctorWorkspaceMigration, /create or replace function public\.create_doctor_prescription_batch/);
  assert.match(doctorWorkspaceMigration, /create or replace function public\.create_doctor_lab_request/);
  assert.match(doctorWorkspaceMigration, /auth\.jwt\(\) ->> 'app_role' is distinct from 'doctor'/);
  assert.match(doctorWorkspaceMigration, /p\.category = 'doctor'[\s\S]*?p\.status = 'ready'/);
  assert.doesNotMatch(doctorWorkspaceMigration, /patient_phone|email|phone/);
  assert.match(doctorWorkspaceMigration, /revoke all on function public\.create_doctor_patient_consent[\s\S]*?from public, anon/);
  assert.match(doctorWorkspaceMigration, /grant execute on function public\.create_doctor_patient_consent[\s\S]*?to authenticated/);

  assert.match(doctorSharePage, /const requestedDate = calendarDate/);
  assert.match(doctorSharePage, /rpc\('get_doctor_workspace_dashboard', \{ p_date: calendarDate \}\)/);
  assert.match(doctorSharePage, /setDashboardDate\(requestedDate\)/);
  assert.match(doctorSharePage, /dashboardDateIsToday = dashboardDate !== null && dashboardDate === todayLocal\(\)/);
  assert.match(doctorSharePage, /dashboardDateLabel = dashboardDate/);
  assert.match(doctorSharePage, /if \(dashboardLoading\) return '…';[\s\S]*if \(dashboardError \|\| !dashboard \|\| value === undefined\) return '—'/);
  assert.match(doctorSharePage, /dashboardError \? 'Réessayer' : 'Actualiser'/);
  assert.match(doctorSharePage, /التسلسل الزمني/);
  assert.match(doctorSharePage, /ملء قالب SOAP/);
  assert.match(doctorSharePage, /قوالب الطبيب/);
  assert.match(doctorSharePage, /طلبات التحاليل/);
  assert.match(doctorSharePage, /اتجاهات النتائج/);
  assert.match(doctorSharePage, /window\.print\(\)/);
  assert.match(doctorSharePage, /get_doctor_workspace_dashboard/);
  assert.match(doctorSharePage, /get_doctor_patient_dossier/);
  assert.match(doctorSharePage, /create_doctor_prescription_batch/);
  assert.match(doctorSharePage, /create_doctor_lab_request/);
  assert.match(medicationWorkspace, /issueWorkspaceConsent/);
  assert.match(medicationWorkspace, /إذن ملف طبي للطبيب/);
  assert.match(patientMedicalDataFunction, /issue_workspace_consent/);
  assert.match(read('app', 'pharmacy', 'page.tsx'), /updateAvailability/);
  assert.doesNotMatch(read('app', 'pharmacy', 'page.tsx'), /recordSale|البيع عند الكاونتر/);
  assert.match(read('app', 'lab', 'page.tsx'), /get_lab_workspace_requests/);
});

test('doctor statistics use bounded local-date ranges and doctor-scoped aggregates only', () => {
  assert.match(doctorStatisticsMigration, /create or replace function public\.get_doctor_workspace_statistics\s*\(\s*p_start date,\s*p_end date/i);
  assert.match(doctorStatisticsMigration, /security definer[\s\S]*?set search_path = ''/i);
  assert.match(doctorStatisticsMigration, /auth\.role\(\) is distinct from 'authenticated'/i);
  assert.match(doctorStatisticsMigration, /auth\.jwt\(\) ->> 'app_role' is distinct from 'doctor'/i);
  assert.match(doctorStatisticsMigration, /p\.category = 'doctor'[\s\S]*?p\.status = 'ready'/i);
  assert.match(doctorStatisticsMigration, /p_end - p_start > 30/);
  assert.match(doctorStatisticsMigration, /'Africa\/Algiers'/);
  assert.match(doctorStatisticsMigration, /a\.doctor_id = requesting_doctor/);
  assert.match(doctorStatisticsMigration, /c\.doctor_id = requesting_doctor/);
  assert.match(doctorStatisticsMigration, /r\.doctor_id = requesting_doctor/);
  assert.match(doctorStatisticsMigration, /m\.source = 'doctor'[\s\S]*?m\.prescribed_by = requesting_doctor/);
  assert.match(doctorStatisticsMigration, /first_visits\.first_appointment/);
  assert.match(doctorStatisticsMigration, /canceled_count \+ rejected_count/);
  assert.match(doctorStatisticsMigration, /'daily', daily_statistics/);
  assert.doesNotMatch(doctorStatisticsMigration, /patient_name|patient_code|email|phone|diagnosis|file_path/i);
  assert.match(doctorStatisticsMigration, /revoke all on function public\.get_doctor_workspace_statistics\(date, date\)[\s\S]*?from public, anon, authenticated/i);
  assert.match(doctorStatisticsMigration, /grant execute on function public\.get_doctor_workspace_statistics\(date, date\)[\s\S]*?to authenticated/i);
  assert.match(doctorSharePage, /\.rpc\('get_doctor_workspace_statistics'/);
  assert.match(doctorSharePage, /إحصاءات/);
  assert.match(doctorSharePage, /تصدير CSV/);
  assert.match(doctorSharePage, /طباعة \/ حفظ PDF/);
  assert.match(doctorSharePage, /doctor-statistics-\$\{statistics\.start_date\}/);
});

test('doctor follow-up booking requires consent and an available conflict-free slot atomically', () => {
  assert.match(doctorFollowUpMigration, /create or replace function public\.get_doctor_follow_up_slots\(p_date date\)/i);
  assert.match(doctorFollowUpMigration, /create or replace function public\.create_doctor_follow_up_appointment\s*\(\s*p_consent_id uuid,\s*p_slot_id uuid,\s*p_follow_up_date date,\s*p_mode text/i);
  assert.match(doctorFollowUpMigration, /auth\.role\(\) is distinct from 'authenticated'[\s\S]*?app_role' is distinct from 'doctor'[\s\S]*?p\.status = 'ready'/i);
  assert.match(doctorFollowUpMigration, /c\.id = p_consent_id and c\.doctor_id = requesting_doctor[\s\S]*?c\.revoked_at is null and c\.expires_at > now\(\)/i);
  assert.match(doctorFollowUpMigration, /s\.id = p_slot_id and s\.doctor_id = requesting_doctor and s\.status = 'available'[\s\S]*?for update/i);
  assert.match(doctorFollowUpMigration, /pg_advisory_xact_lock/);
  assert.match(doctorFollowUpMigration, /a\.starts_at < slot_row\.ends_at[\s\S]*?a\.starts_at \+ make_interval\(mins => a\.duration_minutes\) > slot_row\.starts_at/);
  assert.match(doctorFollowUpMigration, /doctor_leave_days/);
  assert.match(doctorFollowUpMigration, /'confirmed',\s*'متابعة بعد الاستشارة',\s*false/i);
  assert.match(doctorFollowUpMigration, /saved_consultation_id := public\.save_doctor_consultation\([\s\S]*?saved_appointment_id := public\.create_doctor_follow_up_appointment\([\s\S]*?return jsonb_build_object/i);
  assert.match(doctorFollowUpMigration, /revoke all on function public\.get_doctor_follow_up_slots\(date\),[\s\S]*?public\.save_doctor_consultation_with_follow_up[\s\S]*?from public, anon, authenticated/i);
  assert.match(doctorFollowUpMigration, /grant execute on function public\.get_doctor_follow_up_slots\(date\),[\s\S]*?public\.save_doctor_consultation_with_follow_up[\s\S]*?to authenticated/i);
  assert.match(doctorSharePage, /\.rpc\('get_doctor_follow_up_slots'/);
  assert.match(doctorSharePage, /\.rpc\('save_doctor_consultation_with_follow_up'/);
  assert.match(doctorSharePage, /اختر تاريخ المتابعة وفتحة متاحة قبل الحفظ/);
  assert.match(doctorSharePage, /احجز موعد المتابعة عند حفظ الاستشارة/);
  assert.match(doctorSharePage, /لا يُرسل النظام تذكيراً آلياً للمريض/);
});

test('doctor referrals use separate patient-granted scope and cannot disclose the full dossier', () => {
  assert.match(doctorReferralsMigration, /create table public\.doctor_referral_consents/i);
  assert.match(doctorReferralsMigration, /create table public\.doctor_referrals/i);
  assert.match(doctorReferralsMigration, /source_consent_id uuid references public\.doctor_patient_consents/i);
  assert.match(doctorReferralsMigration, /referral_consent_id uuid not null (?:unique )?references public\.doctor_referral_consents/i);
  assert.match(doctorReferralsMigration, /create or replace function public\.create_doctor_referral_consent[\s\S]*?app_role' is distinct from 'patient'[\s\S]*?p\.status = 'ready'[\s\S]*?p\.category = 'doctor' and p\.status = 'ready'/i);
  assert.match(doctorReferralsMigration, /create or replace function public\.create_doctor_referral\([\s\S]*?c\.purpose in \('workspace', 'consultation'\)[\s\S]*?c\.revoked_at is null and c\.expires_at > now\(\)/i);
  assert.match(doctorReferralsMigration, /c\.patient_id = source_consent\.patient_id[\s\S]*?c\.doctor_id <> requesting_doctor[\s\S]*?c\.used_at is null and c\.revoked_at is null and c\.expires_at > now\(\)[\s\S]*?for update/i);
  assert.match(doctorReferralsMigration, /update public\.doctor_referral_consents[\s\S]*?set used_at = now\(\)/i);
  assert.match(doctorReferralsMigration, /create or replace function public\.get_doctor_referrals[\s\S]*?c\.revoked_at is null/);
  assert.match(doctorReferralsMigration, /create or replace function public\.respond_to_doctor_referral[\s\S]*?r\.receiving_doctor_id = requesting_doctor[\s\S]*?r\.status = 'pending'[\s\S]*?c\.revoked_at is null/i);
  assert.match(doctorReferralsMigration, /alter table public\.doctor_referrals enable row level security/i);
  assert.match(doctorReferralsMigration, /revoke all on table public\.doctor_referral_consents, public\.doctor_referrals, public\.doctor_referral_events[\s\S]*?from public, anon, authenticated/i);
  assert.match(doctorReferralsMigration, /revoke all on function public\.create_doctor_referral_consent[\s\S]*?from public, anon, authenticated/i);
  assert.match(doctorReferralsMigration, /grant execute on function public\.create_doctor_referral_consent[\s\S]*?to authenticated/i);
  assert.match(doctorReferralsMigration, /set status = 'revoked', updated_at = now\(\)/i);
  assert.match(patientMedicalDataFunctionSource, /issue_referral_consent: 'create_doctor_referral_consent'/);
  assert.match(patientMedicalDataFunctionSource, /revoke_referral_consent: 'revoke_patient_doctor_referral_consent'/);
  assert.match(medicationWorkspace, /إذن إحالة محدود لطبيب آخر/);
  assert.match(medicationWorkspace, /list_referral_consents/);
  assert.match(doctorSharePage, /create_doctor_referral/);
  assert.match(doctorSharePage, /get_doctor_referrals/);
  assert.match(doctorSharePage, /respond_to_doctor_referral/);
  assert.match(doctorSharePage, /لا تمنح الإحالة المستقبِل فتح الملف الطبي الكامل/);
});

test('doctor-patient messages are participant-bound, text-only and closed-thread safe', () => {
  assert.match(doctorMessagingMigration, /create table public\.doctor_patient_conversations/i);
  assert.match(doctorMessagingMigration, /create table public\.doctor_patient_messages/i);
  assert.match(doctorMessagingMigration, /where status = 'active'/i);
  assert.match(doctorMessagingMigration, /body text not null check \(length\(trim\(body\)\) between 1 and 4000\)/i);
  assert.match(doctorMessagingMigration, /create or replace function public\.start_doctor_conversation[\s\S]*?app_role' is distinct from 'patient'[\s\S]*?p\.category = 'doctor' and p\.status = 'ready'/i);
  assert.match(doctorMessagingMigration, /create or replace function public\.get_doctor_patient_messages[\s\S]*?c\.patient_id = requesting_account[\s\S]*?c\.doctor_id = requesting_account/i);
  assert.match(doctorMessagingMigration, /update public\.doctor_patient_messages[\s\S]*?sender_id <> requesting_account and read_at is null/i);
  assert.match(doctorMessagingMigration, /create or replace function public\.send_doctor_patient_message[\s\S]*?c\.status = 'active'/i);
  assert.match(doctorMessagingMigration, /length\(trim\(p_body\)\) not between 1 and 4000[\s\S]*?interval '5 minutes'/i);
  assert.match(doctorMessagingMigration, /create or replace function public\.close_doctor_patient_conversation[\s\S]*?status = 'closed'[\s\S]*?patient_id = requesting_account[\s\S]*?doctor_id = requesting_account/i);
  assert.match(doctorMessagingMigration, /alter table public\.doctor_patient_conversations enable row level security/i);
  assert.match(doctorMessagingMigration, /revoke all on table public\.doctor_patient_conversations, public\.doctor_patient_messages[\s\S]*?from public, anon, authenticated/i);
  assert.match(doctorMessagingMigration, /grant execute on function public\.start_doctor_conversation\(text\),[\s\S]*?public\.get_patient_doctor_conversations\(\)[\s\S]*?to authenticated/i);
  assert.match(patientMedicalDataFunctionSource, /start_conversation: 'start_doctor_conversation'/);
  assert.match(patientMedicalDataFunctionSource, /send_message: 'send_doctor_patient_message'/);
  assert.match(medicationWorkspace, /الرسائل ليست للطوارئ الطبية، ولا تضمن رداً فورياً/);
  assert.match(doctorSharePage, /get_doctor_patient_conversations/);
  assert.match(doctorSharePage, /send_doctor_patient_message/);
  assert.match(doctorSharePage, /لا تتضمن مرفقات أو إشعارات فورية/);
});

test('doctor appointment views filter real records and do not imply attendance or video calling', () => {
  assert.match(doctorSharePage, /useState<'calendar' \| 'list' \| 'time'>/);
  assert.match(doctorSharePage, /appointmentSearch\.trim\(\)/);
  assert.match(doctorSharePage, /تصفية المواعيد حسب الحالة/);
  assert.match(doctorSharePage, /لا يثبت حضور المريض/);
  assert.match(doctorSharePage, /سجل سابق عن بُعد — التواصل عبر الرسائل النصية فقط/);
  assert.doesNotMatch(doctorSharePage, /<option value="remote">/);
  assert.doesNotMatch(doctorSharePage, /جدولة، قبول، إلغاء، No-show وتذكيرات/);
});

test('doctor cabinet settings are verified-doctor only and remote calling is replaced by messages', () => {
  assert.match(doctorCabinetMigration, /create table public\.doctor_cabinet_settings/i);
  assert.match(doctorCabinetMigration, /create or replace function public\.get_doctor_cabinet_settings[\s\S]*?app_role' is distinct from 'doctor'[\s\S]*?p\.category = 'doctor' and p\.status = 'ready'/i);
  assert.match(doctorCabinetMigration, /create or replace function public\.save_doctor_cabinet_settings[\s\S]*?p_consultation_duration not in \(15, 20, 30, 45, 60\)[\s\S]*?jsonb_typeof\(normalized_hours\) <> 'object'/i);
  assert.match(doctorCabinetMigration, /create trigger doctor_appointments_message_only_mode[\s\S]*?execute function public\.reject_new_remote_doctor_appointments/i);
  assert.match(doctorCabinetMigration, /new\.status not in \('canceled', 'rejected'\)/i);
  assert.match(doctorSharePage, /save_doctor_cabinet_settings/);
  assert.match(doctorSharePage, /إدارة العيادة/);
  assert.match(doctorSharePage, /p_mode: 'in_person'/);
  assert.doesNotMatch(doctorSharePage, /followUpMode/);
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
  assert.match(pharmacyMigration, /create or replace function public\.save_pharmacy_inventory[\s\S]*?auth\.role\(\) is distinct from 'service_role'/i);
  assert.match(pharmacyProfessionalPortalMigration, /create or replace function public\.record_pharmacy_counter_sale[\s\S]*?auth\.role\(\) is distinct from 'service_role'/i);
  assert.match(pharmacyProfessionalPortalMigration, /stock_quantity = stock_quantity - item\.quantity/i);
});

test('pharmacy Edge Function enforces verified roles and exposes only pharmacy operations', () => {
  assert.match(pharmacyFunction, /authorizeRequest\(request\)/);
  assert.match(pharmacyFunction, /decoded\.app_role !== role/);
  assert.match(pharmacyFunction, /profile\.category !== role \|\| profile\.status !== 'ready'/);
  assert.match(pharmacyFunction, /eq\('pharmacy_id', pharmacy\.user_id\)/);
  assert.match(pharmacyFunction, /async function updateAvailability/);
  assert.match(pharmacyFunction, /410\);/);
  assert.doesNotMatch(pharmacyFunction, /decoded\.app_role === 'admin'|role === 'admin'/);
  assert.doesNotMatch(pharmacyFunction, /create-order|place_pharmacy_order|patientCatalog/);
  assert.doesNotMatch(pharmacyFunction, /lab_results|structured_values|file_path|patient_medications/);
});

test('pharmacy pages use secure Edge Function calls and real-data empty states', () => {
  assert.match(pharmacyDashboard, /useVerifiedProfile\('pharmacy'\)/);
  assert.match(pharmacyDashboard, /invokeFirebaseFunction/);
  assert.match(pharmacyDashboard, /لا توجد أدوية منشورة بعد/);
  assert.doesNotMatch(pharmacyDashboard, /تسجيل بيع فعلي|الدفعات وFEFO/);
  assert.match(pharmacyOrderPage, /public_pharmacy_medicine_catalogue/);
  assert.doesNotMatch(pharmacyDashboard, /سارة محمد|أمينة طاهر|12<\/h2>/);
  assert.doesNotMatch(pharmacyOrderPage, /localStorage/);
});

test('doctor staff invitations are email-bound, single-use, and limited to appointment coordination', () => {
  assert.match(accountRolesMigration, /add value if not exists 'doctor_staff'/);
  assert.match(doctorStaffMigration, /token_hash text not null unique/);
  assert.match(doctorStaffMigration, /invited_email = lower\(trim\(invited_email\)\)/);
  assert.match(doctorStaffMigration, /expires_at > now\(\)/);
  assert.match(doctorStaffMigration, /redeemed_at is null and revoked_at is null/);
  assert.match(doctorStaffMigration, /existing_profile\.category <> 'doctor_staff'/);
  assert.match(doctorStaffMigration, /m\.permissions @> array\['appointments'\]::text\[\]/);
  assert.match(doctorStaffMigration, /update public\.doctor_appointments[\s\S]*?status = p_status/);
  assert.match(doctorStaffMigration, /grant execute on function public\.accept_doctor_staff_invitation[\s\S]*?to service_role/i);
  assert.match(doctorStaffMigration, /revoke all on public\.doctor_cabinet_staff_events from public, anon, authenticated/i);
  assert.match(doctorStaffInvitationFunction, /auth\.verifyIdToken\(token, true\)/);
  assert.match(doctorStaffInvitationFunction, /firebaseUser\.emailVerified/);
  assert.match(doctorStaffInvitationFunction, /accept_doctor_staff_invitation/);
  assert.match(doctorStaffManagerPage, /create_doctor_staff_invitation/);
  assert.match(doctorStaffManagerPage, /revoke_doctor_staff_membership/);
  assert.match(doctorStaffAcceptPage, /sendEmailVerificationLink/);
  assert.match(doctorStaffWorkspacePage, /get_doctor_staff_appointments/);
  assert.doesNotMatch(doctorStaffWorkspacePage, /get_doctor_patient_dossier|diagnosis|private_notes|prescription/);
});

test('Phase 3 radiology signup, verification details, admin visibility, and privacy boundaries', () => {
  assert.match(authPage, /facility \? facility\.name : 'الاسم الكامل'/);
  assert.match(authPage, /radiology: \{ name: 'اسم مركز الأشعة', wilaya: 'ولاية مركز الأشعة'/);
  assert.match(authPage, /required=\{Boolean\(facility\)\}/);
  assert.match(authPage, /if \(mode === 'register' && facility && !wilaya\.trim\(\)\)/);
  assert.match(radiologyDetailsMigration, /p_category = 'radiology' and \(p_wilaya is null/);

  assert.match(roleFunction, /isFacilityRole && !wilaya/);
  assert.match(roleFunction, /radiology: 'مركز الأشعة'/);
  assert.match(roleFunction, /from\('algerian_wilayas'\)[\s\S]*?\.eq\('name', wilaya\)/);

  assert.match(verificationPage, /اسم الشخص المسؤول/);
  assert.match(verificationPage, /هاتف الاتصال المسؤول/);
  assert.match(verificationPage, /ولاية المركز/);
  assert.match(verificationPage, /البلدية/);
  assert.match(verificationPage, /عنوان الشارع/);
  assert.match(verificationPage, /ملخص معلوماتي للأجهزة \(اختياري\)/);
  assert.match(verificationPage, /href="\/radiology"/);

  assert.match(radiologyDetailsMigration, /add column if not exists responsible_person_name text/);
  assert.match(radiologyDetailsMigration, /add column if not exists contact_phone text/);
  assert.match(radiologyDetailsMigration, /add column if not exists center_wilaya text/);
  assert.match(radiologyDetailsMigration, /add column if not exists commune text/);
  assert.match(radiologyDetailsMigration, /add column if not exists street_address text/);
  assert.match(radiologyDetailsMigration, /add column if not exists equipment_summary text/);
  assert.match(radiologyDetailsMigration, /foreign key \(center_wilaya\) references public\.algerian_wilayas\(name\)/);

  assert.match(adminFunction, /profile\.category === 'radiology'/);
  assert.match(adminFunction, /responsible_person_name/);
  assert.match(adminFunction, /center_wilaya/);
  assert.match(adminFunction, /equipment_summary/);
  assert.match(adminFunction, /update\(\{ wilaya: radiologyDetails\.center_wilaya/);
  assert.match(adminFunction, /select\('status, review_reason, submitted_at, category'\)/);

  assert.match(adminPage, /responsible_person_name/);
  assert.match(adminPage, /بيانات مركز الأشعة/);
  assert.match(adminPage, /اسم المركز/);
  assert.match(adminPage, /ملخص معلوماتي للأجهزة/);
  assert.match(adminPage, /الصيدليات ومراكز الأشعة بعد إرسالها/);
});

test('Phase 4 radiology appointments use verified-center RPCs, durations and overlap protection', () => {
  assert.match(radiologyAppointmentsMigration, /add column if not exists scheduled_duration_minutes integer/);
  assert.match(radiologyAppointmentsMigration, /scheduled_duration_minutes in \(15, 30, 45, 60, 90\)/);
  assert.match(radiologyAppointmentsMigration, /rescheduled/);
  assert.match(radiologyAppointmentsMigration, /get_radiology_center_appointments/);
  assert.match(radiologyAppointmentsMigration, /schedule_radiology_appointment/);
  assert.match(radiologyAppointmentsMigration, /pg_advisory_xact_lock/);
  assert.match(radiologyAppointmentsMigration, /o\.center_id = selected_center_id/);
  assert.match(radiologyAppointmentsMigration, /Durée|duration|scheduled_duration_minutes/);
  assert.match(radiologyAppointmentsMigration, /o\.scheduled_duration_minutes is null[\s\S]*?o\.scheduled_at = p_scheduled_at/);
  assert.doesNotMatch(radiologyAppointmentsMigration, /create table public\.radiology_(rooms|equipment)/);
  assert.match(radiologyAppointmentsPage, /get_radiology_center_appointments/);
  assert.match(radiologyAppointmentsPage, /schedule_radiology_appointment/);
  assert.match(radiologyAppointmentsPage, /Durée inconnue|المدة غير معروفة/);
  assert.match(radiologyAppointmentsPage, /aucun équipement|الجهاز|الغرفة/);
  assert.match(radiologyAppointmentsPage, /tx\(locale, 'Planifié', 'مجدول'\)/);
  assert.match(radiologyAppointmentsPage, /formatAlgiersDateTimeLocal/);
  assert.match(radiologyAppointmentsPage, /parseAlgiersDateTimeLocal/);
  assert.match(radiologyAppointmentsPage, /hourNumber < 0 \|\| hourNumber > 23/);
  assert.match(radiologyAppointmentsPage, /Date\.UTC\(yearNumber, monthNumber - 1, dayNumber, hourNumber, minuteNumber\) - 60 \* 60 \* 1000/);
  assert.match(radiologyAppointmentsPage, /Africa\/Algiers \(UTC\+1\)/);
  assert.match(radiologyAppointmentsPage, /event\.key === 'Escape'/);
  assert.match(radiologyAppointmentsPage, /savingRef\.current/);
  assert.match(radiologyAppointmentsPage, /\}, \[selected\]\);/);
  assert.match(radiologyAppointmentsPage, /dialogRef\.current/);
  assert.match(radiologyAppointmentsPage, /dialogTriggerRef\.current/);
  assert.match(radiologyLayout, /'\/radiology\/appointments'/);
  assert.match(radiologyDashboardPage, /Africa\/Algiers/);
  assert.match(radiologyDashboardPage, /get_radiology_center_appointments/);
});

test('radiology centers are separately verified and orders are scoped by doctor, consent, and center', () => {
  assert.match(accountRolesMigration, /add value if not exists 'radiology'/);
  assert.match(radiologyMigration, /category in \('doctor', 'lab', 'pharmacy', 'radiology'\)/);
  assert.match(radiologyMigration, /p\.category = 'radiology' and p\.status = 'ready' and p\.directory_visible/);
  assert.match(radiologyMigration, /c\.purpose in \('workspace', 'consultation'\)/);
  assert.match(radiologyMigration, /where o\.center_id = requesting_center/);
  assert.match(radiologyMigration, /where o\.doctor_id = requesting_doctor/);
  assert.match(radiologyMigration, /allowed_transition :=/);
  assert.match(radiologyMigration, /revoke all on public\.doctor_radiology_orders, public\.doctor_radiology_order_events[\s\S]*?from public, anon, authenticated/i);
  assert.match(radiologyLayout, /useVerifiedProfile\('radiology'\)/);
  assert.match(radiologyDashboardPage, /get_radiology_center_orders/);
  assert.match(radiologyDashboardPage, /new Set\(orders\.map\(\(order\) => order\.patient_code\)\.filter\(Boolean\)\)/);
  assert.match(radiologyDashboardPage, /Non disponible pour le moment/);
  assert.match(radiologyDashboardPage, /لا توجد إشعارات/);
  assert.match(radiologyOrdersPage, /get_radiology_center_orders/);
  assert.match(radiologyOrdersPage, /update_radiology_order/);
  assert.match(radiologyOrdersPage, /لا يدعم النظام بعد رفع ملفات DICOM/);
  assert.match(radiologyLayout, /radiology-portal-locale/);
  assert.match(radiologyLayout, /document\.documentElement\.dir = locale === 'ar' \? 'rtl' : 'ltr'/);
  assert.match(radiologyLayout, /aria-current=\{current \? 'page' : undefined\}/);
  assert.match(radiologyLayout, /aria-expanded=\{mobileOpen\}/);
  assert.match(doctorSharePage, /create_doctor_radiology_order/);
});

test('Phase 5 radiology patient list is grouped from center orders without direct dossier reads', () => {
  assert.match(radiologyPatientsPage, /get_radiology_center_orders/);
  assert.match(radiologyPatientsPage, /patient_code/);
  assert.match(radiologyPatientsPage, /patient_name/);
  assert.match(radiologyPatientsPage, /normalize\('NFKC'\)/);
  assert.match(radiologyPatientsPage, /replace\(\/\\s\+\/g, ' '\)/);
  assert.match(radiologyPatientsPage, /`code:\${code}\|name:\${name}`/);
  assert.match(radiologyPatientsPage, /patient\.latest\.status === statusFilter/);
  assert.doesNotMatch(radiologyPatientsPage, /matchesStatus[\s\S]*?patient\.orders\.some\(\(order\) => order\.status === statusFilter\)/);
  assert.match(radiologyPatientsPage, /toLocaleLowerCase\(\)\.includes\(needle\)/);
  assert.match(radiologyPatientsPage, /modalityFilter/);
  assert.match(radiologyPatientsPage, /statusFilter/);
  assert.match(radiologyPatientsPage, /Aucun résultat pour ces filtres/);
  assert.match(radiologyPatientsPage, /dossier médical complet n’est exposé/);
  assert.match(radiologyPatientsPage, /doctor_name/);
  assert.match(radiologyPatientsPage, /scheduled_at/);
  assert.match(radiologyPatientsPage, /report/);
  assert.match(radiologyPatientsPage, /created_at/);
  assert.match(radiologyLayout, /href: '\/radiology\/patients'/);
  assert.doesNotMatch(radiologyLayout, /\['Patients', 'المرضى'\]/);
  assert.doesNotMatch(radiologyPatientsPage, /supabase\.from|\.from\(['"]profiles|\.from\(['"]doctor_radiology_orders/);
});

test('Phase 6 radiology exam management is RPC-only and supports allowed center transitions', () => {
  assert.match(radiologyExamsPage, /get_radiology_center_orders/);
  assert.match(radiologyExamsPage, /update_radiology_order/);
  assert.match(radiologyExamsPage, /accepted.*scheduled.*in_progress.*completed.*reviewed/s);
  assert.match(radiologyExamsPage, /patient_code/);
  assert.match(radiologyExamsPage, /patient_name/);
  assert.match(radiologyExamsPage, /body_region/);
  assert.match(radiologyExamsPage, /indication/);
  assert.match(radiologyExamsPage, /\.\.\.\(modalityNames\[order\.modality\] \?\? \[order\.modality\]\)/);
  assert.match(radiologyExamsPage, /Aucun résultat pour ces filtres|لا توجد نتائج لهذه عوامل التصفية/);
  assert.match(radiologyExamsPage, /PACS, DICOM|PACS وDICOM/);
  assert.doesNotMatch(radiologyExamsPage, /supabase\.from|\.from\(['"]profiles|\.from\(['"]doctor_radiology_orders/);
  assert.doesNotMatch(radiologyExamsPage, /PACS.*upload|DICOM.*upload|equipment|room|équipement|الغرفة|الأجهزة/);
  assert.match(radiologyLayout, /href: '\/radiology\/exams'/);
  assert.match(radiologyLayout, /lg:order-1 lg:sticky/);
  assert.match(radiologyLayout, /className="min-w-0 flex-1 lg:order-2"/);
  assert.doesNotMatch(radiologyLayout, /\['Examens', 'الفحوصات'\]/);
});

test('Phase 7 radiology reports archive is text-only and RPC-only', () => {
  assert.match(radiologyReportsPage, /get_radiology_center_orders/);
  assert.match(radiologyReportsPage, /order\.status === 'completed'/);
  assert.match(radiologyReportsPage, /order\.status === 'reviewed'/);
  assert.match(radiologyReportsPage, /order\.report\.trim\(\)\.length/);
  assert.match(radiologyReportsPage, /patient_name[\s\S]*patient_code[\s\S]*doctor_name[\s\S]*body_region[\s\S]*order\.report/s);
  assert.match(radiologyReportsPage, /statusFilter/);
  assert.match(radiologyReportsPage, /algiersDateKey/);
  assert.match(radiologyReportsPage, /window\.print\(\)/);
  assert.match(radiologyReportsPage, /@media print/);
  assert.match(radiologyReportsPage, /Aucun compte rendu textuel disponible|لا توجد أي تقارير نصية متاحة/);
  assert.doesNotMatch(radiologyReportsPage, /supabase\.from|\.from\(['"]profiles|\.from\(['"]doctor_radiology_orders/);
  assert.doesNotMatch(radiologyReportsPage, /update_radiology_order|upload|DICOM|PACS|PDF|digital|signature/i);
  assert.match(radiologyLayout, /href: '\/radiology\/reports'/);
  assert.doesNotMatch(radiologyLayout, /\['Comptes rendus', 'التقارير'\]/);
});

test('doctor notifications are durable, recipient-only, generic, idempotent and realtime-updated', () => {
  assert.match(doctorNotificationsMigration, /unique \(recipient_id, source_kind, source_id, event_key\)/i);
  assert.match(doctorNotificationsMigration, /recipient_id = \(auth\.jwt\(\) ->> 'sub'\)/i);
  assert.match(doctorNotificationsMigration, /Doctors can read their own notifications/);
  assert.match(doctorNotificationsMigration, /لديك رسالة جديدة في مساحة الرسائل/);
  assert.match(doctorNotificationsMigration, /ALTER PUBLICATION supabase_realtime ADD TABLE public\.doctor_notifications/i);
  assert.match(doctorSharePage, /postgres_changes/);
  assert.match(doctorSharePage, /get_doctor_notifications/);
  assert.match(doctorSharePage, /mark_doctor_notifications_read/);
  assert.doesNotMatch(doctorNotificationsMigration, /patient_name|diagnosis|case_summary/);
});

test('Phase 2 facility categories: clinic and hospital are accepted roles with required wilaya', () => {
  const sql = read('supabase', 'migrations', '046_facility_account_categories.sql');
  const roleFunction = read('supabase', 'functions', 'assign-role', 'index.ts');
  const syncFunction = read('supabase', 'functions', 'sync-profile-claims', 'index.ts');

  assert.match(sql, /add value if not exists 'clinic'/);
  assert.match(sql, /add value if not exists 'hospital'/);
  assert.match(sql, /profiles_app_role_check[\s\S]*'clinic', 'hospital'/);
  assert.match(sql, /p_category::text in \('radiology', 'clinic', 'hospital'\)/);
  assert.doesNotMatch(sql.replace(/--.*/g, ''), /subscriptions|trial/i);

  assert.match(roleFunction, /'radiology', 'clinic', 'hospital'\]\)/);
  assert.match(syncFunction, /'clinic', 'hospital', 'facility_staff'\]\)/);
  assert.match(read('lib', 'sync-profile-claims.ts'), /'clinic', 'hospital', 'facility_staff'\]\)/);
});
