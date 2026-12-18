'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getAuth, onAuthStateChanged } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { Notice, Phase2Header, SignInPrompt } from '@/app/phase2-ui';
import { CopyCode } from '@/app/components/copy-code';
import { MyClinics } from '@/app/components/my-clinics';
import { MyDoctors } from '@/app/components/my-doctors';
import { getFirebaseApp } from '@/lib/firebase';
import { requireSupabaseClient } from '@/lib/supabase';

type AccountNotice = { id: string; sender: string; title: string; message: string; created_at: string; read: boolean };
type Account = {
  full_name: string;
  patient_code: string | null;
  professional_code: string | null;
  category: 'patient' | 'doctor' | 'lab' | 'pharmacy' | 'radiology' | 'doctor_staff' | 'radiology_staff' | 'clinic' | 'hospital';
};

export default function AccountPage() {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(true);
  const [account, setAccount] = useState<Account | null>(null);
  const [notices, setNotices] = useState<AccountNotice[]>([]);
  const [requestedAt, setRequestedAt] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadRequest = async () => {
    const { data, error: loadError } = await requireSupabaseClient().rpc('get_my_account_deletion');
    if (loadError) throw new Error('تعذر تحميل حالة الحساب.');
    setRequestedAt((data as { requested_at: string } | null)?.requested_at ?? null);
  };

  useEffect(() => {
    const app = getFirebaseApp();
    if (!app) {
      setError('إعداد تسجيل الدخول غير مكتمل.');
      setChecking(false);
      return;
    }
    return onAuthStateChanged(getAuth(app), async (nextUser) => {
      setUser(nextUser);
      setAccount(null);
      setError('');
      if (nextUser) {
        try {
          const { data, error: profileError } = await requireSupabaseClient()
            .from('profiles').select('full_name, category, patient_code, professional_code').eq('user_id', nextUser.uid).maybeSingle();
          if (profileError || !data) throw new Error('تعذر تحميل ملف الحساب.');
          await loadRequest();
          setAccount(data as Account);
          const noticeResult = await requireSupabaseClient().rpc('get_my_account_notices');
          if (!noticeResult.error) {
            const payload = noticeResult.data as { unread: number; items: AccountNotice[] };
            setNotices(payload.items);
            if (payload.unread > 0) void requireSupabaseClient().rpc('mark_my_account_notices_read');
          }
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : 'تعذر تحميل ملف الحساب.');
        }
      }
      setChecking(false);
    });
  }, []);

  const run = async (name: 'request_account_deletion' | 'cancel_account_deletion', values?: { p_reason: string }) => {
    setBusy(true);
    setError('');
    try {
      const { error: requestError } = await requireSupabaseClient().rpc(name, values);
      if (requestError) throw new Error('تعذر تنفيذ الطلب.');
      await loadRequest();
      setUnderstood(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تنفيذ الطلب.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main dir="rtl" className="min-h-screen pb-14">
      {account && <Phase2Header active={account.category} />}
      <div className="section-shell mx-auto max-w-2xl space-y-5 pt-8">
        <h1 className="text-3xl font-black text-brand-deep">حسابي</h1>
        {error && <Notice>{error}</Notice>}
        {checking && <p className="py-10 text-center text-slate-500">جارٍ التحميل…</p>}
        {!checking && !user && <SignInPrompt message="سجّل الدخول لإدارة حسابك." />}
        {account && (
          <>
            <section className="rounded-[24px] border border-sky-100 bg-white p-6 shadow-sm">
              <p className="font-black text-brand-deep">{account.full_name}</p>
              <p dir="ltr" className="mt-1 text-right text-sm text-slate-600">{user?.email ?? user?.phoneNumber}</p>
              <p className="mt-3 text-sm text-slate-600">
                <Link href="/privacy" className="font-bold text-brand-dark underline">سياسة الخصوصية</Link>
              </p>
            </section>

            {(account.patient_code ?? account.professional_code) && (
              <CopyCode code={(account.patient_code ?? account.professional_code)!} label="كود حسابك (شاركه عند التنسيق مع مؤسسة أو طبيب)" />
            )}

            {account.category === 'patient' && <MyClinics />}
            {account.category === 'patient' && <MyDoctors />}

            <section className="rounded-[24px] border border-sky-100 bg-white p-6 shadow-sm" aria-labelledby="notices-title">
              <h2 id="notices-title" className="text-lg font-black text-brand-deep">الإشعارات الواردة</h2>
              {notices.length === 0 ? <p className="mt-2 text-sm text-slate-500">لا توجد إشعارات.</p> : (
                <ul className="mt-3 space-y-3">
                  {notices.map((item) => (
                    <li key={item.id} className={`rounded-2xl border px-4 py-3 text-sm ${item.read ? 'border-slate-100' : 'border-sky-200 bg-sky-50'}`}>
                      <p className="font-black text-slate-800">{item.title}</p>
                      <p className="mt-1 leading-7 text-slate-600">{item.message}</p>
                      <p className="mt-1 text-xs text-slate-400">من {item.sender} · {new Date(item.created_at).toLocaleDateString('ar-DZ-u-nu-latn')}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rounded-[24px] border border-rose-200 bg-white p-6 shadow-sm">
              <h2 className="text-xl font-black text-rose-800">حذف الحساب</h2>
              {requestedAt ? (
                <>
                  <p className="mt-2 leading-7 text-slate-700">
                    استلمنا طلبك بتاريخ {new Date(requestedAt).toLocaleDateString('ar-DZ-u-nu-latn')}. سينفّذه المسؤول. يمكنك إلغاؤه قبل التنفيذ.
                  </p>
                  <button type="button" onClick={() => void run('cancel_account_deletion')} disabled={busy} className="focus-ring mt-4 rounded-full border border-sky-200 px-5 py-2.5 text-sm font-bold text-brand-dark disabled:opacity-60">إلغاء طلب الحذف</button>
                </>
              ) : (
                <form onSubmit={(event) => { event.preventDefault(); void run('request_account_deletion', { p_reason: reason }); }} className="mt-2 space-y-4">
                  <ul className="list-inside list-disc text-sm leading-7 text-slate-700">
                    <li>يختفي ملفك من الدليل العام فور إرسال الطلب.</li>
                    <li>عند التنفيذ يُلغى الدخول، ويُمسح اسمك وبريدك وهاتفك وملفك التعريفي وصورك.</li>
                    <li>تبقى السجلات الطبية والمالية وسجل التدقيق ووثائق التحقق حسب ما يفرضه القانون.</li>
                    <li>لا يُسترجع ما تبقى من اشتراكك تلقائياً.</li>
                  </ul>
                  <label className="block">
                    <span className="mb-2 block text-sm font-extrabold text-slate-700">السبب (اختياري)</span>
                    <textarea rows={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} className="focus-ring w-full rounded-[14px] border border-slate-200 px-4 py-3" />
                  </label>
                  <label className="flex items-start gap-3 text-sm font-bold text-slate-700">
                    <input type="checkbox" checked={understood} onChange={(event) => setUnderstood(event.target.checked)} className="mt-1 h-4 w-4" />
                    <span>فهمت أن الحذف لا يمكن التراجع عنه بعد تنفيذه.</span>
                  </label>
                  <button type="submit" disabled={!understood || busy} className="focus-ring w-full rounded-full bg-rose-700 px-6 py-3 font-black text-white disabled:opacity-50">{busy ? 'جارٍ الإرسال…' : 'طلب حذف حسابي'}</button>
                </form>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
