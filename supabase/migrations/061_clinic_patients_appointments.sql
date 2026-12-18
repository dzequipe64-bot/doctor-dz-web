-- Phase 6b: clinic patient files and appointments. Service-role only, like every facility table.
-- Medical notes are visible to doctors (own patients), the technical director and nurses; never to administration.

create extension if not exists btree_gist with schema extensions;

create table public.clinic_patients (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  file_number integer not null,
  full_name text not null check (length(full_name) between 3 and 120),
  birth_date date check (birth_date is null or birth_date between date '1900-01-01' and date '2100-01-01'),
  sex text not null default '' check (sex in ('', 'male', 'female')),
  phone text not null default '' check (length(phone) <= 32),
  email text not null default '' check (length(email) <= 160),
  address text not null default '' check (length(address) <= 300),
  allergies text not null default '' check (length(allergies) <= 1000),
  chronic_conditions text not null default '' check (length(chronic_conditions) <= 1000),
  medical_history text not null default '' check (length(medical_history) <= 3000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (facility_id, file_number)
);
create index clinic_patients_name_idx on public.clinic_patients (facility_id, lower(full_name));

create table public.clinic_appointments (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  patient_id uuid not null references public.clinic_patients(id) on delete cascade,
  member_id uuid not null references public.facility_members(id) on delete cascade,
  doctor_user_id text not null references public.profiles(user_id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'confirmed', 'arrived', 'completed', 'canceled', 'no_show')),
  reason text not null default '' check (length(reason) <= 300),
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at),
  -- The database itself refuses two live appointments for one doctor at the same time, across clinics too.
  constraint clinic_appointments_no_overlap exclude using gist (
    doctor_user_id extensions.gist_text_ops with =,
    tstzrange(starts_at, ends_at) with &&
  ) where (status not in ('canceled', 'no_show'))
);
create index clinic_appointments_facility_idx on public.clinic_appointments (facility_id, starts_at);
create index clinic_appointments_patient_idx on public.clinic_appointments (patient_id, starts_at desc);

alter table public.clinic_patients enable row level security;
alter table public.clinic_appointments enable row level security;
revoke all on public.clinic_patients, public.clinic_appointments from public, anon, authenticated;
grant all on public.clinic_patients, public.clinic_appointments to service_role;

