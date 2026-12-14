create table public.doctor_patient_consents (
  id uuid primary key default gen_random_uuid(),
  patient_id text not null references public.profiles(user_id) on delete cascade,
  doctor_id text not null references public.profiles(user_id) on delete cascade,
  code_hash text not null unique check (code_hash ~ '^[a-f0-9]{64}$'),
  purpose text not null default 'workspace'
    check (purpose in ('workspace', 'consultation', 'lab_request')),
  expires_at timestamptz not null,
  used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (expires_at > created_at),
  check ((used_at is null) or (revoked_at is null))
);

create table public.doctor_availability_slots (
  id uuid primary key default gen_random_uuid(),
  doctor_id text not null references public.profiles(user_id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'available'
    check (status in ('available', 'blocked')),
  duration_minutes integer not null check (duration_minutes in (15, 20, 30, 45, 60)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at = starts_at + make_interval(mins => duration_minutes))
);

create index doctor_availability_doctor_time_idx
  on public.doctor_availability_slots (doctor_id, starts_at);

create table public.doctor_leave_days (
  id uuid primary key default gen_random_uuid(),
  doctor_id text not null references public.profiles(user_id) on delete cascade,
  leave_date date not null,
  reason text not null default '' check (length(reason) <= 300),
  created_at timestamptz not null default now(),
  unique (doctor_id, leave_date)
);

create table public.doctor_appointments (
  id uuid primary key default gen_random_uuid(),
  doctor_id text not null references public.profiles(user_id) on delete cascade,
  patient_id text references public.profiles(user_id) on delete cascade,
  consent_id uuid references public.doctor_patient_consents(id) on delete set null,
  starts_at timestamptz not null,
  duration_minutes integer not null check (duration_minutes in (15, 20, 30, 45, 60)),
  mode text not null check (mode in ('in_person', 'remote')),
  priority text not null default 'normal'
    check (priority in ('low', 'normal', 'high', 'urgent')),
  status text not null default 'pending'
    check (status in ('pending', 'confirmed', 'changed', 'rejected', 'canceled', 'completed', 'no_show')),
  reason text not null default '' check (length(reason) <= 500),
  doctor_note text not null default '' check (length(doctor_note) <= 1000),
  reminder_requested boolean not null default false,
  external_link text check (external_link is null or length(trim(external_link)) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index doctor_appointments_doctor_time_idx
  on public.doctor_appointments (doctor_id, starts_at);
create index doctor_appointments_patient_time_idx
  on public.doctor_appointments (patient_id, starts_at);

create table public.doctor_consultations (
  id uuid primary key default gen_random_uuid(),
  doctor_id text not null references public.profiles(user_id) on delete cascade,
  patient_id text not null references public.profiles(user_id) on delete cascade,
  consent_id uuid not null references public.doctor_patient_consents(id) on delete restrict,
  appointment_id uuid references public.doctor_appointments(id) on delete set null,
  reason text not null default '' check (length(reason) <= 1000),
  symptoms text not null default '' check (length(symptoms) <= 2000),
  measurements jsonb not null default '{}'::jsonb check (jsonb_typeof(measurements) = 'object'),
  clinical_exam text not null default '' check (length(clinical_exam) <= 3000),
  diagnosis text not null default '' check (length(diagnosis) <= 1000),
  notes text not null default '' check (length(notes) <= 3000),
  treatment_plan text not null default '' check (length(treatment_plan) <= 3000),
  soap_subjective text not null default '' check (length(soap_subjective) <= 3000),
  soap_objective text not null default '' check (length(soap_objective) <= 3000),
  soap_assessment text not null default '' check (length(soap_assessment) <= 3000),
  soap_plan text not null default '' check (length(soap_plan) <= 3000),
  follow_up_date date,
  created_at timestamptz not null default now()
);

create index doctor_consultations_patient_created_idx
  on public.doctor_consultations (patient_id, created_at desc);

create table public.doctor_private_notes (
  id uuid primary key default gen_random_uuid(),
  doctor_id text not null references public.profiles(user_id) on delete cascade,
  patient_id text not null references public.profiles(user_id) on delete cascade,
  consent_id uuid not null references public.doctor_patient_consents(id) on delete restrict,
  note text not null check (length(trim(note)) between 1 and 5000),
  created_at timestamptz not null default now()
);

create index doctor_private_notes_owner_patient_idx
  on public.doctor_private_notes (doctor_id, patient_id, created_at desc);

create table public.doctor_lab_requests (
  id uuid primary key default gen_random_uuid(),
  doctor_id text not null references public.profiles(user_id) on delete cascade,
  patient_id text not null references public.profiles(user_id) on delete cascade,
  consent_id uuid not null references public.doctor_patient_consents(id) on delete restrict,
  lab_id text references public.profiles(user_id) on delete restrict,
  tests jsonb not null check (jsonb_typeof(tests) = 'array' and jsonb_array_length(tests) between 1 and 40),
  status text not null default 'requested'
    check (status in ('requested', 'received', 'reviewed', 'canceled')),
  due_date date,
  result_id uuid references public.lab_results(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index doctor_lab_requests_patient_created_idx
  on public.doctor_lab_requests (patient_id, created_at desc);
create index doctor_lab_requests_lab_status_idx
  on public.doctor_lab_requests (lab_id, status, created_at desc);

create table public.doctor_prescription_templates (
  id uuid primary key default gen_random_uuid(),
  doctor_id text not null references public.profiles(user_id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 120),
  medications jsonb not null check (jsonb_typeof(medications) = 'array' and jsonb_array_length(medications) between 1 and 20),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.doctor_prescription_dispatches (
  id uuid primary key default gen_random_uuid(),
  doctor_id text not null references public.profiles(user_id) on delete cascade,
  patient_id text not null references public.profiles(user_id) on delete cascade,
  pharmacy_id text not null references public.profiles(user_id) on delete restrict,
  medication_ids uuid[] not null,
  status text not null default 'sent'
    check (status in ('sent', 'available', 'partial', 'unavailable', 'canceled')),
  pharmacy_note text not null default '' check (length(pharmacy_note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index doctor_prescription_dispatches_pharmacy_idx
  on public.doctor_prescription_dispatches (pharmacy_id, created_at desc);

create table public.doctor_patient_clinical_summaries (
  patient_id text primary key references public.profiles(user_id) on delete cascade,
  doctor_id text not null references public.profiles(user_id) on delete cascade,
  consent_id uuid not null references public.doctor_patient_consents(id) on delete restrict,
  surgeries text[] not null default '{}',
  height_cm numeric(5,2) check (height_cm is null or height_cm between 30 and 260),
  weight_kg numeric(6,2) check (weight_kg is null or weight_kg between 1 and 500),
  blood_pressure_systolic integer check (blood_pressure_systolic is null or blood_pressure_systolic between 40 and 300),
  blood_pressure_diastolic integer check (blood_pressure_diastolic is null or blood_pressure_diastolic between 20 and 200),
  updated_at timestamptz not null default now()
);

alter table public.doctor_patient_consents enable row level security;
alter table public.doctor_availability_slots enable row level security;
alter table public.doctor_leave_days enable row level security;
alter table public.doctor_appointments enable row level security;
alter table public.doctor_consultations enable row level security;
alter table public.doctor_private_notes enable row level security;
alter table public.doctor_lab_requests enable row level security;
alter table public.doctor_prescription_templates enable row level security;
alter table public.doctor_prescription_dispatches enable row level security;
alter table public.doctor_patient_clinical_summaries enable row level security;

revoke all on public.doctor_patient_consents, public.doctor_availability_slots,
  public.doctor_leave_days, public.doctor_appointments, public.doctor_consultations,
  public.doctor_private_notes, public.doctor_lab_requests, public.doctor_prescription_templates,
  public.doctor_prescription_dispatches, public.doctor_patient_clinical_summaries
  from public, anon, authenticated;
grant all on public.doctor_patient_consents, public.doctor_availability_slots,
  public.doctor_leave_days, public.doctor_appointments, public.doctor_consultations,
  public.doctor_private_notes, public.doctor_lab_requests, public.doctor_prescription_templates,
  public.doctor_prescription_dispatches, public.doctor_patient_clinical_summaries
  to service_role;

create or replace function public.create_doctor_patient_consent(
  p_code_hash text,
  p_doctor_code text,
  p_expires_at timestamptz,
  p_purpose text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_patient text := auth.jwt() ->> 'sub';
  target_doctor text;
  new_consent_id uuid;
begin
  if auth.jwt() ->> 'app_role' is distinct from 'patient'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_patient and p.category = 'patient' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'يمكن للمريض النشط فقط إصدار إذن مساحة الطبيب';
  end if;
  if p_code_hash is null or p_code_hash !~ '^[a-f0-9]{64}$'
    or p_doctor_code is null or length(trim(p_doctor_code)) not between 4 and 40
    or p_expires_at is null or p_expires_at <= now()
    or p_expires_at > now() + interval '24 hours'
    or p_purpose not in ('workspace', 'consultation', 'lab_request') then
    raise exception using errcode = '22023', message = 'بيانات إذن مساحة الطبيب غير صالحة';
  end if;
  select p.user_id into target_doctor
  from public.profiles p
  where p.professional_code = upper(trim(p_doctor_code))
    and p.category = 'doctor' and p.status = 'ready';
  if target_doctor is null then
    raise exception using errcode = 'P0001', message = 'لم يُعثر على طبيب موثّق بهذا الرمز';
  end if;
  insert into public.doctor_patient_consents
    (patient_id, doctor_id, code_hash, purpose, expires_at)
  values (requesting_patient, target_doctor, p_code_hash, p_purpose, p_expires_at)
  returning id into new_consent_id;
  return new_consent_id;
end;
$$;

create or replace function public.upsert_doctor_availability_slot(
  p_slot_id uuid,
  p_starts_at timestamptz,
  p_duration_minutes integer,
  p_status text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  saved_id uuid;
begin
  if auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'إدارة الجداول متاحة للطبيب الموثّق فقط';
  end if;
  if p_starts_at is null or p_starts_at < now()
    or p_duration_minutes not in (15, 20, 30, 45, 60)
    or p_status not in ('available', 'blocked') then
    raise exception using errcode = '22023', message = 'بيانات الموعد المتاح غير صالحة';
  end if;
  if p_slot_id is null then
    insert into public.doctor_availability_slots
      (doctor_id, starts_at, ends_at, status, duration_minutes)
    values (
      requesting_doctor, p_starts_at,
      p_starts_at + make_interval(mins => p_duration_minutes),
      p_status, p_duration_minutes
    ) returning id into saved_id;
  else
    update public.doctor_availability_slots
    set starts_at = p_starts_at,
      ends_at = p_starts_at + make_interval(mins => p_duration_minutes),
      status = p_status,
      duration_minutes = p_duration_minutes,
      updated_at = now()
    where id = p_slot_id and doctor_id = requesting_doctor
    returning id into saved_id;
    if saved_id is null then
      raise exception using errcode = 'P0001', message = 'الفتحة غير موجودة';
    end if;
  end if;
  return saved_id;
end;
$$;

create or replace function public.set_doctor_leave_day(p_leave_date date, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  saved_id uuid;
begin
  if auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'إدارة أيام الإجازة متاحة للطبيب الموثّق فقط';
  end if;
  if p_leave_date is null or p_leave_date < current_date
    or coalesce(length(p_reason), 0) > 300 then
    raise exception using errcode = '22023', message = 'بيانات يوم الإجازة غير صالحة';
  end if;
  insert into public.doctor_leave_days (doctor_id, leave_date, reason)
  values (requesting_doctor, p_leave_date, coalesce(trim(p_reason), ''))
  on conflict (doctor_id, leave_date) do update
    set reason = excluded.reason
  returning id into saved_id;
  return saved_id;
end;
$$;

create or replace function public.remove_doctor_leave_day(p_leave_date date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
begin
  if auth.jwt() ->> 'app_role' is distinct from 'doctor' then
    raise exception using errcode = '42501', message = 'إدارة أيام الإجازة متاحة للطبيب الموثّق فقط';
  end if;
  delete from public.doctor_leave_days
  where doctor_id = requesting_doctor and leave_date = p_leave_date;
end;
$$;

create or replace function public.create_doctor_appointment(
  p_consent_id uuid,
  p_starts_at timestamptz,
  p_duration_minutes integer,
  p_mode text,
  p_priority text,
  p_reason text,
  p_reminder_requested boolean,
  p_external_link text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  consent_row public.doctor_patient_consents%rowtype;
  new_id uuid;
begin
  if auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'إنشاء الموعد يتطلب حساب طبيب موثّق';
  end if;
  select c.* into consent_row
  from public.doctor_patient_consents c
  where c.id = p_consent_id and c.doctor_id = requesting_doctor
    and c.revoked_at is null and c.expires_at > now();
  if consent_row.id is null then
    raise exception using errcode = '42501', message = 'إذن المريض لإنشاء الموعد غير صالح';
  end if;
  if p_starts_at is null or p_starts_at < now()
    or p_duration_minutes not in (15, 20, 30, 45, 60)
    or p_mode not in ('in_person', 'remote')
    or p_priority not in ('low', 'normal', 'high', 'urgent')
    or coalesce(length(p_reason), 0) > 500
    or (p_external_link is not null and length(trim(p_external_link)) > 500)
    or p_reminder_requested is null then
    raise exception using errcode = '22023', message = 'بيانات الموعد غير صالحة';
  end if;
  insert into public.doctor_appointments (
    doctor_id, patient_id, consent_id, starts_at, duration_minutes, mode,
    priority, status, reason, reminder_requested, external_link
  ) values (
    requesting_doctor, consent_row.patient_id, consent_row.id, p_starts_at,
    p_duration_minutes, p_mode, p_priority, 'confirmed',
    coalesce(trim(p_reason), ''), p_reminder_requested,
    nullif(trim(p_external_link), '')
  ) returning id into new_id;
  return new_id;
end;
$$;

create or replace function public.update_doctor_appointment(
  p_appointment_id uuid,
  p_status text,
  p_starts_at timestamptz,
  p_duration_minutes integer,
  p_mode text,
  p_priority text,
  p_doctor_note text,
  p_external_link text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  selected public.doctor_appointments%rowtype;
begin
  if auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'تحديث الموعد يتطلب حساب طبيب موثّق';
  end if;
  if p_status not in ('pending', 'confirmed', 'changed', 'rejected', 'canceled', 'completed', 'no_show')
    or p_mode not in ('in_person', 'remote')
    or p_priority not in ('low', 'normal', 'high', 'urgent')
    or p_duration_minutes not in (15, 20, 30, 45, 60)
    or coalesce(length(p_doctor_note), 0) > 1000 then
    raise exception using errcode = '22023', message = 'بيانات تحديث الموعد غير صالحة';
  end if;
  select a.* into selected
  from public.doctor_appointments a
  where a.id = p_appointment_id and a.doctor_id = requesting_doctor
  for update;
  if selected.id is null then
    raise exception using errcode = 'P0001', message = 'الموعد غير موجود';
  end if;
  update public.doctor_appointments
  set status = p_status,
    starts_at = coalesce(p_starts_at, starts_at),
    duration_minutes = p_duration_minutes,
    mode = p_mode,
    priority = p_priority,
    doctor_note = coalesce(trim(p_doctor_note), ''),
    external_link = nullif(trim(p_external_link), ''),
    updated_at = now()
  where id = p_appointment_id;
end;
$$;

create or replace function public.get_doctor_appointments(p_start timestamptz, p_end timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
begin
  if auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'عرض جدول المواعيد يتطلب حساب طبيب موثّق';
  end if;
  if p_start is null or p_end is null or p_start >= p_end or p_end - p_start > interval '366 days' then
    raise exception using errcode = '22023', message = 'نطاق جدول المواعيد غير صالح';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', a.id,
      'patient_id', a.patient_id,
      'patient_name', p.full_name,
      'patient_code', p.patient_code,
      'starts_at', a.starts_at,
      'duration_minutes', a.duration_minutes,
      'mode', a.mode,
      'priority', a.priority,
      'status', a.status,
      'reason', a.reason,
      'doctor_note', a.doctor_note,
      'reminder_requested', a.reminder_requested,
      'external_link', a.external_link
    ) order by a.starts_at)
    from public.doctor_appointments a
    left join public.profiles p on p.user_id = a.patient_id
    where a.doctor_id = requesting_doctor
      and a.starts_at >= p_start and a.starts_at < p_end
  ), '[]'::jsonb);
end;
$$;

create or replace function public.get_doctor_availability(p_start timestamptz, p_end timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
begin
  if auth.jwt() ->> 'app_role' is distinct from 'doctor' then
    raise exception using errcode = '42501', message = 'عرض التوافر يتطلب حساب طبيب موثّق';
  end if;
  if p_start is null or p_end is null or p_start >= p_end then
    raise exception using errcode = '22023', message = 'نطاق التوافر غير صالح';
  end if;
  return jsonb_build_object(
    'slots', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id,
        'starts_at', s.starts_at,
        'ends_at', s.ends_at,
        'status', s.status,
        'duration_minutes', s.duration_minutes
      ) order by s.starts_at)
      from public.doctor_availability_slots s
      where s.doctor_id = requesting_doctor
        and s.starts_at >= p_start and s.starts_at < p_end
    ), '[]'::jsonb),
    'leave_days', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', l.id,
        'leave_date', l.leave_date,
        'reason', l.reason
      ) order by l.leave_date)
      from public.doctor_leave_days l
      where l.doctor_id = requesting_doctor
        and l.leave_date >= p_start::date and l.leave_date < p_end::date
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.get_doctor_workspace_dashboard(p_date date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  day_start timestamptz;
  day_end timestamptz;
  today_count integer;
  pending_count integer;
  waiting_count integer;
  lab_review_count integer;
begin
  if auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'لوحة الطبيب تتطلب حساباً موثّقاً';
  end if;
  p_date := coalesce(p_date, (now() at time zone 'Africa/Algiers')::date);
  day_start := (p_date::text || ' 00:00:00 Africa/Algiers')::timestamptz;
  day_end := day_start + interval '1 day';

  select count(*) into today_count
  from public.doctor_appointments a
  where a.doctor_id = requesting_doctor
    and a.starts_at >= day_start and a.starts_at < day_end
    and a.status not in ('rejected', 'canceled');
  select count(*) into pending_count
  from public.doctor_appointments a
  where a.doctor_id = requesting_doctor
    and a.starts_at >= day_start and a.starts_at < day_end
    and a.status = 'pending';
  select count(*) into waiting_count
  from public.doctor_appointments a
  where a.doctor_id = requesting_doctor
    and a.starts_at >= day_start and a.starts_at <= now()
    and a.status = 'confirmed';
  select count(*) into lab_review_count
  from public.doctor_lab_requests r
  where r.doctor_id = requesting_doctor
    and r.status = 'received';

  return jsonb_build_object(
    'today_appointments', today_count,
    'pending_confirmations', pending_count,
    'waiting_patients', waiting_count,
    'lab_reviews', lab_review_count,
    'schedule', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id,
        'patient_id', a.patient_id,
        'patient_name', p.full_name,
        'starts_at', a.starts_at,
        'duration_minutes', a.duration_minutes,
        'mode', a.mode,
        'priority', a.priority,
        'status', a.status,
        'reason', a.reason
      ) order by a.starts_at)
      from public.doctor_appointments a
      left join public.profiles p on p.user_id = a.patient_id
      where a.doctor_id = requesting_doctor
        and a.starts_at >= day_start and a.starts_at < day_end
        and a.status not in ('rejected', 'canceled')
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.revoke_doctor_patient_consent(p_consent_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_patient text := auth.jwt() ->> 'sub';
begin
  if auth.jwt() ->> 'app_role' is distinct from 'patient' then
    raise exception using errcode = '42501', message = 'يمكن للمريض فقط إلغاء إذن مساحة الطبيب';
  end if;
  update public.doctor_patient_consents
  set revoked_at = now()
  where id = p_consent_id and patient_id = requesting_patient
    and revoked_at is null and expires_at > now();
  if not found then
    raise exception using errcode = 'P0001', message = 'الإذن غير نشط';
  end if;
end;
$$;

create or replace function public.resolve_doctor_patient_consent(p_code_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  consent_row public.doctor_patient_consents%rowtype;
  patient_profile public.profiles%rowtype;
begin
  if auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'يتطلب فتح الملف طبيباً موثّقاً';
  end if;
  if p_code_hash is null or p_code_hash !~ '^[a-f0-9]{64}$' then
    raise exception using errcode = '22023', message = 'رمز إذن المريض غير صالح';
  end if;
  select c.* into consent_row
  from public.doctor_patient_consents c
  where c.code_hash = p_code_hash
    and c.doctor_id = requesting_doctor
    and c.revoked_at is null
    and c.expires_at > now()
  for update;
  if consent_row.id is null then
    raise exception using errcode = '42501', message = 'رمز الإذن غير صالح أو منتهٍ أو ملغى';
  end if;
  update public.doctor_patient_consents set used_at = coalesce(used_at, now()) where id = consent_row.id;
  select * into patient_profile from public.profiles p where p.user_id = consent_row.patient_id;
  return jsonb_build_object(
    'consent_id', consent_row.id,
    'patient_id', consent_row.patient_id,
    'patient_name', patient_profile.full_name,
    'patient_code', patient_profile.patient_code,
    'expires_at', consent_row.expires_at
  );
end;
$$;

create or replace function public.get_doctor_patient_dossier(p_consent_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  consent_row public.doctor_patient_consents%rowtype;
  patient_profile public.profiles%rowtype;
  health_profile jsonb;
  summary jsonb;
  timeline jsonb;
begin
  if auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'عرض الملف يتطلب حساب طبيب موثّق';
  end if;
  select c.* into consent_row
  from public.doctor_patient_consents c
  where c.id = p_consent_id and c.doctor_id = requesting_doctor
    and c.revoked_at is null and c.expires_at > now();
  if consent_row.id is null then
    raise exception using errcode = '42501', message = 'الإذن بالملف غير صالح أو انتهت مده';
  end if;
  select * into patient_profile from public.profiles p where p.user_id = consent_row.patient_id;

  select jsonb_build_object(
    'blood_group', h.blood_group,
    'chronic_conditions', h.chronic_conditions,
    'allergies', h.allergies
  ) into health_profile
  from public.patient_health_profiles h
  where h.patient_id = consent_row.patient_id;
  health_profile := coalesce(health_profile, jsonb_build_object(
    'blood_group', null,
    'chronic_conditions', '[]'::jsonb,
    'allergies', '[]'::jsonb
  ));

  select jsonb_build_object(
    'surgeries', surgeries,
    'height_cm', height_cm,
    'weight_kg', weight_kg,
    'blood_pressure_systolic', blood_pressure_systolic,
    'blood_pressure_diastolic', blood_pressure_diastolic,
    'updated_at', updated_at
  ) into summary
  from public.doctor_patient_clinical_summaries s
  where s.patient_id = consent_row.patient_id;
  summary := coalesce(summary, jsonb_build_object(
    'surgeries', '[]'::jsonb,
    'height_cm', null,
    'weight_kg', null,
    'blood_pressure_systolic', null,
    'blood_pressure_diastolic', null,
    'updated_at', null
  ));

  select coalesce(jsonb_agg(
    item order by item->>'created_at' desc
  ), '[]'::jsonb)
  into timeline
  from (
    select jsonb_build_object(
      'kind', 'consultation',
      'id', c.id,
      'created_at', c.created_at,
      'diagnosis', c.diagnosis,
      'reason', c.reason,
      'treatment_plan', c.treatment_plan,
      'follow_up_date', c.follow_up_date
    ) as item
    from public.doctor_consultations c
    where c.patient_id = consent_row.patient_id
      and c.doctor_id = requesting_doctor
    union all
    select jsonb_build_object(
      'kind', 'prescription',
      'id', m.id,
      'created_at', m.created_at,
      'name', m.name,
      'dosage', m.dosage,
      'instructions', m.instructions
    )
    from public.patient_medications m
    where m.patient_id = consent_row.patient_id
      and m.source = 'doctor'
      and m.prescribed_by = requesting_doctor
    union all
    select jsonb_build_object(
      'kind', 'lab',
      'id', r.id,
      'created_at', r.created_at,
      'test_type', r.test_type,
      'tested_at', r.tested_at
    )
    from public.lab_results r
    where r.patient_id = consent_row.patient_id
      and r.visibility = 'visible'
  ) entries(item);

  return jsonb_build_object(
    'patient', jsonb_build_object(
      'patient_id', patient_profile.user_id,
      'full_name', patient_profile.full_name,
      'patient_code', patient_profile.patient_code
    ),
    'health_profile', health_profile,
    'clinical_summary', summary,
    'measurements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id,
        'kind', m.kind,
        'glucose_value', m.glucose_value,
        'glucose_unit', m.glucose_unit,
        'glucose_context', m.glucose_context,
        'systolic', m.systolic,
        'diastolic', m.diastolic,
        'pulse', m.pulse,
        'measured_at', m.measured_at
      ) order by m.measured_at desc)
      from public.patient_measurements m
      where m.patient_id = consent_row.patient_id
      limit 50
    ), '[]'::jsonb),
    'medications', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id,
        'name', m.name,
        'dosage', m.dosage,
        'instructions', m.instructions,
        'frequency_per_day', m.frequency_per_day,
        'source', m.source,
        'prescriber_name', m.prescriber_name,
        'start_date', m.start_date,
        'end_date', m.end_date,
        'is_active', m.is_active
      ) order by m.created_at desc)
      from public.patient_medications m
      where m.patient_id = consent_row.patient_id
      limit 100
    ), '[]'::jsonb),
    'lab_results', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id,
        'test_type', r.test_type,
        'tested_at', r.tested_at,
        'structured_values', r.structured_values,
        'has_file', r.file_path is not null,
        'created_at', r.created_at
      ) order by r.tested_at desc)
      from public.lab_results r
      where r.patient_id = consent_row.patient_id and r.visibility = 'visible'
      limit 100
    ), '[]'::jsonb),
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id,
        'file_name', d.file_name,
        'content_type', d.content_type,
        'byte_size', d.byte_size,
        'created_at', d.created_at
      ) order by d.created_at desc)
      from public.patient_medical_documents d
      where d.patient_id = consent_row.patient_id
      limit 100
    ), '[]'::jsonb),
    'private_notes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', n.id,
        'note', n.note,
        'created_at', n.created_at
      ) order by n.created_at desc)
      from public.doctor_private_notes n
      where n.patient_id = consent_row.patient_id and n.doctor_id = requesting_doctor
      limit 100
    ), '[]'::jsonb),
    'timeline', timeline
  );
