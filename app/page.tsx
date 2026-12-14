import Image from 'next/image';
import Link from 'next/link';
import LandingMotion from './landing-motion';
import PublicBanners from './components/public-banners';

const services = [
  {
    number: '01',
    title: 'دليل الأطباء',
    text: 'تعرّف على المهنيين الصحيين وابحث عن المسار المناسب لك.',
    href: '/directory',
    icon: 'doctor',
  },
  {
    number: '02',
    title: 'ملفك الطبي',
    text: 'اجمع معلوماتك الصحية ووثائقك في مكان واحد واضح.',
    href: '/medical-file',
    icon: 'file',
  },
  {
    number: '03',
    title: 'مشاركة آمنة',
    text: 'اختر المعلومات والجهة والمدة قبل مشاركة أي تفصيل.',
    href: '/privacy',
    icon: 'shield',
  },
  {
    number: '04',
    title: 'المختبرات',
    text: 'تابع طلبات التحاليل ونتائجها ضمن مسارك الصحي.',
    href: '/lab',
    icon: 'lab',
  },
  {
    number: '05',
    title: 'الصيدليات',
    text: 'ابقَ على تواصل مع الصيدلية وخدماتها الرقمية.',
    href: '/pharmacy/order',
    icon: 'pharmacy',
  },
  {
    number: '06',
    title: 'خطط المنصة',
    text: 'اكتشف الخيارات المتاحة للأفراد والمهنيين.',
    href: '/plans',
    icon: 'plans',
  },
];

const steps = [
  { number: '01', title: 'أنشئ حسابك', text: 'ابدأ بملف يناسب دورك واحتياجاتك.' },
  { number: '02', title: 'اختر ما تشاركه', text: 'أنت تحدد المعلومات والجهة والمدة.' },
  { number: '03', title: 'تابع مسارك', text: 'اجمع الخطوات الصحية في تجربة أوضح.' },
];

const careTeam = [
  {
    title: 'الأطباء',
    text: 'مساحة عملية لمتابعة ما يشاركه المريض من معلومات.',
    image: '/female-doctor.jpg',
    alt: 'صورة توضيحية لمهنيّة صحية تحمل جهازاً لوحياً',
    href: '/doctor/share',
    className: 'doctor',
  },
  {
    title: 'المختبرات',
    text: 'طلبات ونتائج مرتبطة بصاحبها وبموافقته.',
    image: '/healthcare-team.jpg',
    alt: 'صورة توضيحية لفريق صحي يعمل معاً',
    href: '/lab',
    className: 'lab',
  },
  {
    title: 'الصيدليات',
    text: 'خدمات صيدلانية ضمن منظومة رعاية مترابطة.',
    image: '/doctor-portrait.jpg',
    alt: 'صورة توضيحية لمهني صحي يحمل جهازاً لوحياً',
    href: '/pharmacy',
    className: 'pharmacy',
  },
];

const principles = [
  { number: '01', title: 'قرارك بيدك', text: 'أنت تحدد ما تشاركه، ومع من، ولأي مدة.' },
  { number: '02', title: 'تجربة عربية', text: 'معلومات واضحة وتجربة مصممة لتكون أقرب إليك.' },
  { number: '03', title: 'خطوات متصلة', text: 'مكان واحد يساعدك على متابعة تفاصيل الرعاية.' },
];

