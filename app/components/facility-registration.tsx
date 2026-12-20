'use client';

import { FacilityLocaleToggle, useFacilityLocale } from '@/lib/facility-i18n';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { algerianWilayas } from '@/lib/wilayas';
import { CommuneSelect } from './commune-select';
import {
  clinicKinds, documentStatusLabels, facilityRequest, hospitalKinds, legalForms, publicKinds,
  type FacilityDirector, type FacilityGeneral, type FacilityLegal, type FacilityPublic, type FacilitySnapshot,
} from '@/lib/facility';
import { Field as BaseField, Notice, SignInPrompt } from '../phase2-ui';

const steps = ['معلومات عامة', 'معلومات قانونية', 'المدير التقني', 'الخدمات', 'الوثائق', 'المراجعة والإرسال'] as const;
const publicSteps = ['معلومات عامة', 'الجهة والإدارة', 'طالب الحساب', 'الخدمات', 'الوثائق', 'المراجعة والإرسال'] as const;
const emptyPublic: FacilityPublic = {
  supervising_authority: '', director_name: '', administrative_manager: '', it_manager: '',
  requester_name: '', requester_title: '', requester_phone: '', requester_email: '',
};
type HospitalType = 'hospital_private' | 'hospital_public';

type GeneralForm = Pick<FacilityGeneral, 'official_name' | 'commercial_name' | 'description' | 'facility_kind' | 'address' | 'commune' | 'postal_code' | 'phone' | 'phone_secondary' | 'contact_email' | 'website' | 'working_hours'> & { wilaya: string; latitude: string; longitude: string };

const emptyGeneral: GeneralForm = {
  official_name: '', commercial_name: '', description: '', facility_kind: '', address: '', wilaya: '', commune: '',
  postal_code: '', latitude: '', longitude: '', phone: '', phone_secondary: '', contact_email: '', website: '', working_hours: '',
};
const emptyLegal: FacilityLegal = {
  legal_form: '', company_name: '', owner_name: '', legal_representative: '', headquarters_address: '',
  commercial_register: '', nif: '', nis: '', other_identifiers: '',
};
const emptyDirector: FacilityDirector = { full_name: '', specialty: '', order_number: '', phone: '', email: '', diploma: '' };

const inputClass = 'focus-ring w-full rounded-[14px] border border-slate-200 bg-white px-4 py-3 text-slate-800 placeholder:text-slate-400';

const facilityCopy = {
  clinic: {
    noun: 'العيادة', title: 'تسجيل العيادة الخاصة', home: '/clinic', kinds: clinicKinds,
    trialNote: ' لا تبدأ التجربة المجانية قبل اعتماد الإدارة للملف.',
  },
  hospital: {
    noun: 'المستشفى', title: 'تسجيل المستشفى', home: '/hospital', kinds: hospitalKinds,
    trialNote: ' الوصول إلى المنصة مجاني بلا اشتراك ولا دفع، ويتفعّل بعد اعتماد الإدارة للملف.',
  },
} as const;

type HospitalForm = { bed_capacity: string; room_count: string; building_count: string; technical_platform: string; has_emergency: boolean; has_operating_theatre: boolean };
const emptyHospital: HospitalForm = { bed_capacity: '', room_count: '', building_count: '', technical_platform: '', has_emergency: false, has_operating_theatre: false };
const intText = (value: unknown) => (value == null ? '' : String(value));

function Field({ label, ...props }: React.ComponentProps<typeof BaseField>) {
  const { t } = useFacilityLocale();
  return <BaseField label={t(label)} {...props} />;
}

function Area({ label, value, onChange, max }: { label: string; value: string; onChange: (value: string) => void; max: number }) {
  const { t } = useFacilityLocale();
  return (
    <label className="block">
      <span className="mb-2 block text-sm font-extrabold text-slate-700">{t(label)}</span>
      <textarea value={value} onChange={(event) => onChange(event.target.value)} maxLength={max} rows={3} className={inputClass} />
    </label>
  );
}

