create index patient_medications_doctor_created_idx
  on public.patient_medications (prescribed_by, created_at desc)
  where source = 'doctor' and prescribed_by is not null;

create index doctor_consultations_doctor_created_idx
  on public.doctor_consultations (doctor_id, created_at desc);

create index doctor_lab_requests_doctor_created_idx
  on public.doctor_lab_requests (doctor_id, created_at desc);

create or replace function public.get_doctor_workspace_statistics(
  p_start date,
  p_end date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  period_start timestamptz;
  period_end timestamptz;
  appointment_count bigint;
  pending_count bigint;
  confirmed_count bigint;
  completed_count bigint;
  canceled_count bigint;
  rejected_count bigint;
  no_show_count bigint;
  new_patient_count bigint;
  consultation_count bigint;
  medication_count bigint;
  lab_request_count bigint;
  daily_statistics jsonb;
begin
  if auth.role() is distinct from 'authenticated'
     or requesting_doctor is null
     or length(trim(requesting_doctor)) = 0
     or auth.jwt() ->> 'app_role' is distinct from 'doctor'
     or not exists (
       select 1
       from public.profiles p
       where p.user_id = requesting_doctor
         and p.category = 'doctor'
         and p.status = 'ready'
     ) then
    raise exception using errcode = '42501', message = 'إحصاءات مساحة الطبيب متاحة للطبيب الموثّق فقط';
  end if;

  if p_start is null or p_end is null or p_end < p_start or p_end - p_start > 30 then
    raise exception using errcode = '22023', message = 'يجب أن تكون فترة الإحصاءات بين يوم واحد و31 يوماً';
  end if;

  period_start := p_start::timestamp at time zone 'Africa/Algiers';
  period_end := (p_end + 1)::timestamp at time zone 'Africa/Algiers';

  select
    count(*),
    count(*) filter (where a.status = 'pending'),
    count(*) filter (where a.status = 'confirmed'),
    count(*) filter (where a.status = 'completed'),
    count(*) filter (where a.status = 'canceled'),
    count(*) filter (where a.status = 'rejected'),
    count(*) filter (where a.status = 'no_show')
  into appointment_count, pending_count, confirmed_count, completed_count,
       canceled_count, rejected_count, no_show_count
  from public.doctor_appointments a
  where a.doctor_id = requesting_doctor
    and a.starts_at >= period_start
    and a.starts_at < period_end;

  select count(*)
  into new_patient_count
  from (
    select a.patient_id, min(a.starts_at) as first_appointment
    from public.doctor_appointments a
    where a.doctor_id = requesting_doctor
      and a.patient_id is not null
    group by a.patient_id
  ) first_visits
  where first_visits.first_appointment >= period_start
    and first_visits.first_appointment < period_end;

  select count(*) into consultation_count
  from public.doctor_consultations c
  where c.doctor_id = requesting_doctor
    and c.created_at >= period_start
    and c.created_at < period_end;

  select count(*) into medication_count
  from public.patient_medications m
  where m.source = 'doctor'
    and m.prescribed_by = requesting_doctor
    and m.created_at >= period_start
    and m.created_at < period_end;

  select count(*) into lab_request_count
  from public.doctor_lab_requests r
  where r.doctor_id = requesting_doctor
    and r.created_at >= period_start
    and r.created_at < period_end;

  with days as (
    select (p_start + offsets.day_offset)::date as report_date
    from generate_series(0, p_end - p_start) as offsets(day_offset)
  ),
  appointment_daily as (
    select
      (a.starts_at at time zone 'Africa/Algiers')::date as report_date,
      count(*) as item_count
    from public.doctor_appointments a
    where a.doctor_id = requesting_doctor
      and a.starts_at >= period_start and a.starts_at < period_end
    group by 1
  ),
  consultation_daily as (
    select
      (c.created_at at time zone 'Africa/Algiers')::date as report_date,
      count(*) as item_count
    from public.doctor_consultations c
    where c.doctor_id = requesting_doctor
      and c.created_at >= period_start and c.created_at < period_end
    group by 1
  ),
  lab_daily as (
    select
      (r.created_at at time zone 'Africa/Algiers')::date as report_date,
      count(*) as item_count
    from public.doctor_lab_requests r
    where r.doctor_id = requesting_doctor
      and r.created_at >= period_start and r.created_at < period_end
    group by 1
  )
  select coalesce(
    jsonb_agg(jsonb_build_object(
      'date', days.report_date,
      'appointments', coalesce(appointment_daily.item_count, 0),
      'consultations', coalesce(consultation_daily.item_count, 0),
      'lab_requests', coalesce(lab_daily.item_count, 0)
    ) order by days.report_date),
    '[]'::jsonb
  )
  into daily_statistics
  from days
  left join appointment_daily using (report_date)
  left join consultation_daily using (report_date)
  left join lab_daily using (report_date);

  return jsonb_build_object(
    'start_date', p_start,
    'end_date', p_end,
    'appointments', appointment_count,
    'pending', pending_count,
    'confirmed', confirmed_count,
    'completed', completed_count,
    'canceled', canceled_count,
    'rejected', rejected_count,
    'no_show', no_show_count,
    'new_patients', new_patient_count,
    'consultations', consultation_count,
    'medications', medication_count,
    'lab_requests', lab_request_count,
    'cancellation_rate', case
      when appointment_count = 0 then 0
      else round((canceled_count + rejected_count)::numeric * 100 / appointment_count, 1)
    end,
    'daily', daily_statistics
  );
end;
$$;

revoke all on function public.get_doctor_workspace_statistics(date, date)
  from public, anon, authenticated;
grant execute on function public.get_doctor_workspace_statistics(date, date)
  to authenticated;
