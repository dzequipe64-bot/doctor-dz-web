'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getAuth, onAuthStateChanged } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { Field, Notice, Phase2Header, SignInPrompt } from '@/app/phase2-ui';
import { getFirebaseApp } from '@/lib/firebase';
import { professionalMediaUrl } from '@/lib/professional-media';
import { invokeFirebaseFunction, requireSupabaseClient } from '@/lib/supabase';

type ProfessionalCategory = 'doctor' | 'lab' | 'pharmacy' | 'radiology';
type Experience = { title: string; year: string; description: string };
type ImageKind = 'photo' | 'logo';

type ProfileForm = {
  headline: string;
  bio: string;
  phone: string;
  website: string;
  address: string;
  latitude: string;
  longitude: string;
  services: string;
  experiences: Experience[];
  visible: boolean;
};

type ProfilePayload = {
  category: ProfessionalCategory;
  full_name: string;
  directory_visible: boolean;
  headline: string;
  bio: string;
  phone: string;
  website: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  services: string[];
  experiences: Experience[];
  photo_path: string | null;
  logo_path: string | null;
};

const textareaClass = 'focus-ring w-full rounded-[14px] border border-slate-200 bg-white px-4 py-3 text-slate-800';
const panelClass = 'rounded-[24px] border border-sky-100 bg-white p-5 shadow-sm sm:p-6';

function formFromPayload(payload: ProfilePayload): ProfileForm {
  return {
    headline: payload.headline,
    bio: payload.bio,
    phone: payload.phone,
    website: payload.website,
    address: payload.address,
    latitude: payload.latitude === null ? '' : String(payload.latitude),
    longitude: payload.longitude === null ? '' : String(payload.longitude),
    services: payload.services.join('\n'),
    experiences: payload.experiences,
    visible: payload.directory_visible,
  };
}

