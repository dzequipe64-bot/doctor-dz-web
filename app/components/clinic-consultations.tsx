'use client';

import { useFacilityLocale } from '@/lib/facility-i18n';
import { useCallback, useEffect, useState } from 'react';
import { formatDate, type ClinicConsultation, type ClinicConsultationList, type PrescriptionLine } from '@/lib/facility';
import { card, input, primary, secondary, useClinicRequest } from './clinic-common';
import { ClinicExamRequests } from './clinic-exam-requests';

const textFields = [
  { key: 'symptoms', label: 'الأعراض' }, { key: 'examination', label: 'الفحص السريري' },
  { key: 'observations', label: 'الملاحظات' }, { key: 'diagnosis', label: 'التشخيص' },
  { key: 'lab_requests', label: 'طلب تحاليل' }, { key: 'radiology_requests', label: 'طلب أشعة' },
  { key: 'report', label: 'التقرير الطبي' },
] as const;
const lineFields: { key: keyof PrescriptionLine; label: string }[] = [
  { key: 'medicine', label: 'الدواء' }, { key: 'dosage', label: 'الجرعة' },
  { key: 'frequency', label: 'التكرار' }, { key: 'duration', label: 'المدة' },
];
const emptyLine: PrescriptionLine = { medicine: '', dosage: '', frequency: '', duration: '' };
type Draft = Record<(typeof textFields)[number]['key'], string> & {
  id: string; patient_id: string; appointment_id: string; prescription: PrescriptionLine[];
};
const emptyDraft: Draft = {
  id: '', patient_id: '', appointment_id: '', prescription: [],
  symptoms: '', examination: '', observations: '', diagnosis: '', lab_requests: '', radiology_requests: '', report: '',
};