-- Who is acting, and what they may do with patients and appointments.
create or replace function public.clinic_care_context(p_actor_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  base jsonb := public.clinic_context(p_actor_id, false);
  actor jsonb := public.facility_resolve_actor(p_actor_id);
  actor_role text := actor->>'role';
  own_member uuid;
  front_desk boolean;
begin
  front_desk := (actor->>'is_owner')::boolean
    or actor_role in ('general_director', 'administrator', 'technical_director', 'medical_secretary');
  select m.id into own_member from public.facility_members m
  where m.facility_id = (base->>'facility_id')::uuid and m.user_id = p_actor_id
    and m.role = 'doctor' and m.status = 'active';
  return jsonb_build_object(
    'facility_id', base->>'facility_id', 'has_access', base->'has_access', 'role', actor_role,
    'own_member', own_member,
    'front_desk', front_desk,
    'all_patients', front_desk or actor_role in ('nurse', 'accountant'),
    'admin_details', front_desk or actor_role = 'nurse' or own_member is not null,
    'appointments_view', front_desk or actor_role = 'nurse' or own_member is not null,
    'medical_view', actor_role in ('technical_director', 'nurse') or own_member is not null,
    'medical_edit', own_member is not null
  );
end;
$$;

-- A doctor who is not front desk only reaches patients they have an appointment with.
create or replace function public.clinic_can_see_patient(p_context jsonb, p_patient_id uuid)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select (p_context->>'all_patients')::boolean or exists (
    select 1 from public.clinic_appointments a
    where a.patient_id = p_patient_id and a.member_id = (p_context->>'own_member')::uuid
  );
$$;

create or replace function public.clinic_list_patients(p_actor_id text, p_search text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.clinic_care_context(p_actor_id);
  clinic_id uuid := (context->>'facility_id')::uuid;
  term text := lower(trim(coalesce(p_search, '')));
  details boolean := (context->>'admin_details')::boolean;
begin
  if not (context->>'all_patients')::boolean and context->>'own_member' is null then
    raise exception using errcode = '42501', message = 'Patient access is not permitted';
  end if;
  return context || jsonb_build_object(
    'total', (select count(*) from public.clinic_patients p
      where p.facility_id = clinic_id and public.clinic_can_see_patient(context, p.id)),
    'patients', coalesce((
      select jsonb_agg(row_data order by number desc)
      from (
        select p.file_number as number, jsonb_build_object(
          'id', p.id, 'file_number', p.file_number, 'full_name', p.full_name,
          'phone', case when details then p.phone end,
          'birth_date', case when details then p.birth_date end,
          'sex', case when details then p.sex end) as row_data
        from public.clinic_patients p
        where p.facility_id = clinic_id and public.clinic_can_see_patient(context, p.id)
          and (term = '' or position(term in lower(p.full_name)) > 0 or position(term in p.phone) > 0
            or p.file_number::text = term)
        order by p.file_number desc
        limit 100
      ) rows
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.clinic_get_patient(p_actor_id text, p_patient_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.clinic_care_context(p_actor_id);
  clinic_id uuid := (context->>'facility_id')::uuid;
  patient public.clinic_patients%rowtype;
begin
  select * into patient from public.clinic_patients where id = p_patient_id and facility_id = clinic_id;
  if not found or not (context->>'admin_details')::boolean
    or not public.clinic_can_see_patient(context, p_patient_id) then
    raise exception using errcode = 'P0002', message = 'Patient not found';
  end if;
  if (context->>'medical_view')::boolean then
    insert into public.facility_audit_logs (facility_id, actor_id, action, note)
    values (clinic_id, p_actor_id, 'patient.medical_viewed', patient.id::text);
  end if;
  return jsonb_build_object(
    'id', patient.id, 'file_number', patient.file_number, 'full_name', patient.full_name,
    'birth_date', patient.birth_date, 'sex', patient.sex, 'phone', patient.phone, 'email', patient.email,
    'address', patient.address,
    'medical', case when (context->>'medical_view')::boolean then jsonb_build_object(
      'allergies', patient.allergies, 'chronic_conditions', patient.chronic_conditions,
      'medical_history', patient.medical_history) end,
    'visits', case when (context->>'appointments_view')::boolean then coalesce((
      select jsonb_agg(jsonb_build_object('starts_at', a.starts_at, 'status', a.status, 'doctor', d.full_name)
        order by a.starts_at desc)
      from public.clinic_appointments a join public.profiles d on d.user_id = a.doctor_user_id
      where a.patient_id = patient.id
    ), '[]'::jsonb) else '[]'::jsonb end
  );
end;
$$;

create or replace function public.clinic_save_patient(p_actor_id text, p_patient_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.clinic_care_context(p_actor_id);
  clinic_id uuid := (context->>'facility_id')::uuid;
  front_desk boolean := (context->>'front_desk')::boolean;
  medical boolean := (context->>'medical_edit')::boolean;
  saved_id uuid := p_patient_id;
begin
  if not (context->>'has_access')::boolean then
    raise exception using errcode = 'P0001', message = 'Trial or subscription is not active';
  end if;
  if p_patient_id is null then
    if not front_desk then
      raise exception using errcode = '42501', message = 'Only the front desk creates patient files';
    end if;
    -- Serialize numbering per clinic.
    perform 1 from public.healthcare_facilities where id = clinic_id for update;
    insert into public.clinic_patients (facility_id, file_number, full_name, birth_date, sex, phone, email, address)
    values (clinic_id,
      (select coalesce(max(file_number), 0) + 1 from public.clinic_patients where facility_id = clinic_id),
      trim(coalesce(p_data->>'full_name', '')), nullif(p_data->>'birth_date', '')::date,
      coalesce(p_data->>'sex', ''), trim(coalesce(p_data->>'phone', '')),
      trim(coalesce(p_data->>'email', '')), trim(coalesce(p_data->>'address', '')))
    returning id into saved_id;
  else
    perform 1 from public.clinic_patients where id = p_patient_id and facility_id = clinic_id for update;
    if not found or not public.clinic_can_see_patient(context, p_patient_id) then
      raise exception using errcode = 'P0002', message = 'Patient not found';
    end if;
    if not front_desk and not medical then
      raise exception using errcode = '42501', message = 'Editing is not permitted';
    end if;
    if front_desk then
      update public.clinic_patients set
        full_name = trim(coalesce(p_data->>'full_name', '')), birth_date = nullif(p_data->>'birth_date', '')::date,
        sex = coalesce(p_data->>'sex', ''), phone = trim(coalesce(p_data->>'phone', '')),
        email = trim(coalesce(p_data->>'email', '')), address = trim(coalesce(p_data->>'address', '')), updated_at = now()
      where id = p_patient_id;
    end if;
    if medical and p_data ? 'allergies' then
      update public.clinic_patients set
        allergies = trim(coalesce(p_data->>'allergies', '')),
        chronic_conditions = trim(coalesce(p_data->>'chronic_conditions', '')),
        medical_history = trim(coalesce(p_data->>'medical_history', '')), updated_at = now()
      where id = p_patient_id;
    end if;
  end if;
  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values (clinic_id, p_actor_id, 'patient.saved', saved_id::text);
  return saved_id;
end;
$$;

create or replace function public.clinic_list_appointments(p_actor_id text, p_from date, p_to date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.clinic_care_context(p_actor_id);
  clinic_id uuid := (context->>'facility_id')::uuid;
  front_desk boolean := (context->>'front_desk')::boolean;
  whole boolean := front_desk or context->>'role' = 'nurse';
begin
  if not (context->>'appointments_view')::boolean then
    raise exception using errcode = '42501', message = 'Appointments are not permitted';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 62 then
    raise exception using errcode = '22023', message = 'Invalid date range';
  end if;
  return context || jsonb_build_object(
    'appointments', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'patient_id', a.patient_id, 'patient', p.full_name,
        'file_number', p.file_number, 'member_id', a.member_id, 'doctor', d.full_name,
        'department', dep.name, 'status', a.status, 'reason', a.reason,
        'date', to_char(a.starts_at at time zone 'Africa/Algiers', 'YYYY-MM-DD'),
        'time', to_char(a.starts_at at time zone 'Africa/Algiers', 'HH24:MI'),
        'own', a.member_id = (context->>'own_member')::uuid) order by a.starts_at)
      from public.clinic_appointments a
      join public.clinic_patients p on p.id = a.patient_id
      join public.profiles d on d.user_id = a.doctor_user_id
      left join public.clinic_doctor_profiles dp on dp.member_id = a.member_id
      left join public.clinic_departments dep on dep.id = dp.department_id
      where a.facility_id = clinic_id
        and a.starts_at >= (p_from::timestamp at time zone 'Africa/Algiers')
        and a.starts_at < ((p_to + 1)::timestamp at time zone 'Africa/Algiers')
        and (whole or a.member_id = (context->>'own_member')::uuid)
    ), '[]'::jsonb),
    'doctors', coalesce((
      select jsonb_agg(jsonb_build_object('member_id', m.id, 'name', d.full_name,
        'minutes', coalesce(dp.consultation_minutes, 30)) order by d.full_name)
      from public.facility_members m
      join public.profiles d on d.user_id = m.user_id
      left join public.clinic_doctor_profiles dp on dp.member_id = m.id
      where m.facility_id = clinic_id and m.role = 'doctor' and m.status = 'active'
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.clinic_save_appointment(
  p_actor_id text, p_id uuid, p_patient_id uuid, p_member_id uuid, p_date date, p_time time, p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.clinic_care_context(p_actor_id);
  clinic_id uuid := (context->>'facility_id')::uuid;
  doctor_id text;
  minutes integer;
  starts timestamptz;
  saved_id uuid := p_id;
begin
  if not (context->>'front_desk')::boolean then
    raise exception using errcode = '42501', message = 'Booking is not permitted';
  end if;
  if not (context->>'has_access')::boolean then
    raise exception using errcode = 'P0001', message = 'Trial or subscription is not active';
  end if;
  select m.user_id, coalesce(dp.consultation_minutes, 30) into doctor_id, minutes
  from public.facility_members m
  left join public.clinic_doctor_profiles dp on dp.member_id = m.id
  where m.id = p_member_id and m.facility_id = clinic_id and m.role = 'doctor' and m.status = 'active';
  if not found then raise exception using errcode = 'P0002', message = 'Doctor not found'; end if;
  if not exists (select 1 from public.clinic_patients where id = p_patient_id and facility_id = clinic_id) then
    raise exception using errcode = 'P0002', message = 'Patient not found';
  end if;
  if p_date is null or p_time is null then
    raise exception using errcode = '22023', message = 'Date and time are required';
  end if;
  starts := (p_date + p_time) at time zone 'Africa/Algiers';
  if starts < now() - interval '1 day' then
    raise exception using errcode = '22023', message = 'The appointment is in the past';
  end if;
  -- A doctor with declared working hours is only booked inside them.
  if exists (select 1 from public.clinic_doctor_schedules where member_id = p_member_id)
    and not exists (
      select 1 from public.clinic_doctor_schedules s
      where s.member_id = p_member_id and s.weekday = extract(dow from p_date)::smallint
        and p_time >= s.starts_at and p_time + make_interval(mins => minutes) <= s.ends_at
        and p_time + make_interval(mins => minutes) > p_time
    ) then
    raise exception using errcode = 'CL001', message = 'Outside the working hours of the doctor';
  end if;

  if p_id is null then
    insert into public.clinic_appointments (facility_id, patient_id, member_id, doctor_user_id, starts_at, ends_at, reason, created_by)
    values (clinic_id, p_patient_id, p_member_id, doctor_id, starts, starts + make_interval(mins => minutes),
      trim(coalesce(p_reason, '')), p_actor_id)
    returning id into saved_id;
  else
    update public.clinic_appointments set
      patient_id = p_patient_id, member_id = p_member_id, doctor_user_id = doctor_id, starts_at = starts,
      ends_at = starts + make_interval(mins => minutes), reason = trim(coalesce(p_reason, '')),
      status = 'scheduled', updated_at = now()
    where id = p_id and facility_id = clinic_id and status not in ('completed');
    if not found then raise exception using errcode = 'P0002', message = 'Appointment not found'; end if;
  end if;
  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values (clinic_id, p_actor_id, 'appointment.saved', saved_id::text);
  return saved_id;
end;
$$;

create or replace function public.clinic_set_appointment_status(p_actor_id text, p_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.clinic_care_context(p_actor_id);
  clinic_id uuid := (context->>'facility_id')::uuid;
begin
  if not (context->>'has_access')::boolean then
    raise exception using errcode = 'P0001', message = 'Trial or subscription is not active';
  end if;
  if p_status is null or p_status not in ('scheduled', 'confirmed', 'arrived', 'completed', 'canceled', 'no_show') then
    raise exception using errcode = '22023', message = 'Invalid status';
  end if;
  update public.clinic_appointments set status = p_status, updated_at = now()
  where id = p_id and facility_id = clinic_id
    and ((context->>'front_desk')::boolean or member_id = (context->>'own_member')::uuid);
  if not found then raise exception using errcode = 'P0002', message = 'Appointment not found'; end if;
  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values (clinic_id, p_actor_id, 'appointment.' || p_status, p_id::text);
end;
$$;

-- Dashboard figures. Counts for every member; today's names only for those who may see appointments.
create or replace function public.clinic_get_stats(p_actor_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.clinic_care_context(p_actor_id);
  clinic_id uuid := (context->>'facility_id')::uuid;
  today date := (now() at time zone 'Africa/Algiers')::date;
  month_start date := date_trunc('month', (now() at time zone 'Africa/Algiers'))::date;
begin
  return jsonb_build_object(
    'patients_total', (select count(*) from public.clinic_patients where facility_id = clinic_id),
    'today_total', (select count(*) from public.clinic_appointments
      where facility_id = clinic_id and status <> 'canceled'
        and (starts_at at time zone 'Africa/Algiers')::date = today),
    'today', case when (context->>'appointments_view')::boolean then
      public.clinic_list_appointments(p_actor_id, today, today)->'appointments' else '[]'::jsonb end,
    'monthly', (
      select jsonb_agg(jsonb_build_object('month', to_char(m.month, 'YYYY-MM'), 'count', (
        select count(*) from public.clinic_appointments a
        where a.facility_id = clinic_id and a.status <> 'canceled'
          and date_trunc('month', a.starts_at at time zone 'Africa/Algiers') = m.month
      )) order by m.month)
      from generate_series(month_start::timestamp - interval '11 months', month_start::timestamp, interval '1 month') as m(month)
    )
  );
end;
$$;

revoke all on function public.clinic_care_context(text), public.clinic_can_see_patient(jsonb, uuid),
  public.clinic_list_patients(text, text), public.clinic_get_patient(text, uuid),
  public.clinic_save_patient(text, uuid, jsonb), public.clinic_list_appointments(text, date, date),
  public.clinic_save_appointment(text, uuid, uuid, uuid, date, time, text),
  public.clinic_set_appointment_status(text, uuid, text), public.clinic_get_stats(text)
  from public, anon, authenticated;
grant execute on function public.clinic_care_context(text), public.clinic_can_see_patient(jsonb, uuid),
  public.clinic_list_patients(text, text), public.clinic_get_patient(text, uuid),
  public.clinic_save_patient(text, uuid, jsonb), public.clinic_list_appointments(text, date, date),
  public.clinic_save_appointment(text, uuid, uuid, uuid, date, time, text),
  public.clinic_set_appointment_status(text, uuid, text), public.clinic_get_stats(text)
  to service_role;