export default function ProfessionalProfilePage() {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(true);
  const [profile, setProfile] = useState<ProfilePayload | null>(null);
  const [form, setForm] = useState<ProfileForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<ImageKind | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const app = getFirebaseApp();
    if (!app) {
      setError('إعداد تسجيل الدخول غير مكتمل.');
      setChecking(false);
      return;
    }
    return onAuthStateChanged(getAuth(app), async (nextUser) => {
      setUser(nextUser);
      setProfile(null);
      setForm(null);
      setError('');
      if (nextUser) {
        const { data, error: loadError } = await requireSupabaseClient().rpc('get_my_professional_profile');
        if (loadError) {
          setError(loadError.code === '42501' ? loadError.message : 'تعذر تحميل الملف التعريفي. تأكد من تحديث قاعدة البيانات.');
        } else {
          const payload = data as ProfilePayload;
          setProfile(payload);
          setForm(formFromPayload(payload));
        }
      }
      setChecking(false);
    });
  }, []);

  const change = (values: Partial<ProfileForm>) => setForm((current) => current && { ...current, ...values });

  const changeExperience = (index: number, values: Partial<Experience>) => {
    if (form) change({ experiences: form.experiences.map((item, position) => position === index ? { ...item, ...values } : item) });
  };

  const locate = () => {
    if (!navigator.geolocation) {
      setError('تحديد الموقع غير مدعوم في هذا المتصفح.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => change({ latitude: position.coords.latitude.toFixed(6), longitude: position.coords.longitude.toFixed(6) }),
      () => setError('تعذر تحديد موقعك. فعّل إذن الموقع ثم أعد المحاولة.'),
      { enableHighAccuracy: true, timeout: 12000 },
    );
  };

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!form) return;
    setError('');
    setNotice('');
    const latitude = form.latitude.trim() === '' ? null : Number(form.latitude);
    const longitude = form.longitude.trim() === '' ? null : Number(form.longitude);
    if ((latitude === null) !== (longitude === null) || Number.isNaN(latitude) || Number.isNaN(longitude)) {
      setError('أدخل خط العرض وخط الطول معاً بأرقام صحيحة، أو اتركهما فارغين.');
      return;
    }
    setSaving(true);
    const { data, error: saveError } = await requireSupabaseClient().rpc('save_my_professional_profile', {
      p_headline: form.headline,
      p_bio: form.bio,
      p_phone: form.phone,
      p_website: form.website,
      p_address: form.address,
      p_latitude: latitude,
      p_longitude: longitude,
      p_services: form.services.split(/\r?\n/).map((item) => item.trim()).filter(Boolean),
      p_experiences: form.experiences.filter((item) => item.title.trim()),
      p_visible: form.visible,
    });
    setSaving(false);
    if (saveError) {
      setError(saveError.code === '22023' || saveError.code === '42501' ? saveError.message : 'تعذر حفظ الملف التعريفي.');
      return;
    }
    const payload = data as ProfilePayload;
    setProfile(payload);
    setForm(formFromPayload(payload));
    setNotice('تم حفظ الملف التعريفي.');
  };

  const updateImage = async (kind: ImageKind, file: File | null) => {
    setError('');
    setNotice('');
    if (file && file.size > 2 * 1024 * 1024) {
      setError('حجم الصورة أكبر من 2 ميغابايت.');
      return;
    }
    setUploading(kind);
    try {
      const body = new FormData();
      body.set('kind', kind);
      if (file) body.set('file', file);
      else body.set('action', 'remove');
      const { data, error: requestError } = await invokeFirebaseFunction(user, 'professional-profile', { body });
      if (requestError) {
        const details = requestError.context instanceof Response
          ? await requestError.context.json().catch(() => null) as { error?: string } | null
          : null;
        throw new Error(details?.error ?? 'تعذر حفظ الصورة.');
      }
      const path = (data as { path: string | null }).path;
      setProfile((current) => current && { ...current, [kind === 'photo' ? 'photo_path' : 'logo_path']: path });
      setNotice(file ? 'تم رفع الصورة.' : 'تم حذف الصورة.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر حفظ الصورة.');
    } finally {
      setUploading(null);
    }
  };

  return (
    <main dir="rtl" className="min-h-screen pb-14">
      {profile && <Phase2Header active={profile.category} />}
      <div className="section-shell space-y-5 pt-8">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="kicker">ملفك العام</span>
            <h1 className="mt-3 text-3xl font-black text-brand-deep">{profile?.full_name ?? 'الملف التعريفي المهني'}</h1>
            <p className="mt-2 leading-7 text-slate-600">ما تكتبه هنا يراه الآخرون عند البحث عنك في الدليل.</p>
          </div>
          <Link href="/directory" className="focus-ring rounded-full border border-sky-200 bg-white px-5 py-2.5 text-sm font-bold text-brand-dark">عرض الدليل</Link>
        </header>

        {error && <Notice>{error}</Notice>}
        {notice && <Notice kind="success">{notice}</Notice>}
        {checking && <p className="py-10 text-center text-slate-500">جارٍ التحميل…</p>}
        {!checking && !user && <SignInPrompt message="سجّل الدخول بحسابك المهني لتعديل ملفك التعريفي." />}

        {profile && form && (
          <>
            <section className={`${panelClass} grid gap-6 sm:grid-cols-2`}>
              {([['photo', 'الصورة الشخصية أو صورة المقر', profile.photo_path], ['logo', 'الشعار', profile.logo_path]] as const).map(([kind, label, path]) => {
                const url = professionalMediaUrl(path);
                return (
                  <div key={kind} className="flex items-center gap-4">
                    <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-sky-100 bg-sky-50 text-xs text-slate-500">
                      {url ? <img src={url} alt={label} className={`h-full w-full ${kind === 'logo' ? 'object-contain' : 'object-cover'}`} /> : 'لا توجد'}
                    </div>
                    <div className="min-w-0 space-y-2">
                      <label className="block">
                        <span className="mb-1 block text-sm font-extrabold text-slate-700">{label}</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          disabled={uploading !== null}
                          onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.target.value = '';
                            if (file) void updateImage(kind, file);
                          }}
                          className="block w-full text-xs"
                        />
                      </label>
                      <p className="text-xs text-slate-500">{uploading === kind ? 'جارٍ الرفع…' : 'JPG أو PNG أو WebP حتى 2 ميغابايت.'}</p>
                      {url && <button type="button" onClick={() => void updateImage(kind, null)} disabled={uploading !== null} className="focus-ring text-xs font-bold text-rose-700 underline">حذف</button>}
                    </div>
                  </div>
                );
              })}
            </section>

            <form onSubmit={save} className="space-y-5">
              <section className={`${panelClass} grid gap-4 sm:grid-cols-2`}>
                <Field label="العنوان المهني المختصر" maxLength={160} value={form.headline} onChange={(event) => change({ headline: event.target.value })} placeholder="مثال: طبيب أطفال · 12 سنة خبرة" />
                <Field label="هاتف الاتصال" type="tel" dir="ltr" maxLength={32} value={form.phone} onChange={(event) => change({ phone: event.target.value })} />
                <label className="block sm:col-span-2">
                  <span className="mb-2 block text-sm font-extrabold text-slate-700">نبذة تعريفية</span>
                  <textarea rows={4} maxLength={1500} value={form.bio} onChange={(event) => change({ bio: event.target.value })} className={textareaClass} />
                </label>
                <Field label="عنوان المقر" maxLength={300} value={form.address} onChange={(event) => change({ address: event.target.value })} />
                <Field label="الموقع الإلكتروني (اختياري)" type="url" dir="ltr" maxLength={500} value={form.website} onChange={(event) => change({ website: event.target.value })} placeholder="https://" />
                <Field label="خط العرض" dir="ltr" inputMode="decimal" value={form.latitude} onChange={(event) => change({ latitude: event.target.value })} />
                <Field label="خط الطول" dir="ltr" inputMode="decimal" value={form.longitude} onChange={(event) => change({ longitude: event.target.value })} />
                <button type="button" onClick={locate} className="focus-ring justify-self-start rounded-full border border-sky-200 bg-sky-50 px-4 py-2 text-sm font-bold text-brand-dark sm:col-span-2">استخدم موقعي الحالي</button>
                <label className="block sm:col-span-2">
                  <span className="mb-2 block text-sm font-extrabold text-slate-700">الخدمات (خدمة في كل سطر)</span>
                  <textarea rows={4} value={form.services} onChange={(event) => change({ services: event.target.value })} className={textareaClass} />
                </label>
              </section>

              <section className={`${panelClass} space-y-4`}>
                <div>
                  <h2 className="text-xl font-black text-brand-deep">العمليات والتجارب الميدانية</h2>
                  <p className="mt-1 text-sm text-slate-600">لا تذكر أي معلومة تعرّف بمريض.</p>
                </div>
                {form.experiences.map((experience, index) => (
                  <fieldset key={index} className="grid gap-3 rounded-2xl border border-slate-200 p-4 sm:grid-cols-[1fr_9rem]">
                    <legend className="px-2 text-sm font-bold text-slate-600">تجربة {index + 1}</legend>
                    <Field label="العنوان" required minLength={2} maxLength={160} value={experience.title} onChange={(event) => changeExperience(index, { title: event.target.value })} />
                    <Field label="السنة" dir="ltr" inputMode="numeric" maxLength={4} pattern="(19|20)[0-9]{2}" value={experience.year} onChange={(event) => changeExperience(index, { year: event.target.value })} />
                    <label className="block sm:col-span-2">
                      <span className="mb-2 block text-sm font-extrabold text-slate-700">التفاصيل</span>
                      <textarea rows={2} maxLength={600} value={experience.description} onChange={(event) => changeExperience(index, { description: event.target.value })} className={textareaClass} />
                    </label>
                    <button type="button" onClick={() => change({ experiences: form.experiences.filter((_, position) => position !== index) })} className="focus-ring justify-self-start text-sm font-bold text-rose-700 underline">حذف التجربة</button>
                  </fieldset>
                ))}
                {form.experiences.length < 20 && (
                  <button type="button" onClick={() => change({ experiences: [...form.experiences, { title: '', year: '', description: '' }] })} className="focus-ring rounded-full border border-sky-200 bg-sky-50 px-4 py-2 text-sm font-bold text-brand-dark">+ إضافة تجربة أو عملية</button>
                )}
              </section>

              <section className={`${panelClass} space-y-4`}>
                <label className="flex items-start gap-3 text-sm font-bold text-slate-700">
                  <input type="checkbox" checked={form.visible} onChange={(event) => change({ visible: event.target.checked })} className="mt-1 h-4 w-4 accent-sky-700" />
                  <span>أظهر ملفي في الدليل العام<span className="mt-1 block text-xs font-normal text-slate-500">يظهر ما دام الحساب موثقاً والاشتراك فعالاً.</span></span>
                </label>
                <button type="submit" disabled={saving} className="focus-ring w-full rounded-full bg-brand-dark px-6 py-3.5 font-black text-white disabled:opacity-60">{saving ? 'جارٍ الحفظ…' : 'حفظ الملف التعريفي'}</button>
              </section>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