end;
$$;

create or replace function public.save_doctor_consultation(
  p_consent_id uuid,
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
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  consent_row public.doctor_patient_consents%rowtype;
  new_consultation_id uuid;
begin
  if auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'حفظ الاستشارة يتطلب حساب طبيب موثّق';
  end if;
  select c.* into consent_row
  from public.doctor_patient_consents c
  where c.id = p_consent_id and c.doctor_id = requesting_doctor
    and c.revoked_at is null and c.expires_at > now();
  if consent_row.id is null then
    raise exception using errcode = '42501', message = 'إذن المريض للاستشارة غير صالح';
  end if;
  if p_measurements is null or jsonb_typeof(p_measurements) is distinct from 'object'
    or coalesce(length(p_reason), 0) > 1000
    or coalesce(length(p_symptoms), 0) > 2000
    or coalesce(length(p_clinical_exam), 0) > 3000
    or coalesce(length(p_diagnosis), 0) > 1000
    or coalesce(length(p_notes), 0) > 3000
    or coalesce(length(p_treatment_plan), 0) > 3000
    or coalesce(length(p_private_note), 0) > 5000
    or (p_follow_up_date is not null and p_follow_up_date < current_date)
    or (p_height_cm is not null and p_height_cm not between 30 and 260)
    or (p_weight_kg is not null and p_weight_kg not between 1 and 500)
    or (p_blood_pressure_systolic is not null and p_blood_pressure_systolic not between 40 and 300)
    or (p_blood_pressure_diastolic is not null and p_blood_pressure_diastolic not between 20 and 200) then
    raise exception using errcode = '22023', message = 'بيانات الاستشارة غير صالحة';
  end if;
  if p_appointment_id is not null and not exists (
    select 1 from public.doctor_appointments a
    where a.id = p_appointment_id and a.doctor_id = requesting_doctor
      and a.patient_id = consent_row.patient_id
  ) then
    raise exception using errcode = 'P0001', message = 'الموعد غير مرتبط بهذا المريض';
  end if;
  insert into public.doctor_consultations (
    doctor_id, patient_id, consent_id, appointment_id, reason, symptoms, measurements,
    clinical_exam, diagnosis, notes, treatment_plan, soap_subjective, soap_objective,
    soap_assessment, soap_plan, follow_up_date
  ) values (
    requesting_doctor, consent_row.patient_id, consent_row.id, p_appointment_id,
    coalesce(trim(p_reason), ''), coalesce(trim(p_symptoms), ''), p_measurements,
    coalesce(trim(p_clinical_exam), ''), coalesce(trim(p_diagnosis), ''),
    coalesce(trim(p_notes), ''), coalesce(trim(p_treatment_plan), ''),
    coalesce(trim(p_soap_subjective), ''), coalesce(trim(p_soap_objective), ''),
    coalesce(trim(p_soap_assessment), ''), coalesce(trim(p_soap_plan), ''),
    p_follow_up_date
  ) returning id into new_consultation_id;

  if coalesce(length(trim(p_private_note)), 0) > 0 then
    insert into public.doctor_private_notes (doctor_id, patient_id, consent_id, note)
    values (requesting_doctor, consent_row.patient_id, consent_row.id, trim(p_private_note));
  end if;

  insert into public.doctor_patient_clinical_summaries (
    patient_id, doctor_id, consent_id, surgeries, height_cm, weight_kg,
    blood_pressure_systolic, blood_pressure_diastolic, updated_at
  ) values (
    consent_row.patient_id, requesting_doctor, consent_row.id,
    coalesce(p_surgeries, '{}'::text[]), p_height_cm, p_weight_kg,
    p_blood_pressure_systolic, p_blood_pressure_diastolic, now()
  )
  on conflict (patient_id) do update set
    doctor_id = requesting_doctor,
    consent_id = consent_row.id,
    surgeries = case when coalesce(cardinality(p_surgeries), 0) > 0 then p_surgeries else public.doctor_patient_clinical_summaries.surgeries end,
    height_cm = coalesce(p_height_cm, public.doctor_patient_clinical_summaries.height_cm),
    weight_kg = coalesce(p_weight_kg, public.doctor_patient_clinical_summaries.weight_kg),
    blood_pressure_systolic = coalesce(p_blood_pressure_systolic, public.doctor_patient_clinical_summaries.blood_pressure_systolic),
    blood_pressure_diastolic = coalesce(p_blood_pressure_diastolic, public.doctor_patient_clinical_summaries.blood_pressure_diastolic),
    updated_at = now();
  return new_consultation_id;
end;
$$;

create or replace function public.create_doctor_prescription_batch(
  p_authorization_hash text,
  p_medications jsonb,
  p_pharmacy_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  authorization_row public.prescription_authorizations%rowtype;
  doctor_name text;
  medication record;
  medication_ids uuid[] := '{}';
  new_medication_id uuid;
  dispatch_id uuid;
begin
  if auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'إضافة الوصفة تتطلب حساب طبيب موثّق';
  end if;
  if p_authorization_hash is null or p_authorization_hash !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_medications) is distinct from 'array'
    or jsonb_array_length(p_medications) not between 1 and 20 then
    raise exception using errcode = '22023', message = 'بيانات الوصفة المتعددة غير صالحة';
  end if;
  if exists (
    select 1
    from jsonb_to_recordset(p_medications) as med(
      name text, dosage text, instructions text, frequency_per_day integer,
      start_date date, end_date date, route text
    )
    where med.name is null or length(trim(med.name)) not between 1 and 120
      or med.dosage is null or length(trim(med.dosage)) not between 1 and 120
      or coalesce(length(med.instructions), 0) > 1000
      or med.frequency_per_day not between 1 and 12
      or med.start_date is null
      or (med.end_date is not null and med.end_date < med.start_date)
      or med.start_date > current_date + 365
      or coalesce(length(med.route), 0) > 80
  ) then
    raise exception using errcode = '22023', message = 'تحقق من أسماء الأدوية والجرعات والتواريخ والمسار';
  end if;
  select a.* into authorization_row
  from public.prescription_authorizations a
  where a.code_hash = p_authorization_hash
    and a.doctor_id = requesting_doctor
    and a.used_at is null
    and a.revoked_at is null
    and a.expires_at > now()
  for update;
  if authorization_row.id is null then
    raise exception using errcode = '42501', message = 'رمز الإذن غير صالح أو منتهٍ أو ملغى';
  end if;
  if p_pharmacy_id is not null and not exists (
    select 1 from public.profiles p
    where p.user_id = p_pharmacy_id
      and p.category = 'pharmacy'
      and p.status = 'ready'
      and p.directory_visible
  ) then
    raise exception using errcode = 'P0001', message = 'الصيدلية المختارة غير منشورة أو غير معتمدة';
  end if;
  select p.full_name into doctor_name
  from public.profiles p
  where p.user_id = requesting_doctor
    and p.category = 'doctor'
    and p.status = 'ready';

  update public.prescription_authorizations
  set used_at = now()
  where id = authorization_row.id;

  for medication in
    select *
    from jsonb_to_recordset(p_medications) as med(
      name text, dosage text, instructions text, frequency_per_day integer,
      start_date date, end_date date, route text
    )
  loop
    insert into public.patient_medications (
      patient_id, name, dosage, instructions, frequency_per_day, source,
      prescribed_by, prescriber_name, start_date, end_date
    ) values (
      authorization_row.patient_id, trim(medication.name), trim(medication.dosage),
      trim(concat_ws(' | ', nullif(trim(medication.route), ''), nullif(trim(medication.instructions), ''))),
      medication.frequency_per_day, 'doctor', requesting_doctor, doctor_name,
      medication.start_date, medication.end_date
    ) returning id into new_medication_id;
    medication_ids := array_append(medication_ids, new_medication_id);
  end loop;

  insert into public.prescription_consent_events
    (authorization_id, patient_id, doctor_name, event, expires_at)
  values (
    authorization_row.id, authorization_row.patient_id, doctor_name,
    'redeemed', authorization_row.expires_at
  );

  if p_pharmacy_id is not null then
    insert into public.doctor_prescription_dispatches (
      doctor_id, patient_id, pharmacy_id, medication_ids, status
    ) values (
      requesting_doctor, authorization_row.patient_id, p_pharmacy_id,
      medication_ids, 'sent'
    ) returning id into dispatch_id;
  end if;

  return jsonb_build_object(
    'medication_ids', to_jsonb(medication_ids),
    'dispatch_id', dispatch_id,
    'patient_id', authorization_row.patient_id
  );
end;
$$;

create or replace function public.save_doctor_prescription_template(
  p_template_id uuid,
  p_name text,
  p_medications jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  saved_id uuid;
begin
  if auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'قوالب الوصفات متاحة للطبيب الموثّق فقط';
  end if;
  if p_name is null or length(trim(p_name)) not between 1 and 120
    or jsonb_typeof(p_medications) is distinct from 'array'
    or jsonb_array_length(p_medications) not between 1 and 20 then
    raise exception using errcode = '22023', message = 'بيانات قالب الوصفة غير صالحة';
  end if;
  if p_template_id is null then
    insert into public.doctor_prescription_templates (doctor_id, name, medications)
    values (requesting_doctor, trim(p_name), p_medications)
    returning id into saved_id;
  else
    update public.doctor_prescription_templates
    set name = trim(p_name), medications = p_medications, updated_at = now()
    where id = p_template_id and doctor_id = requesting_doctor
    returning id into saved_id;
    if saved_id is null then
      raise exception using errcode = 'P0001', message = 'القالب غير موجود';
    end if;
  end if;
  return saved_id;
end;
$$;

create or replace function public.get_doctor_prescription_templates()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
begin
  if auth.jwt() ->> 'app_role' is distinct from 'doctor' then
    raise exception using errcode = '42501', message = 'قوالب الوصفات متاحة للطبيب الموثّق فقط';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', t.id,
      'name', t.name,
      'medications', t.medications,
      'updated_at', t.updated_at
    ) order by t.updated_at desc)
    from public.doctor_prescription_templates t
    where t.doctor_id = requesting_doctor
  ), '[]'::jsonb);