function Pick({ label, value, onChange, options, required }: { label: string; value: string; onChange: (value: string) => void; options: readonly string[]; required?: boolean }) {
  const { t } = useFacilityLocale();
  return (
    <label className="block">
      <span className="mb-2 block text-sm font-extrabold text-slate-700">{t(label)}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)} required={required} className={inputClass}>
        <option value="">{t('اختر…')}</option>
        {options.map((option) => <option key={option} value={option}>{t(option)}</option>)}
      </select>
    </label>
  );
}

export function FacilityRegistration({ kind }: { kind: 'clinic' | 'hospital' }) {
  const { t, dir } = useFacilityLocale();
  const copy = facilityCopy[kind];
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [missing, setMissing] = useState<string[]>([]);
  const [step, setStep] = useState(0);
  const [snapshot, setSnapshot] = useState<FacilitySnapshot | null>(null);
  const [general, setGeneral] = useState<GeneralForm>(emptyGeneral);
  const [legal, setLegal] = useState<FacilityLegal>(emptyLegal);
  const [director, setDirector] = useState<FacilityDirector>(emptyDirector);
  const [hospitalType, setHospitalType] = useState<HospitalType>('hospital_private');
  const [pub, setPub] = useState<FacilityPublic>(emptyPublic);
  const isPublic = kind === 'hospital' && hospitalType === 'hospital_public';
  const stepLabels = isPublic ? publicSteps : steps;
  const [hospital, setHospital] = useState<HospitalForm>(emptyHospital);
  const [serviceCodes, setServiceCodes] = useState<string[]>([]);
  const [otherServices, setOtherServices] = useState('');
  const [agreed, setAgreed] = useState(false);

  const applySnapshot = useCallback((data: FacilitySnapshot) => {
    setSnapshot(data);
    if (data.facility) {
      const f = data.facility;
      setGeneral({
        official_name: f.official_name, commercial_name: f.commercial_name, description: f.description,
        facility_kind: f.facility_kind, address: f.address, wilaya: f.wilaya ?? '', commune: f.commune,
        postal_code: f.postal_code, latitude: f.latitude == null ? '' : String(f.latitude),
        longitude: f.longitude == null ? '' : String(f.longitude), phone: f.phone, phone_secondary: f.phone_secondary,
        contact_email: f.contact_email, website: f.website, working_hours: f.working_hours,
      });
      setOtherServices(f.other_services);
      setHospital({
        bed_capacity: intText(f.bed_capacity), room_count: intText(f.room_count), building_count: intText(f.building_count),
        technical_platform: f.technical_platform ?? '', has_emergency: Boolean(f.has_emergency),
        has_operating_theatre: Boolean(f.has_operating_theatre),
      });
    }
    if (data.legal) setLegal(data.legal);
    if (data.director) setDirector(data.director);
    if (data.public) setPub(data.public);
    if (data.facility && data.facility_type === 'hospital_public') setHospitalType('hospital_public');
    setServiceCodes(data.services.map((item) => item.code));
  }, []);

  const load = useCallback(async (current: User) => {
    try {
      applySnapshot(await facilityRequest<FacilitySnapshot & { ok: boolean }>(current, { action: 'get' }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('تعذر تحميل الملف.'));
    }
  }, [applySnapshot]);

  useEffect(() => {
    const app = getFirebaseApp();
    if (!app) {
      setError(t(t('إعداد تسجيل الدخول غير مكتمل.')));
      setLoading(false);
      return;
    }
    return onAuthStateChanged(getAuth(app), async (next) => {
      setUser(next);
      if (next) await load(next);
      setLoading(false);
    });
  }, [load]);

  const status = snapshot?.facility?.verification_status ?? 'DRAFT';
  const locked = Boolean(snapshot?.facility) && status !== 'DRAFT' && status !== 'DOCUMENTS_REQUIRED';

  const section = (index: number) => {
    if (index === 0) return kind === 'hospital' ? { general, hospital } : { general };
    if (index === 1) return isPublic ? { public: pub } : { legal };
    if (index === 2) return isPublic ? { public: pub } : { director };
    if (index === 3) return { services: { codes: serviceCodes, other: otherServices } };
    return null;
  };

  const saveStep = async (index: number) => {
    const data = section(index);
    if (!user || !data) return;
    await facilityRequest(user, { action: 'save-draft', facility_type: hospitalType, data });
  };

  const validateStep = (index: number) => {
    if (index === 0) {
      if (!general.official_name.trim()) return t(`أدخل الاسم الرسمي لـ${copy.noun}.`);
      if (!general.address.trim() || !general.wilaya || !general.commune.trim()) return t(t('أكمل العنوان والولاية والبلدية.'));
      if (!general.phone.trim()) return t(t('أدخل الهاتف الرئيسي.'));
      if (!general.contact_email.trim()) return t(t('أدخل البريد المهني.'));
      if (kind === 'hospital' && !hospital.bed_capacity.trim()) return t(t('أدخل السعة بالأسرّة.'));
    }
    if (index === 1 && isPublic) return pub.supervising_authority.trim() && pub.director_name.trim() ? '' : t(t('أدخل الجهة الوصية واسم مدير المؤسسة.'));
    if (index === 2 && isPublic) return pub.requester_name.trim() && pub.requester_phone.trim() ? '' : t(t('أدخل اسم طالب إنشاء الحساب وهاتفه.'));
    if (index === 1 && kind === 'hospital' && !legal.general_director?.trim()) return t(t('أدخل اسم المدير العام.'));
    if (index === 1 && (!legal.legal_form || !legal.legal_representative.trim())) return t(t('اختر الشكل القانوني وأدخل اسم الممثل القانوني.'));
    if (index === 2 && (!director.full_name.trim() || !director.order_number.trim())) return t(t('أدخل اسم المدير التقني ورقم تسجيله في هيئة الأطباء.'));
    if (index === 3 && serviceCodes.length === 0) return t(t('اختر خدمة طبية واحدة على الأقل.'));
    return '';
  };

  const next = async () => {
    setError('');
    setMessage('');
    const problem = validateStep(step);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      if (!locked) await saveStep(step);
      if (user && step === 3) await load(user);
      setStep((current) => Math.min(current + 1, stepLabels.length - 1));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t(t('تعذر حفظ هذه الخطوة.')));
    } finally {
      setBusy(false);
    }
  };

  const upload = async (docType: string, file: File | undefined) => {
    if (!user || !file) return;
    setError('');
    setBusy(true);
    try {
      const form = new FormData();
      form.set('doc_type', docType);
      form.set('file', file);
      await facilityRequest(user, form);
      await load(user);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t(t('تعذر رفع الملف.')));
    } finally {
      setBusy(false);
    }
  };

  const removeDocument = async (documentId: string) => {
    if (!user) return;
    setBusy(true);
    setError('');
    try {
      await facilityRequest(user, { action: 'remove-document', document_id: documentId });
      await load(user);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t(t('تعذر حذف الوثيقة.')));
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (!user) return;
    setBusy(true);
    setError('');
    setMissing([]);
    try {
      const result = await facilityRequest<{ submitted: boolean; missing: string[] }>(user, { action: 'submit' });
      if (!result.submitted) {
        setMissing(result.missing);
        setError(t(t('الملف غير مكتمل. أكمل العناصر التالية ثم أعد الإرسال.')));
        return;
      }
      router.push(copy.home);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t(t('تعذر إرسال الملف.')));
    } finally {
      setBusy(false);
    }
  };

  const toggleService = (code: string) =>
    setServiceCodes((current) => current.includes(code) ? current.filter((item) => item !== code) : [...current, code]);
  const setG = (key: keyof GeneralForm) => (value: string) => setGeneral((current) => ({ ...current, [key]: value }));
  const setL = (key: keyof FacilityLegal) => (value: string) => setLegal((current) => ({ ...current, [key]: value }));
  const setD = (key: keyof FacilityDirector) => (value: string) => setDirector((current) => ({ ...current, [key]: value }));

  return (
    <main dir={dir} className="min-h-screen px-4 py-10">
      <div className="section-shell mx-auto max-w-3xl space-y-5">
        <FacilityLocaleToggle />
        <Link href={copy.home} className="font-black text-brand-deep">← {t(`حالة ملف ${copy.noun}`)}</Link>
        <h1 className="text-3xl font-black text-brand-deep">{t(copy.title)}</h1>
        <p className="text-sm leading-7 text-slate-600">{t('تُحفظ بياناتك عند كل خطوة، ويمكنك العودة لإكمالها لاحقًا. حساب المسؤول أُنشئ عند التسجيل ويرتبط بهذا الملف تلقائيًا.')}{t(copy.trialNote)}</p>
        {loading && <p className="py-10 text-center text-slate-500">{t(t('جارٍ التحميل…'))}</p>}
        {!loading && !user && <SignInPrompt message={t(`سجّل الدخول بحساب ${copy.noun} لإكمال التسجيل.`)} />}

        {user && snapshot && (
          <>
            {locked && <Notice kind="info">{t('الملف الآن في حالة «')}{status === 'PENDING_REVIEW' ? t('قيد المراجعة') : status === 'APPROVED' ? t('معتمد') : t('مغلق')}{t('» ولا يمكن تعديله. تابع الحالة من صفحة العيادة.')}</Notice>}
            <ol className="flex flex-wrap gap-2 text-xs font-bold" aria-label={t(t('خطوات التسجيل'))}>
              {stepLabels.map((rawLabel, index) => { const label = t(rawLabel); return (
                <li key={label}>
                  <button type="button" onClick={() => setStep(index)} aria-current={index === step ? 'step' : undefined}
                    className={`focus-ring rounded-full border px-3 py-1.5 ${index === step ? 'border-brand-sky bg-brand-light text-brand-deep' : 'border-slate-200 bg-white text-slate-600'}`}>
                    {index + 1}. {label}
                  </button>
                </li>
              ); })}
            </ol>
            {error && <Notice>{error}</Notice>}
            {missing.length > 0 && <ul className="list-disc space-y-1 rounded-2xl border border-amber-200 bg-amber-50 px-8 py-3 text-sm text-amber-900">{missing.map((item) => <li key={item}>{item}</li>)}</ul>}
            {message && <Notice kind="success">{message}</Notice>}

            <fieldset disabled={locked || busy} className="space-y-4 rounded-[24px] border border-sky-100 bg-white p-6 shadow-sm">
              {step === 0 && (
                <>
                  {kind === 'hospital' && (
                    <>
                      <fieldset className="space-y-2 rounded-2xl border border-slate-200 p-4" disabled={Boolean(snapshot.facility)}>
                        <legend className="px-1 text-sm font-extrabold text-slate-700">{t(t('ما هو وضع مستشفاك؟'))}</legend>
                        <label className="flex items-center gap-3 text-sm"><input type="radio" name="hospital-type" checked={hospitalType === 'hospital_private'} onChange={() => setHospitalType('hospital_private')} /> {t('مستشفى خاص')}</label>
                        <label className="flex items-center gap-3 text-sm"><input type="radio" name="hospital-type" checked={hospitalType === 'hospital_public'} onChange={() => setHospitalType('hospital_public')} /> {t('مستشفى عمومي')}</label>
                        {snapshot.facility && <p className="text-xs text-slate-500">{t(t('لا يمكن تغيير وضع المؤسسة بعد حفظ الملف.'))}</p>}
                      </fieldset>
                      <div className="grid gap-4 sm:grid-cols-3">
                        <Field label="السعة بالأسرّة" dir="ltr" inputMode="numeric" value={hospital.bed_capacity} onChange={(e) => setHospital((c) => ({ ...c, bed_capacity: e.target.value }))} maxLength={6} required />
                        <Field label="عدد الغرف" dir="ltr" inputMode="numeric" value={hospital.room_count} onChange={(e) => setHospital((c) => ({ ...c, room_count: e.target.value }))} maxLength={6} />
                        <Field label="عدد المباني" dir="ltr" inputMode="numeric" value={hospital.building_count} onChange={(e) => setHospital((c) => ({ ...c, building_count: e.target.value }))} maxLength={5} />
                      </div>
                      <label className="flex items-center gap-3 text-sm"><input type="checkbox" checked={hospital.has_emergency} onChange={(e) => setHospital((c) => ({ ...c, has_emergency: e.target.checked }))} /> {t('يتوفر قسم الاستعجالات (يُراجع إداريًا)')}</label>
                      <label className="flex items-center gap-3 text-sm"><input type="checkbox" checked={hospital.has_operating_theatre} onChange={(e) => setHospital((c) => ({ ...c, has_operating_theatre: e.target.checked }))} /> {t('يتوفر مجمع عمليات جراحية (يُراجع إداريًا)')}</label>
                      <Area label="المنصة التقنية (التجهيزات والأقسام التقنية)" value={hospital.technical_platform} onChange={(value) => setHospital((c) => ({ ...c, technical_platform: value }))} max={500} />
                    </>
                  )}
                  <Field label={`الاسم الرسمي لـ${copy.noun}`} value={general.official_name} onChange={(e) => setG('official_name')(e.target.value)} maxLength={200} required />
                  <Field label="الاسم التجاري" value={general.commercial_name} onChange={(e) => setG('commercial_name')(e.target.value)} maxLength={200} />
                  <Pick label={`نوع ${copy.noun}`} value={general.facility_kind} onChange={setG('facility_kind')} options={isPublic ? publicKinds : copy.kinds} />
                  <Area label={`وصف ${copy.noun}`} value={general.description} onChange={setG('description')} max={1500} />
                  <Field label="العنوان" value={general.address} onChange={(e) => setG('address')(e.target.value)} maxLength={300} required />
                  <Pick label="الولاية" value={general.wilaya} onChange={(value) => setGeneral((current) => ({ ...current, wilaya: value, commune: value === current.wilaya ? current.commune : '' }))} options={algerianWilayas} required />
                  <CommuneSelect label={t('البلدية')} wilaya={general.wilaya} value={general.commune} onChange={setG('commune')} required />
                  <Field label="الرمز البريدي" value={general.postal_code} onChange={(e) => setG('postal_code')(e.target.value)} maxLength={16} />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="خط العرض (اختياري)" dir="ltr" inputMode="decimal" value={general.latitude} onChange={(e) => setG('latitude')(e.target.value)} placeholder="36.7538" />
                    <Field label="خط الطول (اختياري)" dir="ltr" inputMode="decimal" value={general.longitude} onChange={(e) => setG('longitude')(e.target.value)} placeholder="3.0588" />
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="الهاتف الرئيسي" dir="ltr" type="tel" value={general.phone} onChange={(e) => setG('phone')(e.target.value)} maxLength={32} required />
                    <Field label="هاتف ثانٍ" dir="ltr" type="tel" value={general.phone_secondary} onChange={(e) => setG('phone_secondary')(e.target.value)} maxLength={32} />
                  </div>
                  <Field label="البريد المهني" dir="ltr" type="email" value={general.contact_email} onChange={(e) => setG('contact_email')(e.target.value)} maxLength={160} required />
                  <Field label="الموقع الإلكتروني (اختياري)" dir="ltr" value={general.website} onChange={(e) => setG('website')(e.target.value)} maxLength={200} placeholder="https://" />
                  <Area label="أوقات العمل" value={general.working_hours} onChange={setG('working_hours')} max={500} />
                  <label className="block">
                    <span className="mb-2 block text-sm font-extrabold text-slate-700">{t('الشعار (JPG أو PNG)')}{snapshot.has_logo ? ` — ${t('تم رفعه')}` : ''}</span>
                    <input type="file" accept="image/png,image/jpeg" onChange={(e) => { void upload('facility_logo', e.target.files?.[0]); e.target.value = ''; }} className="block w-full text-sm" />
                    {!snapshot.facility && <span className="mt-1 block text-xs text-slate-500">{t(t('احفظ هذه الخطوة أولًا ثم ارفع الشعار.'))}</span>}
                  </label>
                </>
              )}
              {step === 1 && isPublic && (
                <>
                  <Field label="الجهة الوصية" value={pub.supervising_authority} onChange={(e) => setPub((c) => ({ ...c, supervising_authority: e.target.value }))} maxLength={200} required />
                  <Field label="اسم مدير المؤسسة" value={pub.director_name} onChange={(e) => setPub((c) => ({ ...c, director_name: e.target.value }))} maxLength={160} required />
                  <Field label="المسؤول الإداري" value={pub.administrative_manager} onChange={(e) => setPub((c) => ({ ...c, administrative_manager: e.target.value }))} maxLength={160} />
                  <Field label="مسؤول الإعلام الآلي" value={pub.it_manager} onChange={(e) => setPub((c) => ({ ...c, it_manager: e.target.value }))} maxLength={160} />
                  <p className="text-sm text-slate-500">{t('لا يُطلب من المؤسسة العمومية سجل تجاري ولا قانون أساسي لشركة خاصة، ولا يوجد اشتراك أو دفع.')}</p>
                </>
              )}
              {step === 2 && isPublic && (
                <>
                  <p className="text-sm text-slate-600">{t('الحساب يُنشأ باسم المؤسسة لا باسم شخص. أدخل بيانات الشخص المخوّل بطلب إنشائه، وأرفق في خطوة «الوثائق» ما يثبت صفته وتفويضه.')}</p>
                  <Field label="اسم طالب إنشاء الحساب" value={pub.requester_name} onChange={(e) => setPub((c) => ({ ...c, requester_name: e.target.value }))} maxLength={160} required />
                  <Field label="صفته أو وظيفته" value={pub.requester_title} onChange={(e) => setPub((c) => ({ ...c, requester_title: e.target.value }))} maxLength={120} />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="الهاتف" dir="ltr" type="tel" value={pub.requester_phone} onChange={(e) => setPub((c) => ({ ...c, requester_phone: e.target.value }))} maxLength={32} required />
                    <Field label="البريد الإلكتروني" dir="ltr" type="email" value={pub.requester_email} onChange={(e) => setPub((c) => ({ ...c, requester_email: e.target.value }))} maxLength={160} />
                  </div>
                </>
              )}
              {step === 1 && !isPublic && (
                <>
                  <Pick label="الشكل القانوني" value={legal.legal_form} onChange={setL('legal_form')} options={legalForms} required />
                  <Field label="التسمية الاجتماعية" value={legal.company_name} onChange={(e) => setL('company_name')(e.target.value)} maxLength={200} />
                  <Field label="اسم المالك أو صاحب المشروع" value={legal.owner_name} onChange={(e) => setL('owner_name')(e.target.value)} maxLength={160} />
                  <Field label="اسم الممثل القانوني" value={legal.legal_representative} onChange={(e) => setL('legal_representative')(e.target.value)} maxLength={160} required />
                  {kind === 'hospital' && <Field label="اسم المدير العام" value={legal.general_director ?? ''} onChange={(e) => setL('general_director')(e.target.value)} maxLength={160} required />}
                  <Field label="عنوان المقر الاجتماعي" value={legal.headquarters_address} onChange={(e) => setL('headquarters_address')(e.target.value)} maxLength={300} />
                  <Field label="رقم السجل التجاري (عند الاقتضاء)" dir="ltr" value={legal.commercial_register} onChange={(e) => setL('commercial_register')(e.target.value)} maxLength={60} />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="رقم التعريف الجبائي (NIF)" dir="ltr" value={legal.nif} onChange={(e) => setL('nif')(e.target.value)} maxLength={40} />
                    <Field label="رقم التعريف الإحصائي (NIS)" dir="ltr" value={legal.nis} onChange={(e) => setL('nis')(e.target.value)} maxLength={40} />
                  </div>
                  <Area label="معرّفات إدارية أخرى (عند الاقتضاء)" value={legal.other_identifiers} onChange={setL('other_identifiers')} max={300} />
                </>
              )}
              {step === 2 && !isPublic && (
                <>
                  <Field label="الاسم الكامل للمدير التقني" value={director.full_name} onChange={(e) => setD('full_name')(e.target.value)} maxLength={160} required />
                  <Field label="التخصص" value={director.specialty} onChange={(e) => setD('specialty')(e.target.value)} maxLength={120} />
                  <Field label="رقم التسجيل في هيئة الأطباء" dir="ltr" value={director.order_number} onChange={(e) => setD('order_number')(e.target.value)} maxLength={60} required />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="الهاتف" dir="ltr" type="tel" value={director.phone} onChange={(e) => setD('phone')(e.target.value)} maxLength={32} />
                    <Field label="البريد الإلكتروني" dir="ltr" type="email" value={director.email} onChange={(e) => setD('email')(e.target.value)} maxLength={160} />
                  </div>
                  <Field label="الشهادة العلمية" value={director.diploma} onChange={(e) => setD('diploma')(e.target.value)} maxLength={200} />
                  <p className="text-sm text-slate-500">{t(t('وثائق المدير التقني ومؤهلاته تُرفع في خطوة «الوثائق».'))}</p>
                </>
              )}
              {step === 3 && (
                <>
                  <p className="text-sm text-slate-600">{t(t('اختر الخدمات المتوفرة فعلًا. الخدمات المعلَّمة بـ «تتطلب ترخيصًا» لا تُفعَّل قبل موافقة الإدارة عليها.'))}</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {snapshot.catalog.map((item) => (
                      <label key={item.code} className="flex items-start gap-3 rounded-2xl border border-slate-200 px-4 py-3 text-sm">
                        <input type="checkbox" checked={serviceCodes.includes(item.code)} onChange={() => toggleService(item.code)} className="mt-1" />
                        <span><strong>{item.label}</strong>{item.requires_authorization && <span className="mt-0.5 block text-xs text-amber-700">{t(t('تتطلب ترخيصًا — تُراجع إداريًا'))}</span>}</span>
                      </label>
                    ))}
                  </div>
                  <Area label="خدمات أو تخصصات أخرى" value={otherServices} onChange={setOtherServices} max={500} />
                </>
              )}
              {step === 4 && (
                <>
                  <p className="text-sm text-slate-600">{t('الصيغ المقبولة: PDF أو JPG أو PNG (حتى 10 ميغابايت). قائمة الوثائق المطلوبة تحددها الإدارة، وبعضها مرتبط بشكلك القانوني ونشاطك.')}</p>
                  {!snapshot.facility && <Notice kind="info">{t(t('احفظ الخطوات السابقة أولًا حتى يمكن رفع الوثائق.'))}</Notice>}
                  {snapshot.requirements.map((req) => {
                    const files = snapshot.documents.filter((doc) => doc.doc_type === req.doc_type);
                    return (
                      <div key={req.doc_type} className="rounded-2xl border border-slate-200 p-4">
                        <p className="font-extrabold text-slate-800">{req.label} <span className={`text-xs ${req.required ? 'text-red-700' : 'text-slate-500'}`}>{t(req.required ? '(إلزامي)' : '(اختياري)')}</span></p>
                        {req.condition_note && <p className="text-xs text-slate-500">{req.condition_note}</p>}
                        <ul className="mt-2 space-y-1 text-sm">
                          {files.map((doc) => (
                            <li key={doc.id} className="flex flex-wrap items-center justify-between gap-2">
                              <span>{doc.original_name} — <strong>{t(documentStatusLabels[doc.status])}</strong>{doc.admin_comment ? ` (${doc.admin_comment})` : ''}</span>
                              {doc.status !== 'approved' && <button type="button" onClick={() => void removeDocument(doc.id)} className="text-xs font-bold text-red-700 underline">{t(t('حذف'))}</button>}
                            </li>
                          ))}
                        </ul>
                        <input type="file" accept="application/pdf,image/png,image/jpeg" disabled={!snapshot.facility}
                          onChange={(e) => { void upload(req.doc_type, e.target.files?.[0]); e.target.value = ''; }} className="mt-2 block w-full text-sm" />
                      </div>
                    );
                  })}
                </>
              )}
              {step === 5 && (
                <>
                  <h2 className="text-lg font-black text-brand-deep">{t(t('ملخص الملف'))}</h2>
                  <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                    {([
                      [t('الاسم الرسمي'), general.official_name], [t('الاسم التجاري'), general.commercial_name],
                      [t('الولاية'), general.wilaya], [t('البلدية'), general.commune], [t('العنوان'), general.address],
                      [t('الهاتف'), general.phone], [t('البريد المهني'), general.contact_email],
                      ...(isPublic
                        ? [[t('الجهة الوصية'), pub.supervising_authority], [t('مدير المؤسسة'), pub.director_name], [t('طالب الحساب'), pub.requester_name]] as const
                        : [[t('الشكل القانوني'), legal.legal_form], [t('الممثل القانوني'), legal.legal_representative]] as const),
                      ...(isPublic ? [] : [[t('المدير التقني'), director.full_name], [t('رقم هيئة الأطباء'), director.order_number]] as const),
                      ...(kind === 'hospital' ? [[t(t('السعة بالأسرّة')), hospital.bed_capacity], ...(isPublic ? [] : [[t(t('المدير العام')), legal.general_director ?? '']])] as const : []),
                      [t('الخدمات المختارة'), String(serviceCodes.length)],
                      [t('الوثائق المرفوعة'), String(snapshot.documents.length)],
                    ] as const).map(([label, value]) => (
                      <div key={label}><dt className="font-bold text-slate-500">{label}</dt><dd className="text-slate-800">{value || '—'}</dd></div>
                    ))}
                  </dl>
                  <label className="flex items-start gap-3 text-sm">
                    <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-1" />
                    <span>{t('أقرّ بصحة المعلومات والوثائق، وأوافق على')} <Link href="/privacy" className="font-bold underline">{t('سياسة الخصوصية')}</Link>.</span>
                  </label>
                  <button type="button" disabled={!agreed || !snapshot.facility || locked || busy} onClick={() => void submit()}
                    className="focus-ring rounded-full bg-brand-dark px-6 py-3 font-bold text-white hover:bg-brand-deep disabled:opacity-50">
                    {t(t('تقديم ملف التحقق'))}
                  </button>
                </>
              )}
            </fieldset>

            <div className="flex justify-between">
              <button type="button" onClick={() => setStep((current) => Math.max(current - 1, 0))} disabled={step === 0}
                className="focus-ring rounded-full border border-slate-300 px-5 py-2.5 font-bold text-slate-700 disabled:opacity-40">{t(t('السابق'))}</button>
              {step < stepLabels.length - 1 && (
                <button type="button" onClick={() => void next()} disabled={busy}
                  className="focus-ring rounded-full bg-brand-dark px-6 py-2.5 font-bold text-white hover:bg-brand-deep disabled:opacity-50">
                  {step === 4 ? t('التالي') : locked ? t('التالي') : t('حفظ ومتابعة')}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
