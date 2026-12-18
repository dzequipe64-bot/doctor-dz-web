-- A doctor's own patient files and own appointments (Phase 1: no account link yet).
-- These are private to the doctor: separate from clinic files, from patient consents and from
-- the appointments patients book. Nothing here is readable by any other account.

create table public.doctor_own_patients (
  id uuid primary key default gen_random_uuid(),
  doctor_id text not null references public.profiles(user_id) on delete cascade,
  file_number integer not null,
  full_name text not null check (length(trim(full_name)) between 2 and 120),
  birth_date date check (birth_date is null or birth_date between date '1900-01-01' and date '2100-01-01'),
  sex text not null default '' check (sex in ('', 'male', 'female')),
  phone text not null default '' check (length(phone) <= 32),
  email text not null default '' check (length(email) <= 160),
  address text not null default '' check (length(address) <= 300),
  allergies text not null default '' check (length(allergies) <= 1000),
  chronic_conditions text not null default '' check (length(chronic_conditions) <= 1000),
  medical_history text not null default '' check (length(medical_history) <= 3000),
  notes text not null default '' check (length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (doctor_id, file_number)
);
create index doctor_own_patients_search_idx on public.doctor_own_patients (doctor_id, lower(full_name));

create table public.doctor_own_appointments (
  id uuid primary key default gen_random_uuid(),
  doctor_id text not null references public.profiles(user_id) on delete cascade,
  patient_id uuid not null references public.doctor_own_patients(id) on delete cascade,
  starts_at timestamptz not null,
  duration_minutes integer not null check (duration_minutes between 5 and 240),
  reason text not null default '' check (length(reason) <= 300),
  status text not null default 'scheduled'
    check (status in ('scheduled', 'confirmed', 'arrived', 'completed', 'canceled', 'no_show')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index doctor_own_appointments_time_idx on public.doctor_own_appointments (doctor_id, starts_at);

alter table public.doctor_own_patients enable row level security;
alter table public.doctor_own_appointments enable row level security;
revoke all on public.doctor_own_patients, public.doctor_own_appointments from public, anon, authenticated;
grant all on public.doctor_own_patients, public.doctor_own_appointments to service_role;

-- Every function below checks the caller is a verified doctor and only touches that doctor's rows.
create or replace function public.doctor_own_actor()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  actor text := auth.jwt() ->> 'sub';
begin
  if actor is null or auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = actor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'هذه العملية تتطلب حساب طبيب موثّق';
  end if;
  return actor;
end;
$$;

create or replace function public.get_my_own_patients(p_search text default '')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor text := public.doctor_own_actor();
  term text := lower(trim(coalesce(p_search, '')));
begin
  if length(term) > 120 then
    raise exception using errcode = '22023', message = 'نص البحث طويل جداً';
  end if;
  return jsonb_build_object(
    'total', (select count(*) from public.doctor_own_patients where doctor_id = actor),
    'patients', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'file_number', p.file_number, 'full_name', p.full_name,
        'phone', nullif(p.phone, ''), 'birth_date', p.birth_date
      ) order by p.full_name)
      from (
        select * from public.doctor_own_patients
        where doctor_id = actor
          and (term = '' or lower(full_name) like '%' || replace(replace(term, '%', ''), '_', '') || '%'
               or phone like '%' || replace(replace(term, '%', ''), '_', '') || '%')
        order by full_name limit 200
      ) p
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.get_my_own_patient(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor text := public.doctor_own_actor();
  row public.doctor_own_patients%rowtype;
begin
  select * into row from public.doctor_own_patients where id = p_id and doctor_id = actor;
  if not found then
    raise exception using errcode = 'P0002', message = 'الملف غير موجود';
  end if;
  return jsonb_build_object(
    'id', row.id, 'file_number', row.file_number, 'full_name', row.full_name, 'birth_date', row.birth_date,
    'sex', row.sex, 'phone', row.phone, 'email', row.email, 'address', row.address,
    'allergies', row.allergies, 'chronic_conditions', row.chronic_conditions,
    'medical_history', row.medical_history, 'notes', row.notes,
    'visits', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'starts_at', a.starts_at, 'status', a.status, 'reason', a.reason)
        order by a.starts_at desc)
      from (select * from public.doctor_own_appointments
            where patient_id = row.id and doctor_id = actor order by starts_at desc limit 20) a
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.save_my_own_patient(p_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor text := public.doctor_own_actor();
  name text := trim(coalesce(p_data ->> 'full_name', ''));
  birth date := nullif(p_data ->> 'birth_date', '')::date;
  sex_value text := coalesce(p_data ->> 'sex', '');
  result_id uuid;
begin
  if jsonb_typeof(p_data) is distinct from 'object' or length(name) < 2 or birth > current_date then
    raise exception using errcode = '22023', message = 'اسم المريض مطلوب';
  end if;
  if p_id is null then
    -- One file number sequence per doctor; the lock keeps concurrent saves from clashing.
    perform pg_advisory_xact_lock(hashtext('doctor_own_patients:' || actor));
    insert into public.doctor_own_patients (
      doctor_id, file_number, full_name, birth_date, sex, phone, email, address,
      allergies, chronic_conditions, medical_history, notes
    ) values (
      actor,
      coalesce((select max(file_number) from public.doctor_own_patients where doctor_id = actor), 0) + 1,
      name, birth, sex_value, coalesce(p_data ->> 'phone', ''), coalesce(p_data ->> 'email', ''),
      coalesce(p_data ->> 'address', ''), coalesce(p_data ->> 'allergies', ''),
      coalesce(p_data ->> 'chronic_conditions', ''), coalesce(p_data ->> 'medical_history', ''),
      coalesce(p_data ->> 'notes', '')
    ) returning id into result_id;
  else
    update public.doctor_own_patients set
      full_name = name, birth_date = birth, sex = sex_value,
      phone = coalesce(p_data ->> 'phone', ''), email = coalesce(p_data ->> 'email', ''),
      address = coalesce(p_data ->> 'address', ''), allergies = coalesce(p_data ->> 'allergies', ''),
      chronic_conditions = coalesce(p_data ->> 'chronic_conditions', ''),
      medical_history = coalesce(p_data ->> 'medical_history', ''), notes = coalesce(p_data ->> 'notes', ''),
      updated_at = now()
    where id = p_id and doctor_id = actor
    returning id into result_id;
    if result_id is null then
      raise exception using errcode = 'P0002', message = 'الملف غير موجود';
    end if;
  end if;
  return result_id;
end;
$$;

create or replace function public.get_my_own_appointments(p_from date, p_to date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor text := public.doctor_own_actor();
begin
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 92 then
    raise exception using errcode = '22023', message = 'نطاق التاريخ غير صالح';
  end if;
  return jsonb_build_object(
    'patients', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'file_number', file_number, 'full_name', full_name) order by full_name)
      from public.doctor_own_patients where doctor_id = actor
    ), '[]'::jsonb),
    'appointments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'patient_id', a.patient_id, 'patient', p.full_name, 'file_number', p.file_number,
        'starts_at', a.starts_at, 'duration_minutes', a.duration_minutes, 'reason', a.reason, 'status', a.status
      ) order by a.starts_at)
      from public.doctor_own_appointments a
      join public.doctor_own_patients p on p.id = a.patient_id
      where a.doctor_id = actor
        and a.starts_at >= p_from::timestamptz and a.starts_at < (p_to + 1)::timestamptz
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.save_my_own_appointment(
  p_id uuid, p_patient_id uuid, p_starts_at timestamptz, p_duration integer, p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor text := public.doctor_own_actor();
  ends timestamptz;
  result_id uuid;
begin
  if p_starts_at is null or p_duration is null or p_duration not between 5 and 240
    or coalesce(length(p_reason), 0) > 300 then
    raise exception using errcode = '22023', message = 'بيانات الموعد غير صالحة';
  end if;
  if not exists (select 1 from public.doctor_own_patients where id = p_patient_id and doctor_id = actor) then
    raise exception using errcode = 'P0002', message = 'المريض غير موجود في ملفاتك';
  end if;
  ends := p_starts_at + make_interval(mins => p_duration);
  perform pg_advisory_xact_lock(hashtext('doctor_own_appointments:' || actor));
  -- The doctor cannot book two of their own appointments over each other.
  if exists (
    select 1 from public.doctor_own_appointments a
    where a.doctor_id = actor and a.status not in ('canceled', 'no_show', 'completed')
      and a.id is distinct from p_id
      and a.starts_at < ends and a.starts_at + make_interval(mins => a.duration_minutes) > p_starts_at
  ) then
    raise exception using errcode = '23P01', message = 'لديك موعد آخر في هذا الوقت';
  end if;
  if p_id is null then
    insert into public.doctor_own_appointments (doctor_id, patient_id, starts_at, duration_minutes, reason)
    values (actor, p_patient_id, p_starts_at, p_duration, coalesce(trim(p_reason), ''))
    returning id into result_id;
  else
    update public.doctor_own_appointments set
      patient_id = p_patient_id, starts_at = p_starts_at, duration_minutes = p_duration,
      reason = coalesce(trim(p_reason), ''), updated_at = now()
    where id = p_id and doctor_id = actor
    returning id into result_id;
    if result_id is null then
      raise exception using errcode = 'P0002', message = 'الموعد غير موجود';
    end if;
  end if;
  return result_id;
end;
$$;

create or replace function public.set_my_own_appointment_status(p_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor text := public.doctor_own_actor();
begin
  if p_status not in ('scheduled', 'confirmed', 'arrived', 'completed', 'canceled', 'no_show') then
    raise exception using errcode = '22023', message = 'حالة الموعد غير صالحة';
  end if;
  update public.doctor_own_appointments set status = p_status, updated_at = now()
  where id = p_id and doctor_id = actor;
  if not found then
    raise exception using errcode = 'P0002', message = 'الموعد غير موجود';
  end if;
end;
$$;

revoke all on function public.doctor_own_actor(), public.get_my_own_patients(text), public.get_my_own_patient(uuid),
  public.save_my_own_patient(uuid, jsonb), public.get_my_own_appointments(date, date),
  public.save_my_own_appointment(uuid, uuid, timestamptz, integer, text),
  public.set_my_own_appointment_status(uuid, text)
  from public, anon, authenticated;
grant execute on function public.get_my_own_patients(text), public.get_my_own_patient(uuid),
  public.save_my_own_patient(uuid, jsonb), public.get_my_own_appointments(date, date),
  public.save_my_own_appointment(uuid, uuid, timestamptz, integer, text),
  public.set_my_own_appointment_status(uuid, text)
  to authenticated;
