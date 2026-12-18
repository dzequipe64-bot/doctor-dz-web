'use client';

import { useFacilityLocale } from '@/lib/facility-i18n';
import { useCallback, useEffect, useState } from 'react';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';
import { facilityRequest, type HospitalReport } from '@/lib/facility';
import { Notice, SignInPrompt } from '../phase2-ui';

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

function Tile({ label, value, tone = 'text-[#053b37]' }: { label: string; value: string | number; tone?: string }) {
  return (
    <div className="rounded-[20px] border border-teal-100 bg-white p-4 shadow-sm">
      <p className={`text-3xl font-black ${tone}`}>{value}</p>
      <p className="text-sm text-slate-500">{label}</p>
    </div>
  );
}

function Bar({ value, max, tone }: { value: number; max: number; tone: string }) {
  return (
    <div className="h-3 w-full rounded-full bg-slate-100">
      <div className={`h-3 rounded-full ${tone}`} style={{ width: `${max > 0 ? Math.max(2, (value / max) * 100) : 0}%`, opacity: value > 0 ? 1 : 0 }} />
    </div>
  );
}

/** Read-only statistics for hospital managers: beds, admissions, emergency and surgeries. */
export function HospitalReports() {
  const { t } = useFacilityLocale();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [report, setReport] = useState<HospitalReport | null>(null);

  const load = useCallback(async (current: User, period: number) => {
    try {
      const result = await facilityRequest<{ report: HospitalReport }>(current, { action: 'hospital-report', days: period });
      setReport(result.report);
      setError('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('تعذر تنفيذ العملية.'));
    }
  }, []);

  useEffect(() => {
    const app = getFirebaseApp();
    if (!app) { setLoading(false); return; }
    return onAuthStateChanged(getAuth(app), async (next) => {
      setUser(next);
      if (next) await load(next, days);
      setLoading(false);
    });
  }, [load, days]);

  const dailyMax = Math.max(1, ...(report?.daily.map((item) => Math.max(item.admissions, item.emergency)) ?? [1]));
  const outcomes: [string, number][] = report ? [
    ['خرج بعد العلاج', report.emergency.outcomes.discharged], ['تم استشفاؤه', report.emergency.outcomes.admitted],
    ['أُحيل إلى مؤسسة أخرى', report.emergency.outcomes.referred], ['غادر دون إكمال العلاج', report.emergency.outcomes.left],
  ] : [];

  return (
    <main className="space-y-4">
      <h1 className="text-3xl font-black text-[#053b37]">{t('التقارير والإحصائيات')}</h1>
      {loading && <p className="py-10 text-center text-slate-500">{t('جارٍ التحميل…')}</p>}
      {!loading && !user && <SignInPrompt message={t('سجّل الدخول بحساب المستشفى لمتابعة الملف.')} />}
      {error && <Notice>{error}</Notice>}

      {report && (
        <>
          <div className="flex flex-wrap gap-2">
            {([7, 30, 90] as const).map((value) => (
              <button key={value} type="button" onClick={() => { setDays(value); setReport(null); }}
                className={`focus-ring min-h-10 rounded-full px-5 text-sm font-bold ${days === value ? 'bg-[#0f766e] text-white' : 'border border-teal-200 text-[#0f766e]'}`}>
                {value} {t('يوماً')}
              </button>
            ))}
          </div>

          <section className="space-y-3">
            <h2 className="text-lg font-black text-[#053b37]">{t('الأسرّة')}</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Tile label={t('إجمالي الأسرّة')} value={report.beds.total} />
              <Tile label={t('نسبة الإشغال')} value={`${pct(report.beds.occupied, report.beds.total)}%`} tone="text-rose-700" />
              <Tile label={t('شاغرة')} value={report.beds.available} tone="text-emerald-700" />
              <Tile label={t('مشغولة')} value={report.beds.occupied} tone="text-rose-700" />
            </div>
            <div className="space-y-3 rounded-[24px] border border-teal-100 bg-white p-5 shadow-sm">
              {report.wards.length === 0 && <p className="text-sm text-slate-500">{t('لا توجد أجنحة بأسرّة بعد.')}</p>}
              {report.wards.map((ward) => (
                <div key={ward.name}>
                  <div className="flex justify-between text-sm"><span className="font-bold">{ward.name}</span><span>{ward.occupied} / {ward.beds} ({pct(ward.occupied, ward.beds)}%)</span></div>
                  <Bar value={ward.occupied} max={ward.beds} tone="bg-rose-500" />
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-black text-[#053b37]">{t('الاستشفاء')}</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Tile label={t('مقيمون حالياً')} value={report.admissions.current} />
              <Tile label={t('دخول خلال الفترة')} value={report.admissions.admitted} tone="text-[#0f766e]" />
              <Tile label={t('خروج خلال الفترة')} value={report.admissions.discharged} />
              <Tile label={t('متوسط مدة الإقامة (يوم)')} value={report.admissions.avg_stay_days} />
            </div>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-black text-[#053b37]">{t('الاستعجالات')}</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Tile label={t('حالات خلال الفترة')} value={report.emergency.cases} tone="text-[#0f766e]" />
              <Tile label={t('حالات حرجة وطارئة جداً')} value={report.emergency.critical} tone="text-red-700" />
              <Tile label={t('متوسط الانتظار قبل العلاج (دقيقة)')} value={report.emergency.avg_wait_minutes} />
              <Tile label={t('في الانتظار الآن')} value={report.emergency.waiting} tone="text-amber-700" />
            </div>
            <div className="space-y-3 rounded-[24px] border border-teal-100 bg-white p-5 shadow-sm">
              {outcomes.map(([label, value]) => (
                <div key={label}>
                  <div className="flex justify-between text-sm"><span className="font-bold">{t(label)}</span><span>{value}</span></div>
                  <Bar value={value} max={report.emergency.cases} tone="bg-[#0f766e]" />
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-black text-[#053b37]">{t('قاعات العمليات')}</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Tile label={t('عمليات منتهية')} value={report.surgeries.completed} tone="text-emerald-700" />
              <Tile label={t('عمليات ملغاة')} value={report.surgeries.canceled} tone="text-slate-600" />
              <Tile label={t('عمليات قادمة')} value={report.surgeries.upcoming} tone="text-sky-700" />
              <Tile label={t('ساعات الجراحة المنجزة')} value={report.surgeries.hours} />
            </div>
          </section>

          <section className="space-y-3 rounded-[24px] border border-teal-100 bg-white p-5 shadow-sm">
            <h2 className="text-lg font-black text-[#053b37]">{t('آخر 14 يوماً')}</h2>
            <p className="text-xs text-slate-500">{t('الأخضر: دخول للاستشفاء · البرتقالي: حالات الاستعجالات')}</p>
            <div className="flex h-40 items-end gap-1" dir="ltr">
              {report.daily.map((item) => (
                <div key={item.day} className="flex flex-1 flex-col items-center gap-1" title={`${item.day}: ${item.admissions} / ${item.emergency}`}>
                  <div className="flex h-32 w-full items-end gap-0.5">
                    <div className="w-1/2 rounded-t bg-[#0f766e]" style={{ height: `${(item.admissions / dailyMax) * 100}%` }} />
                    <div className="w-1/2 rounded-t bg-orange-400" style={{ height: `${(item.emergency / dailyMax) * 100}%` }} />
                  </div>
                  <span className="text-[10px] text-slate-500">{item.day.slice(8)}</span>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </main>
  );
}