end;
$$;

create or replace function public.get_doctor_workspace_pharmacies()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
begin
  if auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'اختيار الصيدليات يتطلب حساب طبيب موثّق';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.user_id,
      'name', p.full_name,
      'wilaya', p.wilaya,
      'specialty', p.specialty
    ) order by p.full_name)
    from public.profiles p
    where p.category = 'pharmacy'
      and p.status = 'ready'
      and p.directory_visible
  ), '[]'::jsonb);
end;
$$;

create or replace function public.get_doctor_workspace_labs()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
begin
  if auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'اختيار المختبرات يتطلب حساب طبيب موثّق';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.user_id,
      'name', p.full_name,
      'wilaya', p.wilaya,
      'specialty', p.specialty
    ) order by p.full_name)
    from public.profiles p
    where p.category = 'lab'
      and p.status = 'ready'
      and p.directory_visible
  ), '[]'::jsonb);
end;
$$;

create or replace function public.get_pharmacy_prescription_dispatches()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_pharmacy text := auth.jwt() ->> 'sub';
begin
  if auth.jwt() ->> 'app_role' is distinct from 'pharmacy'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_pharmacy and p.category = 'pharmacy' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'الوصفات المرسلة للصيدلية تتطلب حساباً موثّقاً';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', d.id,
      'patient_code', patient.patient_code,
      'patient_name', patient.full_name,
      'doctor_name', doctor.full_name,
      'status', d.status,
      'pharmacy_note', d.pharmacy_note,
      'medication_ids', d.medication_ids,
      'created_at', d.created_at
    ) order by d.created_at desc)
    from public.doctor_prescription_dispatches d
    join public.profiles patient on patient.user_id = d.patient_id
    join public.profiles doctor on doctor.user_id = d.doctor_id
    where d.pharmacy_id = requesting_pharmacy
    limit 100
  ), '[]'::jsonb);
