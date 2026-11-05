create table public.patient_health_profiles (
  patient_id text primary key references public.profiles(user_id) on delete cascade,
  blood_group text check (blood_group is null or blood_group in ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-')),
  chronic_conditions text[] not null default '{}',
  allergies text[] not null default '{}',
  updated_at timestamptz not null default now()
);

create table public.patient_measurements (
  id uuid primary key default gen_random_uuid(),
  patient_id text not null references public.profiles(user_id) on delete cascade,
  kind text not null check (kind in ('glucose', 'blood_pressure')),
  glucose_value numeric(7, 2),
  glucose_unit text check (glucose_unit is null or glucose_unit in ('mg/dL', 'mmol/L')),
  glucose_context text check (glucose_context is null or glucose_context in ('fasting', 'after_meal', 'other')),
  systolic integer,
  diastolic integer,
  pulse integer,
  measured_at timestamptz not null,
  created_at timestamptz not null default now(),
  check (
    (kind = 'glucose' and glucose_value between 1 and 2000 and glucose_unit is not null
      and systolic is null and diastolic is null and pulse is null)
    or
    (kind = 'blood_pressure' and systolic between 40 and 300 and diastolic between 20 and 200
      and (pulse is null or pulse between 20 and 250) and glucose_value is null and glucose_unit is null)
  ),
  check (measured_at <= now() + interval '5 minutes')
);
create index patient_measurements_patient_measured_idx
  on public.patient_measurements (patient_id, measured_at desc);

create table public.patient_medications (
  id uuid primary key default gen_random_uuid(),
  patient_id text not null references public.profiles(user_id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 120),
  dosage text not null check (length(trim(dosage)) between 1 and 120),
  instructions text not null default '' check (length(instructions) <= 1000),
  frequency_per_day integer not null check (frequency_per_day between 1 and 12),
  source text not null check (source in ('patient', 'doctor')),
  prescribed_by text references public.profiles(user_id) on delete restrict,
  prescriber_name text,
  start_date date not null default current_date,
  end_date date,
  is_active boolean not null default true,
  reminder_enabled boolean not null default false,
  reminder_times text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, patient_id),
  check ((source = 'patient' and prescribed_by = patient_id and prescriber_name is null)
    or (source = 'doctor' and prescribed_by is not null and prescriber_name is not null)),
  check (end_date is null or end_date >= start_date),
  check (cardinality(reminder_times) <= 12)
);
create index patient_medications_active_idx
  on public.patient_medications (patient_id, is_active, start_date, end_date);

create table public.medication_taken_logs (
  id uuid primary key default gen_random_uuid(),
  patient_id text not null references public.profiles(user_id) on delete cascade,
  medication_id uuid not null,
  taken_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  foreign key (medication_id, patient_id)
    references public.patient_medications(id, patient_id) on delete cascade,
  check (taken_at <= now() + interval '5 minutes')
);
create index medication_taken_logs_patient_time_idx
  on public.medication_taken_logs (patient_id, taken_at desc);

