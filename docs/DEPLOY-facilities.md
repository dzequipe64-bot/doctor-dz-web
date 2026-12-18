# نشر ميزة العيادات والمستشفيات

نفّذ الخطوات بالترتيب من مجلد المشروع. لا تعِد نشر الموقع قبل نجاح الخطوتين 2 و3.

## 0. التحضير (مرة واحدة)
```
npm i -g supabase firebase-tools
supabase login
firebase login
supabase link --project-ref crddushslkemxoqehqep
```

## 1. نسخة احتياطية
من لوحة Supabase: Database ← Backups، أو `supabase db dump -f backup.sql`.

## 2. الترحيلات (046 إلى 056، بهذا الترتيب)
```
supabase db push
```
الأمر يطبّق ما لم يُطبَّق بعد فقط. تأكد من تفعيل امتداد `pg_cron` (Database ← Extensions) قبل الترحيلين 051 وما بعده.

## 3. الدوال الطرفية
```
supabase functions deploy assign-role --no-verify-jwt
supabase functions deploy sync-profile-claims --no-verify-jwt
supabase functions deploy facility-registration --no-verify-jwt
supabase functions deploy admin-operations --no-verify-jwt
supabase functions deploy accept-facility-staff-invitation --no-verify-jwt
```
الدالة الأخيرة تحتاج الأسرار نفسها التي تستعملها `accept-radiology-staff-invitation`:
`FIREBASE_PROJECT_ID` و`FIREBASE_CLIENT_EMAIL` و`FIREBASE_PRIVATE_KEY`.

## 4. اختبار بحسابات تجريبية (قبل النشر العام)
1. سجّل حساب عيادة، أكمل الملف، أرسله. تحقق من ظهور تنبيه في لوحة الإدارة.
2. اعتمد الملف من الإدارة بعد قبول الوثائق. تحقق من بدء تجربة شهر واحد.
3. من العيادة: عدّل البيانات، فعّل النشر في الدليل، وحدّد الموقع.
4. أرسل إثبات دفع من `/plans` واعتمده من الإدارة.
5. سجّل حساب مستشفى. تحقق أن `/plans` تعرض له أنه بلا اشتراك، وأن أي محاولة دفع تُرفض.
6. ادعُ موظفاً بدور، افتح الرابط ببريده، وتحقق أن صلاحياته تتبع دوره.
7. أرسل إشعاراً من العيادة إلى كود مريض مسجّل، وتحقق من وصوله في "حسابي".

## 5. نشر الموقع
```
npm run build
firebase deploy --only hosting
```
