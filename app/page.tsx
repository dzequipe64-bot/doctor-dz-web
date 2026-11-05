import Image from 'next/image';
import Link from 'next/link';
import FadeContent from './components/fade-content';
import LandingMotion from './landing-motion';
import PublicBanners from './components/public-banners';

const benefits = [
  {
    title: 'تسجيل سريع',
    text: 'إعداد حساب من خطوة واحدة مع اختيار الفئة المناسبة لطبيعة العمل أو الخدمة.',
    image: '/feature-art/benefit-account.webp',
  },
  {
    title: 'مراجعة موثوقة',
    text: 'معلومات محدثة وآمنة لمرضى، أطباء، مختبرات، وصيدليات ضمن نفس النظام.',
    image: '/feature-art/benefit-review.webp',
  },
  {
    title: 'خصوصية متقدمة',
    text: 'تحكم واضح في الموافقة والهوية مع توثيق للسياسات والامتثال القانوني.',
    image: '/feature-art/benefit-privacy.webp',
  },
];

const stats = [
  { value: '24/7', label: 'إشعارات وتحديثات' },
  { value: '4', label: 'فئات أساسية' },
  { value: '100%', label: 'تجربة عربية' },
];

export default function HomePage() {
  return (
    <main data-landing-page className="min-h-screen pb-16 text-brand-dark">
      <LandingMotion />
      <header className="section-shell pt-6">
        <nav className="soft-card flex items-center justify-between rounded-[28px] px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-dark text-lg font-black text-white shadow-soft">
              DZ
            </div>
            <div>
              <p className="text-lg font-extrabold">Doctor DZ</p>
              <p className="text-[10px] font-medium text-slate-500">طبيعة ذكية، رعاية مريحة</p>
            </div>
          </div>
          <div className="hidden items-center gap-8 text-sm font-semibold text-slate-600 md:flex">
            <Link className="transition hover:text-brand-dark" href="#how-it-helps">كيف يساعدنا</Link>
            <Link className="transition hover:text-brand-dark" href="#privacy">الخصوصية</Link>
            <Link className="transition hover:text-brand-dark" href="/directory">الدليل المهني</Link>
            <Link className="transition hover:text-brand-dark" href="/plans">الاشتراكات</Link>
            <Link className="transition hover:text-brand-dark" href="/auth">تسجيل الدخول</Link>
          </div>
          <Link
            href="/auth"
            className="focus-ring inline-flex items-center justify-center rounded-full bg-brand-dark px-5 py-2.5 text-sm font-bold text-white transition hover:-translate-y-0.5 hover:bg-brand-deep"
          >
            ابدأ الآن
          </Link>
        </nav>
      </header>

      <PublicBanners />

      <section className="section-shell pt-10 md:pt-16">
        <div className="grid items-center gap-8 lg:grid-cols-[1.15fr_0.85fr]">
          <div data-motion="hero-copy" className="space-y-6">
            <span className="kicker">
              <span className="kicker-dot" />
              منصة صحية جزائرية موجهة للثقة
            </span>
            <div className="space-y-4">
              <h1 className="text-balance text-4xl font-black leading-[1.2] text-brand-deep lg:text-6xl">
                رعاية صحية أكثر سلاسة لكل من المرضى والأطباء والمختبرات والصيدليات.
              </h1>
              <p className="max-w-xl text-lg leading-8 text-slate-600">
                نراعي تجربة المستخدم في الجزائر من خلال منصة عربية أولاً، جاهزة للوصول الآمن والاحترافية في إدارة المواعيد، التواصل، ومتابعة الحالة الصحية.
              </p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row">
              <Link
                href="/auth"
                className="focus-ring inline-flex items-center justify-center rounded-full bg-brand-sky px-6 py-3 text-base font-bold text-brand-deep transition hover:-translate-y-0.5 hover:bg-[#78d3fd]"
              >
                إنشاء حساب جديد
              </Link>
              <Link
                href="/privacy"
                className="focus-ring inline-flex items-center justify-center rounded-full border border-sky-300 bg-white px-6 py-3 text-base font-bold text-brand-dark transition hover:border-sky-400 hover:bg-sky-50"
              >
                قراءة سياسة الخصوصية
              </Link>
            </div>
            <div className="grid max-w-md grid-cols-3 gap-3 pt-3">
              {stats.map((item) => (
                <div key={item.label} className="rounded-2xl border border-sky-100 bg-white/80 px-3 py-4 text-center shadow-sm">
                  <p className="text-2xl font-black text-brand-deep">{item.value}</p>
                  <p className="mt-1 text-[11px] leading-5 text-slate-500">{item.label}</p>
                </div>
              ))}
            </div>
          </div>

          <div data-motion="hero-visual" className="landing-hero-visual relative flex justify-center">
            <div aria-hidden="true" className="landing-hero-seal">
              <span className="landing-hero-seal-mark">DZ</span>
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M12 5v14M5 12h14" />
              </svg>
            </div>
            <div className="landing-hero-frame soft-card relative w-full max-w-[520px] overflow-hidden rounded-[32px] p-3">
              <div className="absolute inset-0 bg-gradient-to-br from-sky-100 via-transparent to-[#d8effc]" />
              <FadeContent className="relative rounded-[28px] bg-white/70 p-4">
                <Image
                  src="/hero-health.svg"
                  alt="رسم توضيحي لمدينة طبية ودعم صحي"
                  width={760}
                  height={620}
                  priority
                  className="h-auto w-full rounded-[22px]"
                />
              </FadeContent>
            </div>
          </div>
        </div>
      </section>

      <section id="how-it-helps" className="section-shell pt-20">
        <div data-motion="reveal" className="landing-section-heading mb-8 text-center">
          <span className="kicker">كيف يساعدنا</span>
          <h2 className="mt-5 text-balance text-3xl font-black text-brand-deep md:text-5xl">
            نظام صحي مصمم ليعزز الثقة، السرعة، والراحة.
          </h2>
        </div>
        <div data-motion="reveal-group" className="grid gap-5 md:grid-cols-3">
          {benefits.map((benefit) => (
            <article key={benefit.title} className="soft-card rounded-[28px] p-6 transition hover:-translate-y-1 hover:shadow-soft">
              <Image
                src={benefit.image}
                alt=""
                aria-hidden="true"
                width={480}
                height={320}
                sizes="(max-width: 767px) 100vw, 33vw"
                className="mb-4 h-32 w-full object-contain"
              />
              <h3 className="text-2xl font-extrabold text-brand-deep">{benefit.title}</h3>
              <p className="mt-3 text-base leading-8 text-slate-600">{benefit.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section id="service-portals" className="section-shell pt-20">
        <div data-motion="reveal" className="landing-section-heading mb-8 text-center">
          <span className="kicker">بوابات المنصة</span>
          <h2 className="mt-5 text-balance text-3xl font-black text-brand-deep md:text-4xl">
            مساحة آمنة لكل دور في الرعاية.
          </h2>
          <p className="mx-auto mt-3 max-w-2xl leading-7 text-slate-600">
            لا تُفتح كل مساحة إلا للحساب المناسب بعد تسجيل الدخول والتحقق من الصلاحية.
          </p>
        </div>
        <div data-motion="reveal-group" className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <Link href="/medical-file" className="landing-role-card soft-card focus-ring rounded-[24px] p-6 transition hover:shadow-soft">
            <Image src="/feature-art/patient-record.webp" alt="" aria-hidden="true" width={480} height={320} sizes="(max-width: 767px) 100vw, (max-width: 1023px) 50vw, 25vw" className="landing-role-art mb-3 h-28 w-full object-contain md:h-32" />
            <div className="flex items-center gap-3">
              <span aria-hidden="true" className="flex h-11 w-11 items-center justify-center rounded-2xl bg-sky-100 text-brand-dark">
                <svg viewBox="0 0 24 24" fill="none" className="h-6 w-6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="9" cy="8" r="3.25" />
                  <path d="M3.5 20v-1.25a5.5 5.5 0 0 1 5.5-5.5h0a5.5 5.5 0 0 1 5.5 5.5V20" />
                  <path d="M18 6.5v5M15.5 9h5" />
                </svg>
              </span>
              <span className="rounded-full bg-sky-50 px-3 py-1 text-xs font-bold text-sky-800">حساب المريض</span>
            </div>
            <h3 className="mt-4 text-xl font-black text-brand-deep">الملف الطبي للمريض</h3>
            <p className="mt-2 text-sm leading-6 text-slate-600">راجع النتائج، أدر موافقات المختبر، وشارك ما تختاره مع طبيب.</p>
          </Link>
          <Link href="/lab" className="landing-role-card soft-card focus-ring rounded-[24px] p-6 transition hover:shadow-soft">
            <Image src="/feature-art/lab-intake.webp" alt="" aria-hidden="true" width={480} height={320} sizes="(max-width: 767px) 100vw, (max-width: 1023px) 50vw, 25vw" className="landing-role-art mb-3 h-28 w-full object-contain md:h-32" />
            <div className="flex items-center gap-3">
              <span aria-hidden="true" className="flex h-11 w-11 items-center justify-center rounded-2xl bg-teal-50 text-teal-800">
                <svg viewBox="0 0 24 24" fill="none" className="h-6 w-6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 3h6M10 3v6.5l-5.2 8.2A2.2 2.2 0 0 0 6.65 21h10.7a2.2 2.2 0 0 0 1.85-3.3L14 9.5V3" />
                  <path d="M7.8 15h8.4M9 12.5h6" />
                </svg>
              </span>
              <span className="rounded-full bg-teal-50 px-3 py-1 text-xs font-bold text-teal-800">للمختبر</span>
            </div>
            <h3 className="mt-4 text-xl font-black text-brand-deep">استقبال المختبر</h3>
            <p className="mt-2 text-sm leading-6 text-slate-600">أرسل نتيجة منظمة أو تقريراً خاصاً بعد موافقة المريض.</p>
          </Link>
          <Link href="/doctor/share" className="landing-role-card soft-card focus-ring rounded-[24px] p-6 transition hover:shadow-soft">
            <Image src="/feature-art/doctor-results.webp" alt="" aria-hidden="true" width={480} height={320} sizes="(max-width: 767px) 100vw, (max-width: 1023px) 50vw, 25vw" className="landing-role-art mb-3 h-28 w-full object-contain md:h-32" />
            <div className="flex items-center gap-3">
              <span aria-hidden="true" className="flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-800">
                <svg viewBox="0 0 24 24" fill="none" className="h-6 w-6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M6 4v5a4 4 0 0 0 8 0V4M6 4h3M14 4h3v2" />
                  <path d="M17 6v8a4 4 0 0 1-4 4h-1" />
                  <circle cx="10" cy="18" r="2" />
                  <path d="M6 4a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0ZM20 6a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z" />
                </svg>
              </span>
              <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-800">حساب الطبيب</span>
            </div>
            <h3 className="mt-4 text-xl font-black text-brand-deep">عرض مشاركة الطبيب</h3>
            <p className="mt-2 text-sm leading-6 text-slate-600">اطّلع على النتائج التي اختار المريض مشاركتها ضمن الإذن المحدد.</p>
          </Link>
          <Link href="/auth" className="landing-role-card soft-card focus-ring rounded-[24px] p-6 transition hover:shadow-soft">
            <Image src="/feature-art/pharmacy.webp" alt="" aria-hidden="true" width={480} height={320} sizes="(max-width: 767px) 100vw, (max-width: 1023px) 50vw, 25vw" className="landing-role-art mb-3 h-28 w-full object-contain md:h-32" />
            <span className="rounded-full bg-teal-50 px-3 py-1 text-xs font-bold text-teal-800">للصيدلية</span>
            <h3 className="mt-4 text-xl font-black text-brand-deep">مساحة الصيدلية</h3>
            <p className="mt-2 text-sm leading-6 text-slate-600">سجّل الدخول أو أنشئ حساباً لفئة الصيدلية من بوابة الحسابات المهنية.</p>
          </Link>
        </div>
      </section>

      <section id="privacy" className="section-shell pt-20">
        <div data-motion="reveal" className="soft-card rounded-[32px] p-6 md:p-10">
          <div className="grid gap-6 md:grid-cols-[1.2fr_0.8fr] md:items-center">
            <div>
              <span className="kicker">الخصوصية والامتثال</span>
              <h3 className="mt-4 text-balance text-3xl font-black text-brand-deep md:text-4xl">
                كل حساب يتطلب موافقة واضحة وحق وصول منظم.
              </h3>
              <p className="mt-4 max-w-xl text-lg leading-8 text-slate-600">
                نجعل من الشفافية جزءًا أساسيًا من تجربة المستخدم: سياسات خصوصية واضحة، تفعيل حسابات متدرج حسب الفئة، وإشعارات مناسبة قبل أي مشاركة معلومات شخصية.
              </p>
            </div>
            <div className="rounded-[28px] bg-gradient-to-br from-brand-light via-white to-sky-50 p-6">
              <ul className="space-y-4 text-sm font-medium text-slate-700">
                <li className="flex items-start gap-3">
                  <span className="mt-1 inline-block h-2.5 w-2.5 rounded-full bg-brand-sky" />
                  الموافقة قبل التعامل مع البيانات الطبية.
                </li>
                <li className="flex items-start gap-3">
                  <span className="mt-1 inline-block h-2.5 w-2.5 rounded-full bg-brand-sky" />
                  الوصول محصور للهوية الصحيحة فقط.
                </li>
                <li className="flex items-start gap-3">
                  <span className="mt-1 inline-block h-2.5 w-2.5 rounded-full bg-brand-sky" />
                  مراجعة قانونية في الجزائر ضمن إطار 18-07.
                </li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      <footer className="section-shell pt-20">
        <div className="flex flex-col gap-4 border-t border-sky-100 py-8 text-sm text-slate-600 md:flex-row md:items-center md:justify-between">
          <div className="font-bold text-brand-dark">Doctor DZ</div>
          <div>© 2026 منصة صحية عربية موجهة للثقة والسرية.</div>
          <div className="grid grid-cols-2 gap-x-5 gap-y-3 sm:flex sm:flex-wrap sm:items-center sm:gap-4">
            <Link href="/directory" className="hover:text-brand-dark">الدليل المهني</Link>
            <Link href="/plans" className="hover:text-brand-dark">الاشتراكات</Link>
            <Link href="/privacy" className="hover:text-brand-dark">سياسة الخصوصية</Link>
            <Link href="/auth" className="hover:text-brand-dark">الحساب</Link>
            <Link href="/admin" className="hover:text-brand-dark">لوحة الإدارة</Link>
          </div>
        </div>
      </footer>
    </main>
  );
}