create table public.prescription_authorizations (
  id uuid primary key default gen_random_uuid(),
  patient_id text not null references public.profiles(user_id) on delete cascade,
  doctor_id text not null references public.profiles(user_id) on delete cascade,
  code_hash text not null unique check (code_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  revoked_at timestamptz,
  check (expires_at > created_at)
);
create index prescription_authorizations_patient_created_idx
  on public.prescription_authorizations (patient_id, created_at desc);

create table public.prescription_consent_events (
  id uuid primary key default gen_random_uuid(),
  authorization_id uuid not null references public.prescription_authorizations(id) on delete cascade,
  patient_id text not null references public.profiles(user_id) on delete cascade,
  doctor_name text not null check (length(trim(doctor_name)) between 1 and 160),
  event text not null check (event in ('issued', 'redeemed', 'revoked')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index prescription_consent_events_patient_created_idx
  on public.prescription_consent_events (patient_id, created_at desc);

create table public.patient_medical_documents (
  id uuid primary key default gen_random_uuid(),
  patient_id text not null references public.profiles(user_id) on delete cascade,
  storage_path text not null unique,
  file_name text not null check (length(trim(file_name)) between 1 and 180),
  content_type text not null check (content_type in ('application/pdf', 'image/jpeg', 'image/png')),
  byte_size integer not null check (byte_size between 1 and 8388608),
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  check (split_part(storage_path, '/', 1) = patient_id)
);
create index patient_medical_documents_patient_created_idx
  on public.patient_medical_documents (patient_id, created_at desc);

create table public.medication_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.profiles(user_id) on delete cascade,
  endpoint text not null unique check (length(endpoint) between 1 and 2048),
  p256dh text not null check (length(p256dh) between 1 and 256),
  auth_key text not null check (length(auth_key) between 1 and 256),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index medication_push_subscriptions_user_idx
  on public.medication_push_subscriptions (user_id);

create table public.medication_reminder_deliveries (
  id uuid primary key default gen_random_uuid(),
  medication_id uuid not null references public.patient_medications(id) on delete cascade,
  user_id text not null references public.profiles(user_id) on delete cascade,
  local_date date not null,
  local_time text not null check (local_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  status text not null default 'queued' check (status in ('queued', 'sent', 'failed')),
  created_at timestamptz not null default now(),
  unique (medication_id, local_date, local_time)
);

alter table public.patient_health_profiles enable row level security;
alter table public.patient_measurements enable row level security;
alter table public.patient_medications enable row level security;
alter table public.medication_taken_logs enable row level security;
alter table public.prescription_authorizations enable row level security;
alter table public.prescription_consent_events enable row level security;
alter table public.patient_medical_documents enable row level security;
alter table public.medication_push_subscriptions enable row level security;
alter table public.medication_reminder_deliveries enable row level security;

revoke all on public.patient_health_profiles, public.patient_measurements,
  public.patient_medications, public.medication_taken_logs, public.prescription_authorizations,
  public.prescription_consent_events, public.patient_medical_documents,
  public.medication_push_subscriptions, public.medication_reminder_deliveries
  from public, anon, authenticated;
grant select on public.patient_health_profiles, public.patient_measurements,
  public.patient_medications, public.medication_taken_logs, public.prescription_consent_events,
  public.patient_medical_documents to authenticated;
grant all on public.patient_health_profiles, public.patient_measurements, public.patient_medications,
  public.medication_taken_logs, public.prescription_authorizations, public.prescription_consent_events,
  public.patient_medical_documents, public.medication_push_subscriptions,
  public.medication_reminder_deliveries to service_role;

create policy "Patients can read their own health profile"
  on public.patient_health_profiles for select to authenticated
  using (patient_id = (auth.jwt() ->> 'sub') and auth.jwt() ->> 'app_role' = 'patient');
create policy "Patients can read their own measurements"
  on public.patient_measurements for select to authenticated
  using (patient_id = (auth.jwt() ->> 'sub') and auth.jwt() ->> 'app_role' = 'patient');
create policy "Patients can read their own medications"
  on public.patient_medications for select to authenticated
  using (patient_id = (auth.jwt() ->> 'sub') and auth.jwt() ->> 'app_role' = 'patient');
create policy "Patients can read their own taken logs"
  on public.medication_taken_logs for select to authenticated
  using (patient_id = (auth.jwt() ->> 'sub') and auth.jwt() ->> 'app_role' = 'patient');
create policy "Patients can read their own prescription consent history"
  on public.prescription_consent_events for select to authenticated
  using (patient_id = (auth.jwt() ->> 'sub') and auth.jwt() ->> 'app_role' = 'patient');
create policy "Patients can read their own medical document metadata"
  on public.patient_medical_documents for select to authenticated
  using (patient_id = (auth.jwt() ->> 'sub') and auth.jwt() ->> 'app_role' = 'patient');

create or replace function public.save_patient_health_profile(
  p_blood_group text,
  p_chronic_conditions text[],
  p_allergies text[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_patient text := auth.jwt() ->> 'sub';
begin
  if auth.jwt() ->> 'app_role' is distinct from 'patient'
    or not exists (select 1 from public.profiles p where p.user_id = requesting_patient
      and p.category = 'patient' and p.status = 'ready') then
    raise exception using errcode = '42501', message = 'يلزم حساب مريض نشط لحفظ الملف الصحي';
  end if;
  if p_blood_group is not null and p_blood_group not in ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-')
    or coalesce(cardinality(p_chronic_conditions), 0) > 40
    or coalesce(cardinality(p_allergies), 0) > 40
    or exists (select 1 from unnest(coalesce(p_chronic_conditions, '{}')) as conditions(item)
      where length(trim(item)) not between 1 and 120)
    or exists (select 1 from unnest(coalesce(p_allergies, '{}')) as allergies(item)
      where length(trim(item)) not between 1 and 120) then
    raise exception using errcode = '22023', message = 'تحقق من فصيلة الدم أو أسماء الحالات والحساسيات';
  end if;
  insert into public.patient_health_profiles (patient_id, blood_group, chronic_conditions, allergies, updated_at)
  values (requesting_patient, p_blood_group, coalesce(p_chronic_conditions, '{}'),
    coalesce(p_allergies, '{}'), now())
  on conflict (patient_id) do update set blood_group = excluded.blood_group,
    chronic_conditions = excluded.chronic_conditions, allergies = excluded.allergies, updated_at = now();
end;
$$;

create or replace function public.add_patient_measurement(
  p_kind text,
  p_glucose_value numeric,
  p_glucose_unit text,
  p_glucose_context text,
  p_systolic integer,
  p_diastolic integer,
  p_pulse integer,
  p_measured_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_patient text := auth.jwt() ->> 'sub';
  new_measurement_id uuid;
begin
  if auth.jwt() ->> 'app_role' is distinct from 'patient'
    or not exists (select 1 from public.profiles p where p.user_id = requesting_patient
      and p.category = 'patient' and p.status = 'ready') then
    raise exception using errcode = '42501', message = 'يلزم حساب مريض نشط لتسجيل القياس';
  end if;
  if p_measured_at is null or p_measured_at > now() + interval '5 minutes' then
    raise exception using errcode = '22023', message = 'تاريخ القياس غير صالح';
  end if;
  if p_kind = 'glucose' then
    if p_glucose_value is null or p_glucose_value not between 1 and 2000
      or p_glucose_unit is null or p_glucose_unit not in ('mg/dL', 'mmol/L')
      or p_glucose_context is null or p_glucose_context not in ('fasting', 'after_meal', 'other')
      or p_systolic is not null or p_diastolic is not null or p_pulse is not null then
      raise exception using errcode = '22023', message = 'قيمة قياس السكر غير صالحة';
    end if;
  elsif p_kind = 'blood_pressure' then
    if p_systolic is null or p_systolic not between 40 and 300
      or p_diastolic is null or p_diastolic not between 20 and 200
      or (p_pulse is not null and p_pulse not between 20 and 250)
      or p_glucose_value is not null or p_glucose_unit is not null then
      raise exception using errcode = '22023', message = 'قيمة قياس ضغط الدم غير صالحة';
    end if;
  else
    raise exception using errcode = '22023', message = 'نوع القياس غير معروف';
  end if;
  insert into public.patient_measurements (patient_id, kind, glucose_value, glucose_unit,
    glucose_context, systolic, diastolic, pulse, measured_at)
  values (requesting_patient, p_kind, p_glucose_value, p_glucose_unit, p_glucose_context,
    p_systolic, p_diastolic, p_pulse, p_measured_at)
  returning id into new_measurement_id;
  return new_measurement_id;
end;
$$;

create or replace function public.create_patient_medication_authorization(
  p_code_hash text,
  p_doctor_code text,
  p_expires_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_patient text := auth.jwt() ->> 'sub';
  target_doctor text;
  target_doctor_name text;
  new_authorization_id uuid;
begin
  if auth.jwt() ->> 'app_role' is distinct from 'patient'
    or not exists (select 1 from public.profiles p where p.user_id = requesting_patient
      and p.category = 'patient' and p.status = 'ready') then
    raise exception using errcode = '42501', message = 'يمكن للمريض النشط فقط إصدار إذن وصفة';
  end if;
  if p_code_hash is null or p_code_hash !~ '^[a-f0-9]{64}$'
    or p_doctor_code is null or length(trim(p_doctor_code)) not between 4 and 40
    or p_expires_at is null or p_expires_at <= now()
    or p_expires_at > now() + interval '24 hours' then
    raise exception using errcode = '22023', message = 'بيانات الإذن أو مدة صلاحيته غير صالحة';
  end if;
  select p.user_id, p.full_name into target_doctor, target_doctor_name
  from public.profiles p
  where p.professional_code = upper(trim(p_doctor_code))
    and p.category = 'doctor' and p.status = 'ready';
  if target_doctor is null then
    raise exception using errcode = 'P0001', message = 'لم يُعثر على طبيب موثّق بهذا الرمز';
  end if;
  insert into public.prescription_authorizations
    (patient_id, doctor_id, code_hash, expires_at)
  values (requesting_patient, target_doctor, p_code_hash, p_expires_at)
  returning id into new_authorization_id;
  insert into public.prescription_consent_events
    (authorization_id, patient_id, doctor_name, event, expires_at)
  values (new_authorization_id, requesting_patient, target_doctor_name, 'issued', p_expires_at);
  return new_authorization_id;
end;
$$;

create or replace function public.create_doctor_prescription(
  p_authorization_hash text,
  p_name text,
  p_dosage text,
  p_instructions text,
  p_frequency_per_day integer,
  p_start_date date,
  p_end_date date
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  authorization_row public.prescription_authorizations%rowtype;
  doctor_name text;
  new_medication_id uuid;
begin
  if auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (select 1 from public.profiles p where p.user_id = requesting_doctor
      and p.category = 'doctor' and p.status = 'ready') then
    raise exception using errcode = '42501', message = 'الوصفة متاحة للطبيب الموثّق فقط';
  end if;
  if p_authorization_hash is null or p_authorization_hash !~ '^[a-f0-9]{64}$'
    or p_name is null or length(trim(p_name)) not between 1 and 120
    or p_dosage is null or length(trim(p_dosage)) not between 1 and 120
    or coalesce(length(p_instructions), 0) > 1000
    or p_frequency_per_day not between 1 and 12
    or p_start_date is null or (p_end_date is not null and p_end_date < p_start_date)
    or p_start_date > current_date + 365 then
    raise exception using errcode = '22023', message = 'بيانات الوصفة غير صالحة';
  end if;
  select a.* into authorization_row
  from public.prescription_authorizations a
  where a.code_hash = p_authorization_hash
    and a.doctor_id = requesting_doctor
    and a.used_at is null and a.revoked_at is null
    and a.expires_at > now()
  for update;
  if authorization_row.id is null then
    raise exception using errcode = '42501', message = 'رمز الإذن غير صالح أو منتهٍ أو موجّه لطبيب آخر';
  end if;
  select p.full_name into doctor_name from public.profiles p
    where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready';
  update public.prescription_authorizations set used_at = now() where id = authorization_row.id;
  insert into public.patient_medications
    (patient_id, name, dosage, instructions, frequency_per_day, source, prescribed_by,
      prescriber_name, start_date, end_date)
  values (authorization_row.patient_id, trim(p_name), trim(p_dosage), coalesce(trim(p_instructions), ''),
    p_frequency_per_day, 'doctor', requesting_doctor, doctor_name, p_start_date, p_end_date)
  returning id into new_medication_id;
  insert into public.prescription_consent_events
    (authorization_id, patient_id, doctor_name, event, expires_at)
  values (authorization_row.id, authorization_row.patient_id, doctor_name, 'redeemed', authorization_row.expires_at);
  return new_medication_id;
end;
$$;

create or replace function public.revoke_patient_prescription_authorization(p_authorization_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_patient text := auth.jwt() ->> 'sub';
begin
  if auth.jwt() ->> 'app_role' is distinct from 'patient' then
    raise exception using errcode = '42501', message = 'يمكن للمريض فقط إلغاء إذن الوصفة';
  end if;
  update public.prescription_authorizations a set revoked_at = now()
  where a.id = p_authorization_id and a.patient_id = requesting_patient
    and a.used_at is null and a.revoked_at is null and a.expires_at > now();
  if not found then
    raise exception using errcode = 'P0001', message = 'الإذن غير نشط أو سبق استخدامه';
  end if;
  insert into public.prescription_consent_events
    (authorization_id, patient_id, doctor_name, event, expires_at)
  select a.id, a.patient_id, p.full_name, 'revoked', a.expires_at
  from public.prescription_authorizations a join public.profiles p on p.user_id = a.doctor_id
  where a.id = p_authorization_id and a.patient_id = requesting_patient;
end;
$$;

create or replace function public.add_patient_medication(
  p_name text,
  p_dosage text,
  p_instructions text,
  p_frequency_per_day integer,
  p_start_date date,
  p_end_date date
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_patient text := auth.jwt() ->> 'sub';
  new_medication_id uuid;
begin
  if auth.jwt() ->> 'app_role' is distinct from 'patient'
    or not exists (select 1 from public.profiles p where p.user_id = requesting_patient
      and p.category = 'patient' and p.status = 'ready') then
    raise exception using errcode = '42501', message = 'يمكن للمريض النشط فقط إضافة دواء شخصي';
  end if;
  if p_name is null or length(trim(p_name)) not between 1 and 120
    or p_dosage is null or length(trim(p_dosage)) not between 1 and 120
    or coalesce(length(p_instructions), 0) > 1000
    or p_frequency_per_day not between 1 and 12
    or p_start_date is null or (p_end_date is not null and p_end_date < p_start_date) then
    raise exception using errcode = '22023', message = 'بيانات الدواء غير صالحة';
  end if;
  insert into public.patient_medications
    (patient_id, name, dosage, instructions, frequency_per_day, source, prescribed_by,
      start_date, end_date)
  values (requesting_patient, trim(p_name), trim(p_dosage), coalesce(trim(p_instructions), ''),
    p_frequency_per_day, 'patient', requesting_patient, p_start_date, p_end_date)
  returning id into new_medication_id;
  return new_medication_id;
end;
$$;

create or replace function public.record_medication_taken(p_medication_id uuid, p_taken_at timestamptz)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_patient text := auth.jwt() ->> 'sub';
  new_log_id uuid;
begin
  if auth.jwt() ->> 'app_role' is distinct from 'patient'
    or p_taken_at is null or p_taken_at > now() + interval '5 minutes'
    or not exists (select 1 from public.patient_medications m
      where m.id = p_medication_id and m.patient_id = requesting_patient and m.is_active) then
    raise exception using errcode = '42501', message = 'تعذر تسجيل الجرعة لهذا الدواء';
  end if;
  insert into public.medication_taken_logs (patient_id, medication_id, taken_at)
  values (requesting_patient, p_medication_id, p_taken_at)
  returning id into new_log_id;
  return new_log_id;
end;
$$;

create or replace function public.set_patient_medication_active(p_medication_id uuid, p_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.jwt() ->> 'app_role' is distinct from 'patient' or p_active is null then
    raise exception using errcode = '42501', message = 'يمكن للمريض فقط تحديث حالة الدواء';
  end if;
  update public.patient_medications set is_active = p_active, updated_at = now()
  where id = p_medication_id and patient_id = auth.jwt() ->> 'sub';
  if not found then raise exception using errcode = 'P0001', message = 'لم يُعثر على الدواء'; end if;
end;
$$;

create or replace function public.configure_patient_medication_reminder(
  p_medication_id uuid,
  p_enabled boolean,
  p_times text[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.jwt() ->> 'app_role' is distinct from 'patient'
    or p_enabled is null or coalesce(cardinality(p_times), 0) > 12
    or exists (select 1 from unnest(coalesce(p_times, '{}')) as scheduled(time_value)
      where time_value !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
    or (p_enabled and coalesce(cardinality(p_times), 0) = 0) then
    raise exception using errcode = '22023', message = 'أوقات التذكير غير صالحة';
  end if;
  update public.patient_medications set reminder_enabled = p_enabled,
    reminder_times = case when p_enabled then p_times else '{}' end, updated_at = now()
  where id = p_medication_id and patient_id = auth.jwt() ->> 'sub';
  if not found then raise exception using errcode = 'P0001', message = 'لم يُعثر على الدواء'; end if;
end;
$$;

revoke all on function public.save_patient_health_profile(text, text[], text[]),
  public.add_patient_measurement(text, numeric, text, text, integer, integer, integer, timestamptz),
  public.create_patient_medication_authorization(text, text, timestamptz),
  public.create_doctor_prescription(text, text, text, text, integer, date, date),
  public.revoke_patient_prescription_authorization(uuid),
  public.add_patient_medication(text, text, text, integer, date, date),
  public.record_medication_taken(uuid, timestamptz),
  public.set_patient_medication_active(uuid, boolean),
  public.configure_patient_medication_reminder(uuid, boolean, text[])
  from public, anon;
grant execute on function public.save_patient_health_profile(text, text[], text[]),
  public.add_patient_measurement(text, numeric, text, text, integer, integer, integer, timestamptz),
  public.create_patient_medication_authorization(text, text, timestamptz),
  public.create_doctor_prescription(text, text, text, text, integer, date, date),
  public.revoke_patient_prescription_authorization(uuid),
  public.add_patient_medication(text, text, text, integer, date, date),
  public.record_medication_taken(uuid, timestamptz),
  public.set_patient_medication_active(uuid, boolean),
  public.configure_patient_medication_reminder(uuid, boolean, text[])
  to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('patient-documents', 'patient-documents', false, 8388608,
  array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = false, file_size_limit = 8388608,
  allowed_mime_types = excluded.allowed_mime_types;
