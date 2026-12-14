'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { requireSupabaseClient } from '@/lib/supabase';
import { tx, useRadiologyWorkspace } from '../workspace';

type RangeMode = 'day' | 'week' | 'month';

type RadiologyAppointment = {
  id: string;
  patient_name: string;
  patient_code: string;
  doctor_name: string;
  modality: string;
  body_region: string;
  priority: 'normal' | 'urgent';
  status: string;
  scheduled_at: string;
  scheduled_duration_minutes: number | null;
  room_id: string | null;
  room_name: string | null;
  equipment_id: string | null;
  equipment_name: string | null;
  created_at: string;
};

type RadiologyOrder = {
  id: string;
  patient_name: string;
  patient_code: string;
  doctor_name: string;
  modality: string;
  body_region: string;
  priority: 'normal' | 'urgent';
  status: string;
  scheduled_at: string | null;
  scheduled_duration_minutes: number | null;
};

type RadiologyRoom = {
  id: string;
  name: string;
  status: 'active' | 'inactive';
};

type RadiologyEquipment = {
  id: string;
  room_id: string | null;
  name: string;
  modality: string;
  status: 'active' | 'maintenance' | 'inactive';
};

const modalityNames: Record<string, [string, string]> = {
  radiography: ['Radiographie', 'أشعة سينية'],
  ultrasound: ['Échographie', 'إيكوغرافي'],
  ct: ['Scanner', 'سكانير'],
  mri: ['IRM', 'رنين مغناطيسي'],
  mammography: ['Mammographie', 'تصوير الثدي'],
  other: ['Autre', 'أخرى'],
};

const durations = [15, 30, 45, 60, 90];

function algiersDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Algiers',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function addDays(dateKey: string, amount: number) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function rangeFor(mode: RangeMode, baseKey: string) {
  const [year, month, day] = baseKey.split('-').map(Number);
  if (mode === 'day') {
    return { startKey: baseKey, endKey: addDays(baseKey, 1) };
  }
  if (mode === 'week') {
    const base = new Date(Date.UTC(year, month - 1, day));
    const weekday = base.getUTCDay();
    const mondayOffset = weekday === 0 ? -6 : 1 - weekday;
    const startKey = addDays(baseKey, mondayOffset);
    return { startKey, endKey: addDays(startKey, 7) };
  }
  const startKey = `${year}-${String(month).padStart(2, '0')}-01`;
  const next = month === 12
    ? `${year + 1}-01-01`
    : `${year}-${String(month + 1).padStart(2, '0')}-01`;
  return { startKey, endKey: next };
}

function algiersRangeIso(startKey: string, endKey: string) {
  const [sy, sm, sd] = startKey.split('-').map(Number);
  const [ey, em, ed] = endKey.split('-').map(Number);
  const start = new Date(Date.UTC(sy, sm - 1, sd, 0, 0, 0) - 60 * 60 * 1000);
  const end = new Date(Date.UTC(ey, em - 1, ed, 0, 0, 0) - 60 * 60 * 1000);
  return { start: start.toISOString(), end: end.toISOString() };
}