end;
$$;

create or replace function public.update_pharmacy_prescription_dispatch(
  p_dispatch_id uuid,
  p_status text,
  p_note text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_pharmacy text := auth.jwt() ->> 'sub';
begin
  if auth.jwt() ->> 'app_role' is distinct from 'pharmacy'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_pharmacy and p.category = 'pharmacy' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'تحديث الوصفات للصيدلية يتطلب حساباً موثّقاً';
  end if;
  if p_status not in ('available', 'partial', 'unavailable', 'canceled')
    or coalesce(length(p_note), 0) > 1000 then
    raise exception using errcode = '22023', message = 'حالة أو ملاحظة الصيدلية غير صالحة';
  end if;
  update public.doctor_prescription_dispatches
  set status = p_status,
    pharmacy_note = coalesce(trim(p_note), ''),
    updated_at = now()
  where id = p_dispatch_id and pharmacy_id = requesting_pharmacy;
  if not found then
    raise exception using errcode = 'P0001', message = 'الإرسال غير موجود';
  end if;
end;
$$;

create or replace function public.create_doctor_lab_request(
  p_consent_id uuid,
  p_lab_id text,
  p_tests jsonb,
  p_due_date date
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  consent_row public.doctor_patient_consents%rowtype;
  new_id uuid;
begin
  if auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'طلبات التحاليل تتطلب حساب طبيب موثّق';
  end if;
  select c.* into consent_row
  from public.doctor_patient_consents c
  where c.id = p_consent_id and c.doctor_id = requesting_doctor
    and c.revoked_at is null and c.expires_at > now();
  if consent_row.id is null then
    raise exception using errcode = '42501', message = 'إذن المريض لطلب التحاليل غير صالح';
  end if;
  if p_lab_id is not null and not exists (
    select 1 from public.profiles p
    where p.user_id = p_lab_id and p.category = 'lab'
      and p.status = 'ready' and p.directory_visible
  ) then
    raise exception using errcode = 'P0001', message = 'المختبر المختار غير منشور أو غير معتمد';
  end if;
  if jsonb_typeof(p_tests) is distinct from 'array'
    or jsonb_array_length(p_tests) not between 1 and 40
    or exists (
      select 1 from jsonb_array_elements_text(p_tests) test
      where length(trim(test)) not between 1 and 120
    ) then
    raise exception using errcode = '22023', message = 'قائمة التحاليل غير صالحة';
  end if;
  insert into public.doctor_lab_requests (
    doctor_id, patient_id, consent_id, lab_id, tests, due_date
  ) values (
    requesting_doctor, consent_row.patient_id, consent_row.id,
    p_lab_id, p_tests, p_due_date
  ) returning id into new_id;
  return new_id;
end;
$$;

create or replace function public.get_doctor_lab_requests(p_consent_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  consent_row public.doctor_patient_consents%rowtype;
begin
  if auth.jwt() ->> 'app_role' is distinct from 'doctor' then
    raise exception using errcode = '42501', message = 'طلبات التحاليل للطبيب الموثّق فقط';
  end if;
  select c.* into consent_row
  from public.doctor_patient_consents c
  where c.id = p_consent_id and c.doctor_id = requesting_doctor
    and c.revoked_at is null and c.expires_at > now();
  if consent_row.id is null then
    raise exception using errcode = '42501', message = 'إذن المريض غير صالح';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id,
      'lab_id', r.lab_id,
      'lab_name', lab.full_name,
      'tests', r.tests,
      'status', r.status,
      'due_date', r.due_date,
      'result_id', r.result_id,
      'reviewed_at', r.reviewed_at,
      'created_at', r.created_at
    ) order by r.created_at desc)
    from public.doctor_lab_requests r
    left join public.profiles lab on lab.user_id = r.lab_id
    where r.patient_id = consent_row.patient_id
      and r.doctor_id = requesting_doctor
  ), '[]'::jsonb);