function ServiceIcon({ name }: { name: string }) {
  const paths: Record<string, React.ReactNode> = {
    doctor: <><path d="M12 3v18M3 12h18" /><circle cx="12" cy="12" r="9" /></>,
    file: <><path d="M7 3h7l5 5v13H7z" /><path d="M14 3v6h6M10 14h6M10 18h6" /></>,
    shield: <><path d="M12 3 20 6v5c0 5-3.4 8.5-8 10-4.6-1.5-8-5-8-10V6z" /><path d="m8.5 12 2.2 2.2 4.8-4.8" /></>,
    lab: <><path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3" /><path d="M8 15h8" /></>,
    pharmacy: <><path d="M12 4v16M4 12h16" /><rect x="3" y="3" width="18" height="18" rx="6" /></>,
    plans: <><path d="m12 3 9 5-9 5-9-5z" /><path d="m3 13 9 5 9-5" /></>,
  };

  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

function Brand() {
  return (
    <Link href="/" className="cx-brand" aria-label="Doctor DZ الرئيسية">
      <span className="cx-brand-mark dz-logo-mark" aria-hidden="true"><img src="/logo-mark.png" alt="" /></span>
      <span className="cx-brand-name"><strong>Doctor DZ</strong><small>صحتك أقرب</small></span>
    </Link>
  );
}

export default function HomePage() {
  return (
    <main data-landing-page className="dz-landing cx-film">
      <LandingMotion />
      <div className="cx-grain" aria-hidden="true" />

      <header className="cx-header">
        <nav className="cx-nav" aria-label="التنقل الرئيسي">
          <Brand />

          <div className="cx-nav-links">
            <Link href="#services">الخدمات</Link>
            <Link href="#how-it-works">كيف تعمل؟</Link>
            <Link href="#care-team">للمهنيين</Link>
            <Link href="/directory">دليل الأطباء</Link>
          </div>

          <div className="cx-nav-actions">
            <Link href="/auth" className="cx-login">تسجيل الدخول</Link>
            <Link href="/auth" className="cx-btn cx-btn-primary cx-btn-small">ابدأ الآن <span aria-hidden="true">←</span></Link>
          </div>
        </nav>
        <nav className="cx-mobile-nav" aria-label="التنقل المختصر">
          <Link href="#services">الخدمات</Link>
          <Link href="#how-it-works">كيف تعمل؟</Link>
          <Link href="/directory">الدليل</Link>
          <Link href="/plans">الخطط</Link>
          <Link href="/privacy">الخصوصية</Link>
        </nav>
      </header>

      <div className="cx-banners">
        <PublicBanners />
      </div>

      <section className="cx-hero" aria-labelledby="hero-title">
        <div className="cx-hero-frame">
          <div className="cx-hero-media" data-parallax="hero">
            <div className="cx-hero-plate">
              <video
                className="cx-hero-video"
                src="/hero-consultation.mp4"
                poster="/hero-consultation-poster.jpg"
                autoPlay
                muted
                loop
                playsInline
                preload="metadata"
                aria-label="استشارة طبية منزلية، مشهد توضيحي وليس لموظفي Doctor DZ"
              />
            </div>
            <span className="cx-grade cx-grade-hero" aria-hidden="true" />
          </div>
          <span className="cx-hero-scrim" aria-hidden="true" />


          <div data-motion="hero-copy" className="cx-hero-copy">
            <p className="cx-eyebrow"><span aria-hidden="true" />الرعاية الصحية، بطريقة أقرب إليك</p>
            <h1 id="hero-title">
              <span className="cx-line"><span data-motion="hero-line">صحتك لها</span></span>{' '}
              <span className="cx-line"><span data-motion="hero-line"><em>مسار أوضح.</em></span></span>
            </h1>
            <p className="cx-lead">
              منصة صحية تجمع ملفك، ومواعيدك، والمهنيين الذين تختارهم — لتكون تفاصيل الرعاية أسهل في المتابعة.
            </p>
            <div className="cx-actions">
              <Link href="/auth" className="cx-btn cx-btn-primary">أنشئ حسابك <span aria-hidden="true">←</span></Link>
              <Link href="/directory" className="cx-btn cx-btn-ghost">استكشف الدليل <span aria-hidden="true">↗</span></Link>
            </div>
            <ul className="cx-trust-strip" aria-label="مزايا المنصة">
              <li><i aria-hidden="true">✓</i>بالعربية</li>
              <li><i aria-hidden="true">✓</i>موافقتك أولاً</li>
              <li><i aria-hidden="true">✓</i>رعاية مترابطة</li>
            </ul>
          </div>

          <article data-motion="hero-visual" className="cx-next-card" aria-label="خطوتك القادمة">
            <div className="cx-next-top">
              <span className="cx-live-dot" aria-hidden="true" />
              <span>خطوتك القادمة</span>
              <b>اليوم</b>
            </div>
            <div className="cx-next-content">
              <div className="cx-next-avatar">
                <Image src="/female-doctor.jpg" alt="" width={96} height={96} />
              </div>
              <p><strong>ملفك الصحي</strong><span>مساحتك الخاصة لمتابعة الرعاية</span></p>
              <span className="cx-next-arrow" aria-hidden="true">←</span>
            </div>
            <div className="cx-next-progress" aria-hidden="true"><span /></div>
            <small>ابدأ بإضافة أول معلومة</small>
          </article>
        </div>

      </section>

      <section id="services" className="cx-section cx-services" aria-labelledby="services-title">
        <div data-motion="reveal" className="cx-heading cx-heading-split">
          <div>
            <p className="cx-kicker"><span className="cx-mono">02</span> رعاية متكاملة تبدأ من هنا</p>
            <h2 id="services-title">كل ما تحتاجه<br />لصحة <em>أكثر ترابطاً.</em></h2>
          </div>
          <p>من ملفك الطبي إلى التواصل مع المهنيين، اكتشف خدمات تساعدك على ترتيب رحلتك الصحية.</p>
        </div>

        <div data-motion="reveal-group" className="cx-service-grid">
          {services.map((service) => (
            <Link key={service.number} href={service.href} className="cx-service">
              <span className="cx-service-number">{service.number}</span>
              <span className="cx-service-icon"><ServiceIcon name={service.icon} /></span>
              <h3>{service.title}</h3>
              <p>{service.text}</p>
              <span className="cx-service-link" aria-hidden="true">←</span>
            </Link>
          ))}
        </div>
      </section>

      <section id="how-it-works" className="cx-section cx-process" aria-labelledby="process-title">
        <figure className="cx-process-frame">
          <div className="cx-process-window">
            <div className="cx-process-media" data-parallax="frame">
              <Image src="/doctor-portrait.jpg" alt="" fill sizes="(max-width: 860px) 100vw, 46vw" />
              <span className="cx-grade" aria-hidden="true" />
            </div>
          </div>
          <figcaption>بخطوات بسيطة <span aria-hidden="true">—</span> الرعاية تبدأ من قرارك.</figcaption>
        </figure>
        <div className="cx-process-copy">
          <div data-motion="reveal" className="cx-heading">
            <p className="cx-kicker"><span className="cx-mono">03</span> بداية سهلة، وخيارات واضحة</p>
            <h2 id="process-title">الرعاية تبدأ<br />بـ <em>خطوة منك.</em></h2>
          </div>
          <ol data-motion="reveal-group" className="cx-chapters">
            {steps.map((step) => (
              <li key={step.number}>
                <span className="cx-chapter-label">فصل <b className="cx-mono">{step.number}</b></span>
                <div><h3>{step.title}</h3><p>{step.text}</p></div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section id="care-team" className="cx-section cx-team" aria-labelledby="team-title">
        <div data-motion="reveal" className="cx-heading cx-heading-row">
          <div>
            <p className="cx-kicker"><span className="cx-mono">04</span> لكل فرد في منظومة الرعاية</p>
            <h2 id="team-title">معاً، تصير الصورة <em>أوضح.</em></h2>
          </div>
          <Link href="/directory" className="cx-text-link">تعرّف على الدليل <span aria-hidden="true">←</span></Link>
        </div>

        <div data-motion="reveal-group" className="cx-team-grid">
          {careTeam.map((member, index) => (
            <Link key={member.title} href={member.href} className={`cx-still cx-still-${member.className}`}>
              <div className="cx-still-media">
                <Image src={member.image} alt={member.alt} fill sizes="(max-width: 860px) 100vw, 33vw" />
                <span className="cx-grade" aria-hidden="true" />
                <span className="cx-still-index cx-mono" aria-hidden="true">0{index + 1}</span>
                <span className="cx-still-arrow" aria-hidden="true">↗</span>
              </div>
              <div className="cx-still-credit"><h3>{member.title}</h3><p>{member.text}</p></div>
            </Link>
          ))}
        </div>
      </section>

      <section className="cx-trust" aria-label="أساس الرعاية الرقمية">
        <div className="cx-trust-media" data-parallax="band" aria-hidden="true">
          <Image src="/healthcare-team.jpg" alt="" fill sizes="100vw" />
          <span className="cx-grade" />
        </div>
        <div className="cx-trust-inner">
          <div data-motion="reveal" className="cx-trust-intro">
            <p className="cx-kicker"><span className="cx-mono">05</span> نضع الإنسان في قلب التجربة</p>
            <h2>تقنية صحية،<br /><em>بروح إنسانية.</em></h2>
          </div>
          <div data-motion="reveal-group" className="cx-principles">
            {principles.map((item) => (
              <article key={item.number}>
                <span className="cx-mono">{item.number}</span>
                <h3>{item.title}</h3>
                <p>{item.text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="cx-closing" aria-label="ابدأ استخدام المنصة">
        <div className="cx-closing-media" aria-hidden="true">
          <Image src="/doctor-consultation.jpg" alt="" fill sizes="100vw" />
        </div>
        <div data-motion="reveal" className="cx-closing-copy">
          <p className="cx-kicker cx-kicker-center">خطوتك الصحية تبدأ اليوم</p>
          <h2>خلّ رحلتك الصحية<br /><em>أبسط وأقرب.</em></h2>
          <div className="cx-closing-actions">
            <Link href="/auth" className="cx-btn cx-btn-primary">ابدأ رحلتك <span aria-hidden="true">←</span></Link>
            <Link href="/privacy" className="cx-closing-link">اطّلع على الخصوصية أولاً</Link>
          </div>
          <p className="cx-credit-line" aria-hidden="true"><span>صحتك أولويتنا</span><i /><span className="cx-mono">DOCTOR DZ</span></p>
        </div>
      </section>

      <footer className="cx-footer">
        <div className="cx-footer-inner">
          <Brand />
          <p>© 2026 Doctor DZ</p>
          <nav aria-label="روابط التذييل">
            <Link href="/directory">الدليل المهني</Link>
            <Link href="/plans">الخطط</Link>
            <Link href="/privacy">الخصوصية</Link>
            <Link href="/auth">الحساب</Link>
            <Link href="/admin">لوحة الإدارة</Link>
          </nav>
        </div>
      </footer>
    </main>
  );
}
