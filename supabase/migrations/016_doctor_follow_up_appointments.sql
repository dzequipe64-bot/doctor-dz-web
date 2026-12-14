create or replace function public.get_doctor_follow_up_slots(p_date date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  day_start timestamptz;
  day_end timestamptz;
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'عرض فترات المتابعة متاح للطبيب الموثّق فقط';
  end if;
  if p_date is null or p_date < (now() at time zone 'Africa/Algiers')::date
    or p_date > (now() at time zone 'Africa/Algiers')::date + 365 then
    raise exception using errcode = '22023', message = 'تاريخ المتابعة غير صالح';
  end if;

  day_start := (p_date::text || ' 00:00:00 Africa/Algiers')::timestamptz;
  day_end := day_start + interval '1 day';
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', s.id,
      'starts_at', s.starts_at,
      'duration_minutes', s.duration_minutes
    ) order by s.starts_at)
    from public.doctor_availability_slots s
    where s.doctor_id = requesting_doctor
      and s.status = 'available'
      and s.starts_at >= greatest(day_start, now())
      and s.starts_at < day_end
      and not exists (
        select 1 from public.doctor_leave_days l
        where l.doctor_id = requesting_doctor and l.leave_date = p_date
      )
      and not exists (
        select 1 from public.doctor_appointments a
        where a.doctor_id = requesting_doctor
          and a.status not in ('rejected', 'canceled')
          and a.starts_at < s.ends_at
          and a.starts_at + make_interval(mins => a.duration_minutes) > s.starts_at
      )
  ), '[]'::jsonb);
end;
$$;

create or replace function public.create_doctor_follow_up_appointment(
  p_consent_id uuid,
  p_slot_id uuid,
  p_follow_up_date date,
  p_mode text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  consent_row public.doctor_patient_consents%rowtype;
  slot_row public.doctor_availability_slots%rowtype;
  new_appointment_id uuid;
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'حجز المتابعة يتطلب حساب طبيب موثّق';
  end if;

  select c.* into consent_row
  from public.doctor_patient_consents c
  where c.id = p_consent_id and c.doctor_id = requesting_doctor
    and c.revoked_at is null and c.expires_at > now();
  if consent_row.id is null then
    raise exception using errcode = '42501', message = 'إذن المريض لحجز المتابعة غير صالح';
  end if;
  if p_mode is null or p_mode not in ('in_person', 'remote')
    or p_follow_up_date is null
    or p_follow_up_date < (now() at time zone 'Africa/Algiers')::date
    or p_follow_up_date > (now() at time zone 'Africa/Algiers')::date + 365 then
    raise exception using errcode = '22023', message = 'بيانات موعد المتابعة غير صالحة';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(requesting_doctor));
  select s.* into slot_row
  from public.doctor_availability_slots s
  where s.id = p_slot_id and s.doctor_id = requesting_doctor and s.status = 'available'
  for update;
  if slot_row.id is null
    or (slot_row.starts_at at time zone 'Africa/Algiers')::date <> p_follow_up_date
    or slot_row.starts_at <= now()
    or exists (
      select 1 from public.doctor_leave_days l
      where l.doctor_id = requesting_doctor and l.leave_date = p_follow_up_date
    ) then
    raise exception using errcode = 'P0001', message = 'الفترة المحددة لم تعد متاحة';
  end if;
  if exists (
    select 1 from public.doctor_appointments a
    where a.doctor_id = requesting_doctor
      and a.status not in ('rejected', 'canceled')
      and a.starts_at < slot_row.ends_at
      and a.starts_at + make_interval(mins => a.duration_minutes) > slot_row.starts_at
  ) then
    raise exception using errcode = 'P0001', message = 'يوجد موعد آخر يتعارض مع هذه الفترة';
  end if;

  insert into public.doctor_appointments (
    doctor_id, patient_id, consent_id, starts_at, duration_minutes, mode,
    priority, status, reason, reminder_requested
  ) values (
    requesting_doctor, consent_row.patient_id, consent_row.id, slot_row.starts_at,
    slot_row.duration_minutes, p_mode, 'normal', 'confirmed',
    'متابعة بعد الاستشارة', false
  ) returning id into new_appointment_id;
  return new_appointment_id;
end;
$$;

create or replace function public.save_doctor_consultation_with_follow_up(
  p_consent_id uuid,
  p_slot_id uuid,
  p_mode text,
  p_appointment_id uuid,
  p_reason text,
  p_symptoms text,
  p_measurements jsonb,
  p_clinical_exam text,
  p_diagnosis text,
  p_notes text,
  p_treatment_plan text,
  p_soap_subjective text,
  p_soap_objective text,
  p_soap_assessment text,
  p_soap_plan text,
  p_follow_up_date date,
  p_private_note text,
  p_surgeries text[],
  p_height_cm numeric,
  p_weight_kg numeric,
  p_blood_pressure_systolic integer,
  p_blood_pressure_diastolic integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  saved_consultation_id uuid;
  saved_appointment_id uuid;
begin
  saved_consultation_id := public.save_doctor_consultation(
    p_consent_id, p_appointment_id, p_reason, p_symptoms, p_measurements,
    p_clinical_exam, p_diagnosis, p_notes, p_treatment_plan,
    p_soap_subjective, p_soap_objective, p_soap_assessment, p_soap_plan,
    p_follow_up_date, p_private_note, p_surgeries, p_height_cm, p_weight_kg,
    p_blood_pressure_systolic, p_blood_pressure_diastolic
  );
  saved_appointment_id := public.create_doctor_follow_up_appointment(
    p_consent_id, p_slot_id, p_follow_up_date, p_mode
  );
  return jsonb_build_object(
    'consultation_id', saved_consultation_id,
    'appointment_id', saved_appointment_id
  );
end;
$$;

revoke all on function public.get_doctor_follow_up_slots(date),
  public.create_doctor_follow_up_appointment(uuid, uuid, date, text),
  public.save_doctor_consultation_with_follow_up(uuid, uuid, text, uuid, text, text, jsonb, text, text, text, text, text, text, text, text, date, text, text[], numeric, numeric, integer, integer)
  from public, anon, authenticated;
grant execute on function public.get_doctor_follow_up_slots(date),
  public.create_doctor_follow_up_appointment(uuid, uuid, date, text),
  public.save_doctor_consultation_with_follow_up(uuid, uuid, text, uuid, text, text, jsonb, text, text, text, text, text, text, text, text, date, text, text[], numeric, numeric, integer, integer)
  to authenticated;