function formatDateKey(key: string, locale: 'fr' | 'ar') {
  const [year, month, day] = key.split('-').map(Number);
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-DZ-u-nu-latn' : 'ar-DZ-u-nu-latn', {
    timeZone: 'Africa/Algiers',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

function formatAppointmentTime(value: string, locale: 'fr' | 'ar') {
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-DZ-u-nu-latn' : 'ar-DZ-u-nu-latn', {
    timeZone: 'Africa/Algiers',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

function formatAlgiersDateTimeLocal(value: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Algiers',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(value));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
}

function parseAlgiersDateTimeLocal(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute] = match;
  const yearNumber = Number(year);
  const monthNumber = Number(month);
  const dayNumber = Number(day);
  const hourNumber = Number(hour);
  const minuteNumber = Number(minute);
  if (
    monthNumber < 1 || monthNumber > 12
    || dayNumber < 1 || dayNumber > 31
    || hourNumber < 0 || hourNumber > 23
    || minuteNumber < 0 || minuteNumber > 59
  ) return null;
  const wallDate = new Date(Date.UTC(yearNumber, monthNumber - 1, dayNumber));
  if (
    wallDate.getUTCFullYear() !== yearNumber
    || wallDate.getUTCMonth() !== monthNumber - 1
    || wallDate.getUTCDate() !== dayNumber
  ) return null;
  return new Date(
    Date.UTC(yearNumber, monthNumber - 1, dayNumber, hourNumber, minuteNumber) - 60 * 60 * 1000,
  );
}

export default function RadiologyAppointmentsPage() {
  const workspace = useRadiologyWorkspace();
  const { locale } = workspace;
  const [mode, setMode] = useState<RangeMode>('day');
  const [baseDate, setBaseDate] = useState(() => algiersDateKey());
  const [appointments, setAppointments] = useState<RadiologyAppointment[]>([]);
  const [orders, setOrders] = useState<RadiologyOrder[]>([]);
  const [rooms, setRooms] = useState<RadiologyRoom[]>([]);
  const [equipment, setEquipment] = useState<RadiologyEquipment[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [agendaUnavailable, setAgendaUnavailable] = useState(false);
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState<RadiologyOrder | RadiologyAppointment | null>(null);
  const [scheduleDate, setScheduleDate] = useState('');
  const [duration, setDuration] = useState(30);
  const [selectedRoomId, setSelectedRoomId] = useState('');
  const [selectedEquipmentId, setSelectedEquipmentId] = useState('');
  const dialogRef = useRef<HTMLElement>(null);
  const dialogTriggerRef = useRef<HTMLElement | null>(null);
  const savingRef = useRef(false);

  const range = useMemo(() => rangeFor(mode, baseDate), [mode, baseDate]);

  async function loadAgenda() {
    setLoading(true);
    setError('');
    try {
      const iso = algiersRangeIso(range.startKey, range.endKey);
      const supabase = requireSupabaseClient();
      const [agendaResult, ordersResult, roomsResult, equipmentResult] = await Promise.all([
        supabase.rpc('get_radiology_center_appointments', {
          p_start_at: iso.start,
          p_end_at: iso.end,
        }),
        supabase.rpc('get_radiology_center_orders'),
        supabase.rpc('get_radiology_rooms'),
        supabase.rpc('get_radiology_equipment'),
      ]);
      if (agendaResult.error) throw new Error(agendaResult.error.message);
      if (ordersResult.error) throw new Error(ordersResult.error.message);
      if (roomsResult.error) throw new Error(roomsResult.error.message);
      if (equipmentResult.error) throw new Error(equipmentResult.error.message);
      setAppointments(Array.isArray(agendaResult.data) ? agendaResult.data as RadiologyAppointment[] : []);
      setOrders(Array.isArray(ordersResult.data) ? ordersResult.data as RadiologyOrder[] : []);
      setRooms(Array.isArray(roomsResult.data) ? roomsResult.data as RadiologyRoom[] : []);
      setEquipment(Array.isArray(equipmentResult.data) ? equipmentResult.data as RadiologyEquipment[] : []);
      setAgendaUnavailable(false);
    } catch (caught) {
      setAppointments([]);
      setOrders([]);
      setRooms([]);
      setEquipment([]);
      setAgendaUnavailable(true);
      setError(caught instanceof Error
        ? caught.message
        : tx(locale, 'Impossible de charger les rendez-vous.', 'تعذر تحميل المواعيد.'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (workspace.profile) void loadAgenda();
  }, [workspace.profile, mode, baseDate]);

  useEffect(() => {
    if (!selected) return;
    const dialog = dialogRef.current;
    const trigger = dialogTriggerRef.current;
    const firstInput = dialog?.querySelector<HTMLElement>('input, button:not([disabled]), [tabindex]:not([tabindex="-1"])');
    firstInput?.focus();

    function handleDialogKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!savingRef.current) setSelected(null);
        return;
      }
      if (event.key !== 'Tab' || !dialog) return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(
        'input:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ));
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', handleDialogKeyDown);
    return () => {
      document.removeEventListener('keydown', handleDialogKeyDown);
      trigger?.focus();
    };
  }, [selected]);

  const grouped = useMemo(() => {
    const result: Record<string, RadiologyAppointment[]> = {};
    for (const appointment of appointments) {
      const key = algiersDateKey(new Date(appointment.scheduled_at));
      result[key] ??= [];
      result[key].push(appointment);
    }
    for (const key of Object.keys(result)) {
      result[key].sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at));
    }
    return Object.entries(result).sort(([a], [b]) => a.localeCompare(b));
  }, [appointments]);

  const acceptedOrders = useMemo(
    () => orders.filter((order) => order.status === 'accepted'),
    [orders],
  );

  function openScheduling(order: RadiologyOrder | RadiologyAppointment) {
    dialogTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSelected(order);
    setScheduleDate(order.scheduled_at
      ? formatAlgiersDateTimeLocal(order.scheduled_at)
      : '');
    setDuration(order.scheduled_duration_minutes ?? 30);
    setSelectedRoomId('room_id' in order && order.room_id ? order.room_id : '');
    setSelectedEquipmentId('equipment_id' in order && order.equipment_id ? order.equipment_id : '');
    setNotice('');
    setError('');
  }

  function closeScheduling() {
    if (!savingRef.current) setSelected(null);
  }

  async function submitSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !scheduleDate) {
      setError(tx(locale, 'Choisissez une date et une heure.', 'اختر تاريخاً ووقتاً.'));
      return;
    }
    const scheduledAt = parseAlgiersDateTimeLocal(scheduleDate);
    if (!scheduledAt || scheduledAt.getTime() <= Date.now()) {
      setError(tx(locale, 'La date du rendez-vous doit être future.', 'يجب أن يكون موعد الفحص في المستقبل.'));
      return;
    }
    if (scheduledAt.getTime() > Date.now() + 365 * 24 * 60 * 60 * 1000) {
      setError(tx(locale, 'La date ne peut pas dépasser 365 jours.', 'لا يمكن أن يتجاوز الموعد 365 يوماً.'));
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const { error: requestError } = await requireSupabaseClient().rpc('schedule_radiology_appointment_with_resources', {
        p_order_id: selected.id,
        p_scheduled_at: scheduledAt.toISOString(),
        p_duration_minutes: duration,
        p_room_id: selectedRoomId || null,
        p_equipment_id: selectedEquipmentId || null,
      });
      if (requestError) throw new Error(requestError.message);
      setSelected(null);
      setNotice(tx(locale, 'Le rendez-vous a été enregistré.', 'تم حفظ الموعد.'));
      await loadAgenda();
    } catch (caught) {
      setError(caught instanceof Error
        ? caught.message
        : tx(locale, 'Impossible d’enregistrer le rendez-vous.', 'تعذر حفظ الموعد.'));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function cancelAppointment(order: RadiologyAppointment) {
    if (!window.confirm(tx(locale, 'Annuler ce rendez-vous ?', 'هل تريد إلغاء هذا الموعد؟'))) return;
    savingRef.current = true;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const { error: requestError } = await requireSupabaseClient().rpc('update_radiology_order', {
        p_order_id: order.id,
        p_status: 'canceled',
        p_scheduled_at: null,
        p_report: null,
      });
      if (requestError) throw new Error(requestError.message);
      setNotice(tx(locale, 'Le rendez-vous a été annulé.', 'تم إلغاء الموعد.'));
      await loadAgenda();
    } catch (caught) {
      setError(caught instanceof Error
        ? caught.message
        : tx(locale, 'Impossible d’annuler le rendez-vous.', 'تعذر إلغاء الموعد.'));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function shiftRange(amount: number) {
    if (mode === 'day') setBaseDate(addDays(baseDate, amount));
    if (mode === 'week') setBaseDate(addDays(baseDate, amount * 7));
    if (mode === 'month') {
      const [year, month] = baseDate.split('-').map(Number);
      const nextMonth = month - 1 + amount;
      const next = new Date(Date.UTC(year, nextMonth, 1));
      setBaseDate(next.toISOString().slice(0, 10));
    }
  }

  return (
    <div dir={locale === 'ar' ? 'rtl' : 'ltr'} lang={locale} className="space-y-6">
      <header className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-sky-800">
            {tx(locale, 'Agenda du centre', 'جدول المركز')}
          </p>
          <h1 className="mt-2 text-3xl font-black tracking-tight text-brand-deep">
            {tx(locale, 'Rendez-vous', 'المواعيد')}
          </h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
            {tx(
              locale,
              'Planning unique du centre — aucun planning par équipement ou salle n’est encore disponible.',
              'جدولة واحدة للمركز — لا توجد بعد جدولة حسب الجهاز أو الغرفة.',
            )}
          </p>
        </div>
        <Link href="/radiology/orders" className="focus-ring inline-flex min-h-11 items-center justify-center rounded-xl border border-sky-200 bg-white px-4 text-sm font-bold text-brand-deep hover:bg-sky-50">
          {tx(locale, 'Gérer les demandes', 'إدارة الطلبات')}
        </Link>
      </header>

      {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-900">{notice}</p>}
      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          <p className="font-bold">{error}</p>
          <button type="button" onClick={() => void loadAgenda()} className="focus-ring mt-2 min-h-9 rounded-lg border border-rose-300 bg-white px-3 text-xs font-bold">
            {tx(locale, 'Réessayer', 'إعادة المحاولة')}
          </button>
        </div>
      )}

      <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_4px_18px_rgba(16,54,84,0.035)] sm:p-5" aria-label={tx(locale, 'Contrôle de période', 'التحكم في الفترة')}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
            {(['day', 'week', 'month'] as RangeMode[]).map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={mode === item}
                onClick={() => setMode(item)}
                className={`focus-ring min-h-10 rounded-lg px-3 text-xs font-extrabold ${
                  mode === item ? 'bg-brand-deep text-white' : 'text-slate-600 hover:bg-white'
                }`}
              >
                {item === 'day'
                  ? tx(locale, 'Jour', 'يوم')
                  : item === 'week'
                    ? tx(locale, 'Semaine', 'أسبوع')
                    : tx(locale, 'Mois', 'شهر')}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => shiftRange(-1)} aria-label={tx(locale, 'Période précédente', 'الفترة السابقة')} className="focus-ring min-h-10 w-10 rounded-lg border border-slate-200 text-brand-deep hover:bg-sky-50">‹</button>
            <input
              type="date"
              value={baseDate}
              onChange={(event) => event.target.value && setBaseDate(event.target.value)}
              className="focus-ring min-h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm font-bold text-slate-700"
            />
            <button type="button" onClick={() => shiftRange(1)} aria-label={tx(locale, 'Période suivante', 'الفترة التالية')} className="focus-ring min-h-10 w-10 rounded-lg border border-slate-200 text-brand-deep hover:bg-sky-50">›</button>
          </div>
        </div>
      </section>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(280px,0.75fr)]">
        <section className="min-w-0" aria-labelledby="agenda-heading" aria-busy={loading}>
          <div className="mb-3 flex items-end justify-between gap-3">
            <div>
              <h2 id="agenda-heading" className="text-lg font-extrabold text-brand-deep">{tx(locale, 'Agenda', 'الجدول')}</h2>
              <p className="mt-1 text-xs text-slate-500">
                {formatDateKey(range.startKey, locale)} — {formatDateKey(addDays(range.endKey, -1), locale)}
              </p>
            </div>
            {loading && <span role="status" className="text-xs font-semibold text-slate-500">{tx(locale, 'Chargement…', 'جارٍ التحميل…')}</span>}
          </div>

          {agendaUnavailable ? (
            <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
              <p className="text-base font-extrabold text-brand-deep">{tx(locale, 'Agenda indisponible', 'الجدول غير متاح')}</p>
            </section>
          ) : loading ? (
            <div className="space-y-3">
              {[0, 1, 2].map((item) => <div key={item} className="h-28 animate-pulse rounded-2xl border border-slate-200 bg-white" />)}
            </div>
          ) : appointments.length === 0 ? (
            <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
              <p className="text-base font-extrabold text-brand-deep">{tx(locale, 'Aucun rendez-vous dans cette période', 'لا توجد مواعيد في هذه الفترة')}</p>
              <p className="mt-2 text-sm leading-6 text-slate-500">{tx(locale, 'Les demandes acceptées peuvent être planifiées depuis le panneau voisin.', 'يمكن جدولة الطلبات المقبولة من اللوحة المجاورة.')}</p>
            </section>
          ) : (
            <div className="space-y-4">
              {grouped.map(([dateKey, items]) => (
                <section key={dateKey} className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white">
                  <h3 className="border-b border-slate-100 bg-slate-50/80 px-5 py-3 text-sm font-extrabold text-brand-deep">
                    {formatDateKey(dateKey, locale)}
                  </h3>
                  <ul className="divide-y divide-slate-100">
                    {items.map((appointment) => {
                      const [modalityFr, modalityAr] = modalityNames[appointment.modality] ?? [appointment.modality, appointment.modality];
                      return (
                        <li key={appointment.id} className="grid gap-3 p-5 sm:grid-cols-[88px_minmax(0,1fr)_auto] sm:items-center">
                          <time dateTime={appointment.scheduled_at} className="text-lg font-black text-brand-deep" dir="ltr">
                            {formatAppointmentTime(appointment.scheduled_at, locale)}
                          </time>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-extrabold text-brand-deep">
                              {tx(locale, modalityFr, modalityAr)} · {appointment.body_region}
                            </p>
                            <p className="mt-1 truncate text-xs text-slate-500">
                              {appointment.patient_name} <span dir="ltr">· {appointment.patient_code}</span>
                            </p>
                            <p className="mt-1 truncate text-xs text-slate-500">
                              {tx(locale, 'Médecin', 'الطبيب')}: {appointment.doctor_name}
                            </p>
                            {(appointment.room_name || appointment.equipment_name) && (
                              <p className="mt-1 truncate text-xs text-sky-800">
                                {[appointment.room_name, appointment.equipment_name].filter(Boolean).join(' · ')}
                              </p>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                            <span className="rounded-full bg-sky-100 px-2.5 py-1 text-[11px] font-extrabold text-sky-900 ring-1 ring-inset ring-sky-200">
                              {tx(locale, 'Planifié', 'مجدول')}
                            </span>
                            {appointment.priority === 'urgent' && (
                              <span className="rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-extrabold text-rose-800">
                                {tx(locale, 'Urgent', 'عاجل')}
                              </span>
                            )}
                            {appointment.scheduled_duration_minutes ? (
                              <span className="rounded-full bg-sky-50 px-2.5 py-1 text-[11px] font-extrabold text-sky-800">
                                {appointment.scheduled_duration_minutes} {tx(locale, 'min', 'دقيقة')}
                              </span>
                            ) : (
                              <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-extrabold text-amber-900">
                                {tx(locale, 'Durée inconnue', 'المدة غير معروفة')}
                              </span>
                            )}
                            <button type="button" onClick={() => openScheduling(appointment)} disabled={saving} className="focus-ring min-h-9 rounded-lg border border-sky-200 bg-white px-3 text-xs font-extrabold text-sky-900 hover:bg-sky-50 disabled:opacity-50">
                              {tx(locale, 'Replanifier', 'إعادة الجدولة')}
                            </button>
                            <button type="button" onClick={() => void cancelAppointment(appointment)} disabled={saving} className="focus-ring min-h-9 rounded-lg border border-rose-200 bg-white px-3 text-xs font-extrabold text-rose-800 hover:bg-rose-50 disabled:opacity-50">
                              {tx(locale, 'Annuler', 'إلغاء')}
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </section>

        <aside className="space-y-4">
          <section className="rounded-2xl border border-slate-200/80 bg-white p-5" aria-labelledby="unscheduled-heading">
            <h2 id="unscheduled-heading" className="text-base font-extrabold text-brand-deep">
              {tx(locale, 'Demandes acceptées à planifier', 'طلبات مقبولة بانتظار الجدولة')}
            </h2>
            {agendaUnavailable ? (
              <p className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-center text-sm text-slate-500">
                {tx(locale, 'Demandes indisponibles.', 'الطلبات غير متاحة.')}
              </p>
            ) : loading ? (
              <p className="mt-4 text-sm text-slate-500">{tx(locale, 'Chargement…', 'جارٍ التحميل…')}</p>
            ) : acceptedOrders.length === 0 ? (
              <p className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-center text-sm text-slate-500">
                {tx(locale, 'Aucune demande acceptée en attente.', 'لا توجد طلبات مقبولة بانتظار الجدولة.')}
              </p>
            ) : (
              <ul className="mt-4 space-y-3">
                {acceptedOrders.map((order) => {
                  const [modalityFr, modalityAr] = modalityNames[order.modality] ?? [order.modality, order.modality];
                  return (
                    <li key={order.id} className="rounded-xl border border-sky-100 bg-sky-50/40 p-4">
                      <p className="text-sm font-extrabold text-brand-deep">{tx(locale, modalityFr, modalityAr)} · {order.body_region}</p>
                      <p className="mt-1 text-xs text-slate-500">{order.patient_name} · {order.doctor_name}</p>
                      {order.priority === 'urgent' && <p className="mt-2 text-[11px] font-extrabold text-rose-700">{tx(locale, 'Urgent', 'عاجل')}</p>}
                      <button type="button" onClick={() => openScheduling(order)} disabled={saving} className="focus-ring mt-3 min-h-10 w-full rounded-lg bg-brand-dark px-3 text-xs font-extrabold text-white hover:bg-brand-deep disabled:opacity-50">
                        {tx(locale, 'Planifier', 'تحديد موعد')}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
            <h2 className="text-sm font-extrabold text-amber-950">{tx(locale, 'Limite du planning', 'حدود الجدولة')}</h2>
            <p className="mt-2 text-xs leading-5 text-amber-950/80">
              {tx(
                locale,
                'Cette agenda couvre tout le centre. Les salles et équipements sont des affectations optionnelles, jamais une capacité fabriquée ni une réservation automatique.',
                'يغطي هذا الجدول المركز كاملًا. الغرف والأجهزة إسنادات اختيارية وليست طاقة مفبركة ولا حجزًا آليًا.',
              )}
            </p>
          </section>
        </aside>
      </div>

      {selected && (
        <div className="fixed inset-0 z-[70] grid place-items-end bg-slate-950/35 p-0 sm:place-items-center sm:p-4" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && closeScheduling()}>
          <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="schedule-heading" className="w-full max-w-lg rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-extrabold uppercase tracking-[0.14em] text-sky-800">{tx(locale, 'Planification', 'تحديد الموعد')}</p>
                <h2 id="schedule-heading" className="mt-1 text-xl font-black text-brand-deep">
                  {selected.status === 'scheduled'
                    ? tx(locale, 'Replanifier l’examen', 'إعادة جدولة الفحص')
                    : tx(locale, 'Planifier l’examen', 'جدولة الفحص')}
                </h2>
              </div>
              <button type="button" onClick={closeScheduling} aria-label={tx(locale, 'Fermer', 'إغلاق')} className="focus-ring grid h-10 w-10 place-items-center rounded-lg text-xl text-slate-500 hover:bg-slate-100">×</button>
            </div>
            <form onSubmit={submitSchedule} className="mt-5 grid gap-4">
              <label className="grid gap-2 text-sm font-bold text-slate-700">
                {tx(locale, 'Date et heure', 'التاريخ والوقت')}
                <span className="text-xs font-semibold text-slate-500">
                  {tx(locale, 'Fuseau horaire : Africa/Algiers (UTC+1)', 'المنطقة الزمنية: Africa/Algiers (UTC+1)')}
                </span>
                <input
                  type="datetime-local"
                  value={scheduleDate}
                  onChange={(event) => setScheduleDate(event.target.value)}
                  required
                  className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-white px-3"
                />
              </label>
              <fieldset className="grid gap-2">
                <legend className="text-sm font-bold text-slate-700">{tx(locale, 'Durée explicite', 'المدة صراحةً')}</legend>
                <div className="flex flex-wrap gap-2">
                  {durations.map((item) => (
                    <button
                      key={item}
                      type="button"
                      aria-pressed={duration === item}
                      onClick={() => setDuration(item)}
                      className={`focus-ring min-h-10 rounded-lg border px-3 text-xs font-extrabold ${
                        duration === item ? 'border-brand-deep bg-brand-deep text-white' : 'border-slate-200 bg-white text-slate-700 hover:bg-sky-50'
                      }`}
                    >
                      {item} {tx(locale, 'min', 'دقيقة')}
                    </button>
                  ))}
                </div>
              </fieldset>
              <fieldset className="grid gap-3 rounded-xl border border-slate-200 p-4">
                <legend className="px-1 text-sm font-bold text-slate-700">
                  {tx(locale, 'Ressources optionnelles', 'موارد اختيارية')}
                </legend>
                <p className="text-xs leading-5 text-slate-500">
                  {tx(
                    locale,
                    'Cette affectation organise uniquement le rendez-vous. Elle ne réserve pas automatiquement une salle ou un équipement.',
                    'يُنظّم هذا الإسناد الموعد فقط ولا يحجز الغرفة أو الجهاز تلقائياً.',
                  )}
                </p>
                <label className="grid gap-2 text-sm font-bold text-slate-700">
                  {tx(locale, 'Salle', 'الغرفة')}
                  <select
                    value={selectedRoomId}
                    onChange={(event) => setSelectedRoomId(event.target.value)}
                    className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-white px-3"
                  >
                    <option value="">— {tx(locale, 'Aucune salle', 'بدون غرفة')} —</option>
                    {rooms.filter((room) => room.status === 'active').map((room) => (
                      <option key={room.id} value={room.id}>{room.name}</option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-2 text-sm font-bold text-slate-700">
                  {tx(locale, 'Équipement compatible', 'جهاز مطابق')}
                  <select
                    value={selectedEquipmentId}
                    onChange={(event) => setSelectedEquipmentId(event.target.value)}
                    className="focus-ring min-h-11 rounded-xl border border-slate-200 bg-white px-3"
                  >
                    <option value="">— {tx(locale, 'Aucun équipement', 'بدون جهاز')} —</option>
                    {equipment
                      .filter((item) =>                       item.status === 'active'
                      && item.modality === selected.modality
                      && (
                        item.room_id === null
                        || rooms.some((room) => room.id === item.room_id && room.status === 'active')
                      ))
                      .map((item) => (
                        <option key={item.id} value={item.id}>{item.name}</option>
                      ))}
                  </select>
                </label>
                {equipment.filter((item) => item.status === 'active' && item.modality === selected.modality).length === 0 && (
                  <p className="text-xs font-semibold text-amber-800">
                    {tx(
                      locale,
                      'Aucun équipement actif enregistré pour cette modalité.',
                      'لا يوجد جهاز نشط مسجل لنمط الفحص هذا.',
                    )}
                  </p>
                )}
              </fieldset>
              {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-900">{error}</p>}
              <button type="submit" disabled={saving} className="focus-ring min-h-11 rounded-xl bg-brand-dark px-5 text-sm font-bold text-white hover:bg-brand-deep disabled:opacity-50">
                {saving
                  ? tx(locale, 'Enregistrement…', 'جارٍ الحفظ…')
                  : selected.status === 'scheduled'
                    ? tx(locale, 'Confirmer la replanification', 'تأكيد إعادة الجدولة')
                    : tx(locale, 'Confirmer le rendez-vous', 'تأكيد الموعد')}
              </button>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
