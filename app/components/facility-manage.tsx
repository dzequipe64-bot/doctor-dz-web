'use client';

import { FacilityLocaleToggle, useFacilityLocale } from '@/lib/facility-i18n';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { facilityRequest, type ClinicBilling, type FacilitySnapshot } from '@/lib/facility';
import { Notice, SignInPrompt } from '../phase2-ui';
import { FacilityStaffPanel } from './facility-staff-panel';
import { CopyCode } from './copy-code';

type Operational = {
  description: string; phone: string; phone_secondary: string; contact_email: string;
  website: string; working_hours: string; other_services: string;
};
const fields: { key: keyof Operational; label: string; multiline?: boolean }[] = [
  { key: 'description', label: 'وصف العيادة', multiline: true },
  { key: 'phone', label: 'الهاتف' },
  { key: 'phone_secondary', label: 'هاتف ثانٍ' },
  { key: 'contact_email', label: 'البريد الإلكتروني' },
  { key: 'website', label: 'الموقع الإلكتروني' },
  { key: 'working_hours', label: 'ساعات العمل', multiline: true },
  { key: 'other_services', label: 'خدمات أخرى', multiline: true },
];
const serviceStatusLabels: Record<string, string> = {
  declared: 'مصرَّح بها', pending_authorization: 'بانتظار ترخيص الإدارة', approved: 'مرخَّصة', rejected: 'مرفوضة',
};

type Section = 'profile' | 'services' | 'visibility' | 'notices' | 'team';
const sectionTitles: Record<Section, string> = {
  profile: 'ملف العيادة', services: 'الخدمات', visibility: 'الظهور في الدليل العام',
  notices: 'إرسال إشعار', team: 'الفريق والصلاحيات',
};

