import Link from 'next/link';

const legalTodos = [
  'إجراء مراجعة قانونية للامتثال لقانون 18-07 واللوائح ذات الصلة في الجزائر.',
  'تحديد مكان الاستضافة المستقل وتدقيق الالتزام بمتطلبات الحماية والحياد الرقابي.',
  'تحديد صلاحيات الاستضافة والاعتماد الأمني المناسب قبل الإنتاج الكامل.',
  'المراجعة النهائية لسياسات الموافقة والحق في الوصول والتصحيح والحذف.',
  'تحديد مدة الاحتفاظ بالرسائل والإحالات وآلية تصحيحها وحذفها قبل الإطلاق.',
];

export default function PrivacyPage() {
  return (
    <main className="section-shell py-12 md:py-16">
      <div className="soft-card rounded-[32px] p-6 md:p-10">
        <div className="mb-8 flex items-center justify-between gap-4">
          <div>
            <span className="kicker">الخصوصية</span>
            <h1 className="mt-4 text-3xl font-black text-brand-deep md:text-5xl">صفحة الموافقة والخصوصية</h1>
          </div>
          <Link href="/auth" className="focus-ring inline-flex items-center rounded-full bg-brand-dark px-5 py-3 text-sm font-bold text-white hover:bg-brand-deep">
            العودة للتسجيل
          </Link>
        </div>

        <div className="space-y-8 text-slate-700">
          <section className="rounded-[24px] border border-amber-300 bg-amber-50 p-5 text-amber-950">
            <h2 className="text-lg font-black">نسخة أولية — ليست سياسة معتمدة قانونياً</h2>
            <p className="mt-2 leading-7">
              يجب استكمال المراجعة القانونية والتنظيمية قبل استخدام المنصة لمعالجة بيانات حقيقية، وخصوصاً البيانات الصحية. البنود أدناه وصف تمهيدي وليست إثباتاً للامتثال أو استشارة قانونية.
            </p>
          </section>

          <section className="rounded-[28px] bg-sky-50 p-6">
            <h2 className="text-2xl font-black text-brand-deep">مقدمة</h2>
            <p className="mt-3 text-lg leading-8">
              تحترم منصة Doctor DZ الخصوصية والسرية. يلتزم النظام بتقليل جمع البيانات الشخصية إلى الحد المطلوب، مع الحفاظ على إمكانية الوصول الآمن للمرضى والأطباء والمختبرات والصيدليات داخل الإطار القانوني المعتمد.
            </p>
          </section>

          <section className="grid gap-6 md:grid-cols-2">
            <article className="rounded-[24px] border border-sky-100 bg-white p-6">
              <h3 className="text-xl font-black text-brand-deep">ما الذي نحدده؟</h3>
              <ul className="mt-4 space-y-3 text-base leading-8">
                <li>• بيانات الحساب الأساسية: البريد الإلكتروني أو رقم الهاتف ونوع الحساب.</li>
                <li>• بيانات الملف الشخصي العامة مثل الاسم، النوع، والتخصص أو النشاط.</li>
                <li>• معلومات الاتصال الأساسية اللازمة لتقديم الخدمة داخل المنصة.</li>
                <li>• بيانات العيادة التي يدخلها الطبيب، مثل العنوان وساعات العمل والخدمات والأسعار وطرق الدفع؛ ولا تُنشر تلقائياً في الدليل العام، ولا تشمل رقم اتصال.</li>
                <li>• الملف التعريفي العام للمهني (الصورة والشعار والنبذة والهاتف والعنوان والموقع والخدمات والتجارب) يدخله صاحب الحساب بنفسه، ولا يظهر في الدليل إلا إذا فعّل الظهور. الصور المرفوعة متاحة لكل من يملك رابطها.</li>
                <li>• مرفقات الأشعة (PDF وصور) التي يرفعها مركز الأشعة على طلب: تُحفظ في تخزين خاص، ويراها المركز أثناء سريان إذن المريض، ثم المريض والطبيب صاحب الطلب بعد اكتماله، ويُسجّل كل تنزيل.</li>
                <li>• يمكنك طلب حذف حسابك من صفحة <Link href="/account" className="font-bold underline">حسابي</Link>. ينفّذه المسؤول: يُلغى الدخول وتُمسح بيانات الهوية والملف العام وصوره، وتبقى السجلات الطبية والمالية وسجل التدقيق ووثائق التحقق إلى أن تُحدَّد مدة الاحتفاظ بها.</li>
                <li>• محتوى الرسائل النصية بين المريض والطبيب وملخصات الإحالة التي يصرح المريض بمشاركتها.</li>
              </ul>
            </article>

            <article className="rounded-[24px] border border-sky-100 bg-white p-6">
              <h3 className="text-xl font-black text-brand-deep">كيف نستخدمها؟</h3>
              <ul className="mt-4 space-y-3 text-base leading-8">
                <li>• لتحقق الهوية وتفعيل الحسابات في النظام.</li>
                <li>• لتقييد الوصول إلى الملف الشخصي حسب الفئة المختارة.</li>
                <li>• لتقديم الخدمة الصحية داخل حدود الأمان والخصوصية المعتمدة.</li>
                <li>• لعرض المحادثة على المريض والطبيب المشاركين فقط، وعرض ملخص الإحالة للطبيب المستقبِل المحدد بموافقة منفصلة.</li>
              </ul>
            </article>
          </section>

          <section className="rounded-[28px] border border-sky-100 bg-white p-6">
            <h2 className="text-2xl font-black text-brand-deep">إقرار الموافقة</h2>
            <p className="mt-3 text-base leading-8">
              يقر المستخدم بأنه قد اطلع على سياسة الخصوصية، واستوعب أن ربط الحساب في المنصة يعتمد على التحقق من الهوية، وأن البيانات الشخصية ستخضع للتحكم المناسب مع التطبيق الدقيق لسياسات الوصول والحدّ من عرض المعلومات فقط للمستخدم صاحب الحق.
            </p>
          </section>

          <section className="rounded-[28px] border border-amber-200 bg-amber-50 p-6">
            <h2 className="text-2xl font-black text-brand-deep">مهام المراجعة القانونية</h2>
            <ul className="mt-4 space-y-3 text-base leading-8">
              {legalTodos.map((item) => (
                <li key={item}>• {item}</li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </main>
  );
}