end;
$$;

create or replace function public.get_lab_workspace_requests()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_lab text := auth.jwt() ->> 'sub';
begin
  if auth.jwt() ->> 'app_role' is distinct from 'lab'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_lab and p.category = 'lab' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'طلبات المختبر متاحة للحساب الموثّق فقط';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id,
      'patient_id', r.patient_id,
      'patient_name', patient.full_name,
      'patient_code', patient.patient_code,
      'doctor_name', doctor.full_name,
      'tests', r.tests,
      'status', r.status,
      'due_date', r.due_date,
      'created_at', r.created_at
    ) order by r.created_at desc)
    from public.doctor_lab_requests r
    join public.profiles patient on patient.user_id = r.patient_id
    join public.profiles doctor on doctor.user_id = r.doctor_id
    where r.lab_id = requesting_lab
      and r.status in ('requested', 'received')
  ), '[]'::jsonb);
end;
$$;

create or replace function public.review_doctor_lab_request(p_request_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_account text := auth.jwt() ->> 'sub';
  requesting_role text := auth.jwt() ->> 'app_role';
begin
  if p_status not in ('received', 'reviewed', 'canceled') then
    raise exception using errcode = '22023', message = 'حالة طلب التحليل غير صالحة';
  end if;
  if requesting_role = 'lab' then
    update public.doctor_lab_requests
    set status = p_status,
      reviewed_at = case when p_status = 'received' then now() else reviewed_at end,
      updated_at = now()
    where id = p_request_id and lab_id = requesting_account;
  elsif requesting_role = 'doctor' then
    update public.doctor_lab_requests
    set status = p_status,
      reviewed_at = case when p_status = 'reviewed' then now() else reviewed_at end,
      updated_at = now()
    where id = p_request_id and doctor_id = requesting_account;
  else
    raise exception using errcode = '42501', message = 'تحديث طلب التحليل غير متاح لهذه الفئة';
  end if;
  if not found then
    raise exception using errcode = 'P0001', message = 'طلب التحليل غير موجود';
  end if;
end;
$$;

revoke all on function public.create_doctor_patient_consent(text, text, timestamptz, text),
  public.revoke_doctor_patient_consent(uuid),
  public.resolve_doctor_patient_consent(text),
  public.get_doctor_patient_dossier(uuid),
  public.save_doctor_consultation(uuid, uuid, text, text, jsonb, text, text, text, text, text, text, text, text, date, text, text[], numeric, numeric, integer, integer),
  public.upsert_doctor_availability_slot(uuid, timestamptz, integer, text),
  public.set_doctor_leave_day(date, text),
  public.remove_doctor_leave_day(date),
  public.create_doctor_appointment(uuid, timestamptz, integer, text, text, text, boolean, text),
  public.update_doctor_appointment(uuid, text, timestamptz, integer, text, text, text, text),
  public.get_doctor_appointments(timestamptz, timestamptz),
  public.get_doctor_availability(timestamptz, timestamptz),
  public.get_doctor_workspace_dashboard(date),
  public.create_doctor_prescription_batch(text, jsonb, text),
  public.save_doctor_prescription_template(uuid, text, jsonb),
  public.get_doctor_prescription_templates(),
  public.get_doctor_workspace_pharmacies(),
  public.get_doctor_workspace_labs(),
  public.get_pharmacy_prescription_dispatches(),
  public.update_pharmacy_prescription_dispatch(uuid, text, text),
  public.create_doctor_lab_request(uuid, text, jsonb, date),
  public.get_doctor_lab_requests(uuid),
  public.get_lab_workspace_requests(),
  public.review_doctor_lab_request(uuid, text)
  from public, anon;
grant execute on function public.create_doctor_patient_consent(text, text, timestamptz, text),
  public.revoke_doctor_patient_consent(uuid),
  public.resolve_doctor_patient_consent(text),
  public.get_doctor_patient_dossier(uuid),
  public.save_doctor_consultation(uuid, uuid, text, text, jsonb, text, text, text, text, text, text, text, text, date, text, text[], numeric, numeric, integer, integer),
  public.upsert_doctor_availability_slot(uuid, timestamptz, integer, text),
  public.set_doctor_leave_day(date, text),
  public.remove_doctor_leave_day(date),
  public.create_doctor_appointment(uuid, timestamptz, integer, text, text, text, boolean, text),
  public.update_doctor_appointment(uuid, text, timestamptz, integer, text, text, text, text),
  public.get_doctor_appointments(timestamptz, timestamptz),
  public.get_doctor_availability(timestamptz, timestamptz),
  public.get_doctor_workspace_dashboard(date),
  public.create_doctor_prescription_batch(text, jsonb, text),
  public.save_doctor_prescription_template(uuid, text, jsonb),
  public.get_doctor_prescription_templates(),
  public.get_doctor_workspace_pharmacies(),
  public.get_doctor_workspace_labs(),
  public.get_pharmacy_prescription_dispatches(),
  public.update_pharmacy_prescription_dispatch(uuid, text, text),
  public.create_doctor_lab_request(uuid, text, jsonb, date),
  public.get_doctor_lab_requests(uuid),
  public.get_lab_workspace_requests(),
  public.review_doctor_lab_request(uuid, text)
  to authenticated;