/** Without `section` the whole form renders as one page; with it, one clinic-shell page. */
export function FacilityManage({ kind, section }: { kind: 'clinic' | 'hospital'; section?: Section }) {
  const { t, dir } = useFacilityLocale();
  const isClinic = kind === 'clinic';
  const noun = isClinic ? 'العيادة' : 'المستشفى';
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [snapshot, setSnapshot] = useState<FacilitySnapshot | null>(null);
  const [billing, setBilling] = useState<ClinicBilling | null>(null);
  const [hospitalExtras, setHospitalExtras] = useState({ bed_capacity: '', room_count: '', building_count: '', technical_platform: '', has_emergency: false, has_operating_theatre: false });
  const [form, setForm] = useState<Operational | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [notice, setNotice] = useState({ recipient_code: '', title: '', message: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async (current: User) => {
    try {
      const data = await facilityRequest<FacilitySnapshot & { ok: boolean }>(current, { action: 'get' });
      setSnapshot(data);
      if (isClinic) {
        const bill = await facilityRequest<{ billing: ClinicBilling }>(current, { action: 'billing' });
        setBilling(bill.billing);
      }
      const facility = data.facility;
      if (facility) {
        const hospital = facility;
        setHospitalExtras({
          bed_capacity: String(hospital.bed_capacity ?? ''), room_count: String(hospital.room_count ?? ''),
          building_count: String(hospital.building_count ?? ''), technical_platform: hospital.technical_platform ?? '',
          has_emergency: Boolean(hospital.has_emergency), has_operating_theatre: Boolean(hospital.has_operating_theatre),
        });
        setForm({
          description: facility.description, phone: facility.phone, phone_secondary: facility.phone_secondary,
          contact_email: facility.contact_email, website: facility.website,
          working_hours: facility.working_hours, other_services: facility.other_services,
        });
      }
      setCodes(data.services.map((service) => service.code));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('تعذر تحميل بيانات العيادة.'));
    }
  }, [isClinic]);

  useEffect(() => {
    const app = getFirebaseApp();
    if (!app) {
      setError(t('إعداد تسجيل الدخول غير مكتمل.'));
      setLoading(false);
      return;
    }
    return onAuthStateChanged(getAuth(app), async (next) => {
      setUser(next);
      if (next) await load(next);
      setLoading(false);
    });
  }, [load]);

  const accountCode = snapshot?.account_code ?? null;
  const approved = snapshot?.facility?.verification_status === 'APPROVED';
  // Hospitals have no subscription: access follows the administrative approval only.
  const hasAccess = !isClinic || billing?.state === 'TRIAL_ACTIVE' || billing?.state === 'ACTIVE';
  const permissions = snapshot?.my_permissions ?? [];
  const canEditProfile = approved && hasAccess && permissions.includes('profile.edit');
  const canEditServices = approved && hasAccess && permissions.includes('services.edit');

  const run = async (payload: Record<string, unknown>, done: string) => {
    if (!user) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await facilityRequest(user, payload);
      setMessage(done);
      await load(user);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('تعذر حفظ التغييرات.'));
    } finally {
      setBusy(false);
    }
  };

  const locateFacility = () => {
    if (!navigator.geolocation) {
      setError(t('تحديد الموقع غير مدعوم في هذا المتصفح.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => void run(
        { action: 'set-location', latitude: position.coords.latitude, longitude: position.coords.longitude },
        'حُفظ موقع المؤسسة.',
      ),
      () => setError(t('تعذر تحديد موقعك. فعّل إذن الموقع في المتصفح ثم أعد المحاولة.')),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
    );
  };

  const shows = (name: Section) => !section || section === name;

  return (
    <main dir={dir} className={section ? '' : 'min-h-screen px-4 py-8 sm:px-6 sm:py-10'}>
      <div className={section ? 'space-y-5' : 'section-shell mx-auto max-w-3xl space-y-5'}>
        {!section && <FacilityLocaleToggle />}
        {!section && <Link href={isClinic ? '/clinic' : '/hospital'} className="font-black text-brand-deep">← {t(`بوابة ${noun}`)}</Link>}
        <h1 className="text-3xl font-black text-brand-deep">{t(section ? sectionTitles[section] : `إدارة بيانات ${noun}`)}</h1>
        {loading && <p className="py-10 text-center text-slate-500">{t('جارٍ التحميل…')}</p>}
        {!loading && !user && <SignInPrompt message={t(`سجّل الدخول بحساب ${noun} لإدارة بياناتها.`)} />}
        {!section && accountCode && <CopyCode code={accountCode} label={t('كود حسابك للتنسيق مع بقية الفئات')} copyLabel={t('نسخ')} copiedLabel={t('تم النسخ')} />}
        {error && <Notice>{error}</Notice>}
        {message && <Notice kind="success">{message}</Notice>}

        {user && snapshot && !approved && (
          <Notice kind="info">{t(`تتاح الإدارة بعد اعتماد ملف ${noun} من الإدارة.`)}</Notice>
        )}
        {user && approved && isClinic && !hasAccess && (
          <Notice>
            {t('التجربة أو الاشتراك غير ساريين، والبيانات أدناه للقراءة فقط وهي محفوظة بالكامل.')}{' '}
            <Link href="/plans" className="font-bold underline">{t('جدّد الاشتراك')}</Link>
          </Notice>
        )}

        {approved && form && (
          <>
            {shows('profile') && (
            <form
              className="space-y-4 rounded-[24px] border border-sky-100 bg-white p-6 shadow-sm"
              onSubmit={(event) => { event.preventDefault(); void run({ action: 'update-profile', data: isClinic ? form : { ...form, ...hospitalExtras } }, t(`حُفظت بيانات ${noun}.`)); }}
            >
              <h2 className="text-lg font-black text-brand-deep">{t('البيانات التشغيلية')}</h2>
              <p className="text-sm leading-7 text-slate-600">
                {t('الاسم الرسمي والبيانات القانونية والعنوان تُغيَّر عبر الإدارة فقط حفاظاً على صحة التوثيق.')}
              </p>
              <fieldset disabled={!canEditProfile || busy} className="space-y-4">
                {fields.map(({ key, label, multiline }) => (
                  <label key={key} className="block text-sm font-bold text-slate-700">
                    {t(label)}
                    {multiline ? (
                      <textarea className="mt-1 w-full rounded-2xl border border-slate-200 px-4 py-3 font-normal" rows={3}
                        value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
                    ) : (
                      <input className="mt-1 w-full rounded-2xl border border-slate-200 px-4 py-3 font-normal"
                        value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
                    )}
                  </label>
                ))}
                {!isClinic && (
                  <>
                    {([['bed_capacity', 'عدد الأسرّة'], ['room_count', 'عدد الغرف'], ['building_count', 'عدد المباني']] as const).map(([key, rawLabel]) => { const label = t(rawLabel); return (
                      <label key={key} className="block text-sm font-bold text-slate-700">{label}
                        <input inputMode="numeric" pattern="[0-9]*" className="mt-1 w-full rounded-2xl border border-slate-200 px-4 py-3 font-normal"
                          value={hospitalExtras[key]} onChange={(e) => setHospitalExtras({ ...hospitalExtras, [key]: e.target.value.replace(/\D/g, '').slice(0, 6) })} />
                      </label>
                    ); })}
                    <label className="flex items-center gap-2 text-sm font-bold text-slate-700">
                      <input type="checkbox" checked={hospitalExtras.has_emergency} onChange={(e) => setHospitalExtras({ ...hospitalExtras, has_emergency: e.target.checked })} /> {t('يتوفر قسم استعجالات')}
                    </label>
                    <label className="flex items-center gap-2 text-sm font-bold text-slate-700">
                      <input type="checkbox" checked={hospitalExtras.has_operating_theatre} onChange={(e) => setHospitalExtras({ ...hospitalExtras, has_operating_theatre: e.target.checked })} /> {t('يتوفر مبنى عمليات')}
                    </label>
                    <label className="block text-sm font-bold text-slate-700">{t('المنصة التقنية')}
                      <textarea rows={2} className="mt-1 w-full rounded-2xl border border-slate-200 px-4 py-3 font-normal" value={hospitalExtras.technical_platform}
                        onChange={(e) => setHospitalExtras({ ...hospitalExtras, technical_platform: e.target.value })} />
                    </label>
                  </>
                )}
                <button type="submit" className="focus-ring min-h-11 rounded-full bg-brand-dark px-6 font-bold text-white disabled:opacity-60">{t('حفظ')}</button>
              </fieldset>
            </form>
            )}

            {shows('services') && (
            <form
              className="space-y-4 rounded-[24px] border border-sky-100 bg-white p-6 shadow-sm"
              onSubmit={(event) => { event.preventDefault(); void run({ action: 'set-services', codes }, t('حُدّثت الخدمات.')); }}
            >
              <h2 className="text-lg font-black text-brand-deep">{t('الخدمات')}</h2>
              <fieldset disabled={!canEditServices || busy} className="grid gap-2 sm:grid-cols-2">
                {snapshot.catalog.map((item) => {
                  const current = snapshot.services.find((service) => service.code === item.code);
                  return (
                    <label key={item.code} className="flex items-center gap-3 rounded-2xl border border-slate-100 px-4 py-3 text-sm">
                      <input type="checkbox" checked={codes.includes(item.code)}
                        onChange={(e) => setCodes(e.target.checked ? [...codes, item.code] : codes.filter((code) => code !== item.code))} />
                      <span className="font-bold text-slate-800">{item.label}</span>
                      {item.requires_authorization && <span className="text-xs text-amber-800">{t('تتطلب ترخيصاً')}</span>}
                      {current && <span className="ms-auto text-xs text-slate-500">{t(serviceStatusLabels[current.status] ?? current.status)}</span>}
                    </label>
                  );
                })}
                <button type="submit" className="focus-ring mt-2 min-h-11 rounded-full bg-brand-dark px-6 font-bold text-white disabled:opacity-60 sm:col-span-2">{t('حفظ الخدمات')}</button>
              </fieldset>
            </form>
            )}
            {shows('visibility') && (
            <section className="space-y-3 rounded-[24px] border border-sky-100 bg-white p-6 shadow-sm" aria-labelledby="directory-title">
              <h2 id="directory-title" className="text-lg font-black text-brand-deep">{t('الظهور في الدليل العام')}</h2>
              <p className="text-sm leading-7 text-slate-600">
                {t('لا يظهر شيء للعموم إلا بتفعيلك للنشر.')} {t(isClinic ? 'تحتاج العيادة إلى تجربة أو اشتراك ساري لتظهر.' : 'المستشفى لا يحتاج إلى اشتراك.')}
              </p>
              <label className="flex items-center gap-2 text-sm font-bold text-slate-700">
                <input type="checkbox" disabled={!permissions.includes('profile.edit') || busy}
                  checked={Boolean(snapshot.facility?.directory_visible)}
                  onChange={(e) => void run({ action: 'set-visibility', visible: e.target.checked }, e.target.checked ? t('تم تفعيل النشر في الدليل.') : t('أُخفيت المؤسسة من الدليل.'))} />
                {t(`نشر ${noun} في الدليل العام`)}
              </label>
              <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
                <span>
                  {t('الموقع:')} {snapshot.facility?.latitude && snapshot.facility?.longitude
                    ? `${Number(snapshot.facility.latitude).toFixed(5)}, ${Number(snapshot.facility.longitude).toFixed(5)}`
                    : t('غير محدد')}
                </span>
                <button type="button" disabled={!permissions.includes('profile.edit') || busy} onClick={locateFacility}
                  className="focus-ring min-h-11 rounded-full border border-sky-200 px-4 font-bold text-brand-dark disabled:opacity-60">
                  {t('استخدام موقعي الحالي')}
                </button>
                {snapshot.has_logo && (
                  <button type="button" disabled={!permissions.includes('profile.edit') || busy}
                    onClick={() => void run({ action: 'publish-logo' }, t('نُشر الشعار في الدليل.'))}
                    className="focus-ring min-h-11 rounded-full border border-sky-200 px-4 font-bold text-brand-dark disabled:opacity-60">
                    {t(snapshot.facility?.public_logo_path ? 'تحديث الشعار المنشور' : 'نشر الشعار')}
                  </button>
                )}
              </div>
              <p className="text-xs text-slate-500">{t('قف داخل المؤسسة عند الضغط على زر الموقع لتكون الإحداثيات دقيقة. الإحداثيات تظهر للعموم عند النشر.')}</p>
            </section>
            )}
            {shows('notices') && approved && permissions.includes('notice.send') && (
              <form className="space-y-3 rounded-[24px] border border-sky-100 bg-white p-6 shadow-sm"
                onSubmit={(event) => { event.preventDefault(); void run({ action: 'send-notice', ...notice }, t('أُرسل الإشعار.')).then(() => setNotice({ recipient_code: '', title: '', message: '' })); }}>
                <h2 className="text-lg font-black text-brand-deep">{t('إرسال إشعار إلى حساب مسجّل')}</h2>
                <p className="text-sm leading-7 text-slate-600">{t('يصل الإشعار إلى صاحب الكود داخل Doctor DZ فقط إن كان مسجلاً. لا تُرسل ملفات طبية من هنا؛ مشاركة الملفات تتم بموافقة المريض عبر مساره المخصص.')}</p>
                <input required dir="ltr" value={notice.recipient_code} onChange={(e) => setNotice({ ...notice, recipient_code: e.target.value })}
                  placeholder="DZ-XXXXXXXXXXXX" className="w-full rounded-2xl border border-slate-200 px-4 py-3" aria-label={t('كود المستلم')} />
                <input required minLength={3} maxLength={120} value={notice.title} onChange={(e) => setNotice({ ...notice, title: e.target.value })}
                  placeholder={t('عنوان الإشعار')} className="w-full rounded-2xl border border-slate-200 px-4 py-3" />
                <textarea required minLength={3} maxLength={500} rows={3} value={notice.message} onChange={(e) => setNotice({ ...notice, message: e.target.value })}
                  placeholder={t('نص الإشعار')} className="w-full rounded-2xl border border-slate-200 px-4 py-3" />
                <button disabled={busy} className="focus-ring min-h-11 rounded-full bg-brand-dark px-6 font-bold text-white disabled:opacity-60">{t('إرسال')}</button>
              </form>
            )}
            {shows('team') && permissions.includes('staff.manage') && user && <FacilityStaffPanel user={user} />}
            {((section === 'team' && !permissions.includes('staff.manage')) || (section === 'notices' && !permissions.includes('notice.send'))) && (
              <Notice kind="info">{t('لا تملك صلاحية هذا القسم.')}</Notice>
            )}
          </>
        )}
      </div>
    </main>
  );
}