export function ClinicConsultations() {
  const { t } = useFacilityLocale();
  const { user, busy, request, status } = useClinicRequest();
  const [list, setList] = useState<ClinicConsultationList | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [opened, setOpened] = useState<ClinicConsultation | null>(null);

  const load = useCallback(async () => {
    const result = await request<ClinicConsultationList>({ action: 'clinic-consultations' });
    if (result) setList(result);
  }, [request]);

  useEffect(() => {
    if (!user) return;
    void load();
    // Opened from an appointment: start a consultation for that patient.
    const query = new URLSearchParams(window.location.search);
    const patient = query.get('patient');
    if (patient) setDraft({ ...emptyDraft, patient_id: patient, appointment_id: query.get('appointment') ?? '' });
  }, [user, load]);

  const show = async (id: string) => {
    const item = await request<ClinicConsultation>({ action: 'clinic-consultation', id });
    if (!item) return;
    setOpened(item);
    setDraft({
      id: item.id, patient_id: item.patient_id, appointment_id: item.appointment_id ?? '', prescription: item.prescription,
      symptoms: item.symptoms, examination: item.examination, observations: item.observations, diagnosis: item.diagnosis,
      lab_requests: item.lab_requests, radiology_requests: item.radiology_requests, report: item.report,
    });
  };

  const close = () => { setDraft(null); setOpened(null); };

  const save = async (finish: boolean) => {
    if (!draft) return;
    if (finish && !window.confirm(t('بعد الإغلاق لا يمكن تعديل الاستشارة. هل تريد المتابعة؟'))) return;
    const { id, patient_id, appointment_id, prescription, ...fields } = draft;
    const saved = await request<string>({
      action: 'clinic-save-consultation', id, patient_id, appointment_id, close: finish,
      data: { ...fields, prescription: prescription.filter((line) => line.medicine.trim()) },
    }, t('تم الحفظ.'));
    if (!saved) return;
    await load();
    await show(saved);
  };

  const editable = Boolean(draft && (opened ? opened.can_edit : list?.can_write && list.has_access));
  const setLine = (index: number, key: keyof PrescriptionLine, value: string) =>
    setDraft(draft && { ...draft, prescription: draft.prescription.map((line, i) => (i === index ? { ...line, [key]: value } : line)) });

  return (
    <main className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <h1 className="text-3xl font-black text-brand-deep">{t('الاستشارات والوصفات')}</h1>
        {list?.can_write && list.has_access && <button type="button" className={primary} onClick={() => { setOpened(null); setDraft(emptyDraft); }}>{t('استشارة جديدة')}</button>}
      </div>
      <div className="print:hidden">{status}</div>

      {draft && (
        <form className={`${card} space-y-4 print:hidden`} onSubmit={(event) => { event.preventDefault(); void save(false); }}>
          <h2 className="text-lg font-black text-brand-deep">
            {opened ? `${opened.patient} · ${formatDate(opened.created_at)}` : t('استشارة جديدة')}
          </h2>
          {opened?.allergies && <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-bold text-rose-800">{t('الحساسية')}: {opened.allergies}</p>}
          {opened?.status === 'closed' && <p className="text-sm font-bold text-slate-500">{t('استشارة مغلقة')}</p>}
          {!opened && (
            <label className="block text-sm font-bold text-slate-700">{t('المريض')}
              <select required className={input} value={draft.patient_id} onChange={(e) => setDraft({ ...draft, patient_id: e.target.value, appointment_id: '' })}>
                <option value="">—</option>
                {list?.patients.map((item) => <option key={item.id} value={item.id}>{item.file_number} · {item.full_name}</option>)}
              </select>
            </label>
          )}
          <fieldset disabled={!editable || busy} className="space-y-3">
            {textFields.map(({ key, label }) => (
              <label key={key} className="block text-sm font-bold text-slate-700">{t(label)}
                <textarea rows={2} className={input} value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />
              </label>
            ))}
            <div className="space-y-2">
              <p className="text-sm font-black text-brand-deep">{t('الوصفة الطبية')}</p>
              {draft.prescription.map((line, index) => (
                <div key={index} className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr_1fr_auto]">
                  {lineFields.map(({ key, label }) => (
                    <input key={key} maxLength={120} placeholder={t(label)} aria-label={t(label)} value={line[key]} onChange={(e) => setLine(index, key, e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                  ))}
                  <button type="button" onClick={() => setDraft({ ...draft, prescription: draft.prescription.filter((_, i) => i !== index) })} className="text-sm font-bold text-rose-700">{t('إزالة')}</button>
                </div>
              ))}
              {editable && <button type="button" disabled={draft.prescription.length >= 30} onClick={() => setDraft({ ...draft, prescription: [...draft.prescription, { ...emptyLine }] })} className="text-sm font-bold text-brand-dark underline">{t('إضافة دواء')}</button>}
            </div>
          </fieldset>
          <div className="flex flex-wrap gap-2">
            {editable && <button disabled={busy} className={primary}>{t('حفظ')}</button>}
            {editable && <button type="button" disabled={busy} className={secondary} onClick={() => void save(true)}>{t('حفظ وإغلاق الاستشارة')}</button>}
            {opened && opened.prescription.length > 0 && <button type="button" className={secondary} onClick={() => window.print()}>{t('طباعة الوصفة المحفوظة')}</button>}
            <button type="button" className={secondary} onClick={close}>{t('إغلاق')}</button>
          </div>
        </form>
      )}

      {draft && opened && (
        <ClinicExamRequests key={opened.id} consultationId={opened.id} suggestions={{ lab: opened.lab_requests, radiology: opened.radiology_requests }} />
      )}

      {opened && opened.prescription.length > 0 && (
        <section className="hidden print:block">
          <h2 className="text-2xl font-black">{opened.clinic}</h2>
          <p className="mt-1">{t('الطبيب')}: {opened.doctor}</p>
          <p>{t('المريض')}: {opened.patient}{opened.birth_date ? ` · ${formatDate(opened.birth_date)}` : ''}</p>
          <p>{t('التاريخ')}: {formatDate(opened.created_at)}</p>
          <h3 className="mt-6 text-lg font-black">{t('الوصفة الطبية')}</h3>
          <ol className="mt-3 list-decimal space-y-2 ps-6">
            {opened.prescription.map((line, index) => (
              <li key={index}><strong>{line.medicine}</strong> {[line.dosage, line.frequency, line.duration].filter(Boolean).join(' · ')}</li>
            ))}
          </ol>
          <p className="mt-16">{t('توقيع وختم الطبيب')}:</p>
        </section>
      )}

      {list && (
        <section className={`${card} print:hidden`}>
          {list.consultations.length === 0 ? (
            <p className="text-sm text-slate-500">{t('لا توجد استشارات بعد.')}</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {list.consultations.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                  <span>
                    <span className="block font-bold text-slate-800">{item.file_number} · {item.patient}</span>
                    <span className="block text-slate-500">{formatDate(item.created_at)} · {item.doctor}{item.diagnosis ? ` · ${item.diagnosis}` : ''}</span>
                  </span>
                  <span className="ms-auto rounded-full bg-slate-100 px-3 py-1 text-xs font-bold">{t(item.status === 'closed' ? 'مغلقة' : 'مفتوحة')}</span>
                  <button type="button" disabled={busy} onClick={() => void show(item.id)} className="font-bold text-brand-dark underline">{t('فتح')}</button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </main>
  );
}
