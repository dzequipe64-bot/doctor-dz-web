-- Phase 7: clinic consultations and prescriptions.
-- Written only by the treating doctor; read by doctors (own patients) and the technical director.
-- A closed consultation cannot be changed.

create table public.clinic_consultations (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  patient_id uuid not null references public.clinic_patients(id) on delete cascade,
  appointment_id uuid unique references public.clinic_appointments(id) on delete set null,
  member_id uuid not null references public.facility_members(id) on delete cascade,
  doctor_user_id text not null references public.profiles(user_id) on delete cascade,
  symptoms text not null default '' check (length(symptoms) <= 3000),
  examination text not null default '' check (length(examination) <= 3000),
  observations text not null default '' check (length(observations) <= 3000),
  diagnosis text not null default '' check (length(diagnosis) <= 2000),
  report text not null default '' check (length(report) <= 5000),
  lab_requests text not null default '' check (length(lab_requests) <= 1500),
  radiology_requests text not null default '' check (length(radiology_requests) <= 1500),
  prescription jsonb not null default '[]'::jsonb
    check (jsonb_typeof(prescription) = 'array' and jsonb_array_length(prescription) <= 30
      and length(prescription::text) <= 12000),
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz
);
create index clinic_consultations_facility_idx on public.clinic_consultations (facility_id, created_at desc);
create index clinic_consultations_patient_idx on public.clinic_consultations (patient_id, created_at desc);

alter table public.clinic_consultations enable row level security;
revoke all on public.clinic_consultations from public, anon, authenticated;
grant all on public.clinic_consultations to service_role;

create or replace function public.clinic_list_consultations(p_actor_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.clinic_care_context(p_actor_id);
  clinic_id uuid := (context->>'facility_id')::uuid;
  director boolean := context->>'role' = 'technical_director';
  own_member uuid := (context->>'own_member')::uuid;
begin
  if not director and own_member is null then
    raise exception using errcode = '42501', message = 'Medical records are not permitted';
  end if;
  return jsonb_build_object(
    'has_access', context->'has_access',
    'can_write', own_member is not null,
    'patients', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'file_number', p.file_number, 'full_name', p.full_name)
        order by p.full_name)
      from public.clinic_patients p
      where p.facility_id = clinic_id and exists (
        select 1 from public.clinic_appointments a where a.patient_id = p.id and a.member_id = own_member)
    ), '[]'::jsonb),
    'consultations', coalesce((
      select jsonb_agg(row_data order by created desc)
      from (
        select c.created_at as created, jsonb_build_object('id', c.id, 'patient', p.full_name,
          'file_number', p.file_number, 'doctor', d.full_name, 'diagnosis', c.diagnosis, 'status', c.status,
          'created_at', c.created_at) as row_data
        from public.clinic_consultations c
        join public.clinic_patients p on p.id = c.patient_id
        join public.profiles d on d.user_id = c.doctor_user_id
        where c.facility_id = clinic_id
          and (director or public.clinic_can_see_patient(context || '{"all_patients": false}'::jsonb, c.patient_id))
        order by c.created_at desc
        limit 100
      ) rows
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.clinic_get_consultation(p_actor_id text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.clinic_care_context(p_actor_id);
  clinic_id uuid := (context->>'facility_id')::uuid;
  item public.clinic_consultations%rowtype;
begin
  select * into item from public.clinic_consultations where id = p_id and facility_id = clinic_id;
  if not found or not (
    context->>'role' = 'technical_director'
    or public.clinic_can_see_patient(context || '{"all_patients": false}'::jsonb, item.patient_id)
  ) then
    raise exception using errcode = 'P0002', message = 'Consultation not found';
  end if;
  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values (clinic_id, p_actor_id, 'consultation.viewed', item.id::text);
  return to_jsonb(item) - 'facility_id' - 'doctor_user_id' - 'member_id' || jsonb_build_object(
    'can_edit', item.status = 'open' and item.doctor_user_id = p_actor_id and (context->>'has_access')::boolean,
    'patient', (select full_name from public.clinic_patients where id = item.patient_id),
    'birth_date', (select birth_date from public.clinic_patients where id = item.patient_id),
    'allergies', (select allergies from public.clinic_patients where id = item.patient_id),
    'doctor', (select full_name from public.profiles where user_id = item.doctor_user_id),
    'clinic', (select official_name from public.healthcare_facilities where id = clinic_id)
  );
end;
$$;

create or replace function public.clinic_save_consultation(
  p_actor_id text, p_id uuid, p_patient_id uuid, p_appointment_id uuid, p_data jsonb, p_close boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.clinic_care_context(p_actor_id);
  clinic_id uuid := (context->>'facility_id')::uuid;
  own_member uuid := (context->>'own_member')::uuid;
  saved_id uuid := p_id;
  lines jsonb := coalesce(p_data->'prescription', '[]'::jsonb);
begin
  if own_member is null then
    raise exception using errcode = '42501', message = 'Only a doctor of the clinic writes consultations';
  end if;
  if not (context->>'has_access')::boolean then
    raise exception using errcode = 'P0001', message = 'Trial or subscription is not active';
  end if;

  if p_id is null then
    -- A doctor only treats patients booked with them.
    if not exists (select 1 from public.clinic_appointments a
      where a.patient_id = p_patient_id and a.facility_id = clinic_id and a.member_id = own_member) then
      raise exception using errcode = 'P0002', message = 'Patient not found';
    end if;
    if p_appointment_id is not null and not exists (select 1 from public.clinic_appointments a
      where a.id = p_appointment_id and a.patient_id = p_patient_id and a.member_id = own_member) then
      raise exception using errcode = 'P0002', message = 'Appointment not found';
    end if;
    insert into public.clinic_consultations (facility_id, patient_id, appointment_id, member_id, doctor_user_id)
    values (clinic_id, p_patient_id, p_appointment_id, own_member, p_actor_id)
    returning id into saved_id;
  end if;

  update public.clinic_consultations set
    symptoms = trim(coalesce(p_data->>'symptoms', '')),
    examination = trim(coalesce(p_data->>'examination', '')),
    observations = trim(coalesce(p_data->>'observations', '')),
    diagnosis = trim(coalesce(p_data->>'diagnosis', '')),
    report = trim(coalesce(p_data->>'report', '')),
    lab_requests = trim(coalesce(p_data->>'lab_requests', '')),
    radiology_requests = trim(coalesce(p_data->>'radiology_requests', '')),
    prescription = lines,
    status = case when p_close then 'closed' else 'open' end,
    closed_at = case when p_close then now() end,
    updated_at = now()
  where id = saved_id and facility_id = clinic_id and doctor_user_id = p_actor_id and status = 'open';
  if not found then raise exception using errcode = 'P0002', message = 'Consultation not found or closed'; end if;

  if p_close then
    update public.clinic_appointments set status = 'completed', updated_at = now()
    where id = (select appointment_id from public.clinic_consultations where id = saved_id)
      and status not in ('canceled', 'no_show');
  end if;
  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values (clinic_id, p_actor_id, case when p_close then 'consultation.closed' else 'consultation.saved' end, saved_id::text);
  return saved_id;
end;
$$;

revoke all on function public.clinic_list_consultations(text), public.clinic_get_consultation(text, uuid),
  public.clinic_save_consultation(text, uuid, uuid, uuid, jsonb, boolean)
  from public, anon, authenticated;
grant execute on function public.clinic_list_consultations(text), public.clinic_get_consultation(text, uuid),
  public.clinic_save_consultation(text, uuid, uuid, uuid, jsonb, boolean)
  to service_role;
