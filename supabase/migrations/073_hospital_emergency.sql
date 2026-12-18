-- Hospital emergency department (Phase 2c): a triage queue, from arrival to outcome.
-- Service-role only. Uses the same role gate as admissions (hospital_admission_context).

create table public.hospital_emergency_cases (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  patient_name text not null check (length(trim(patient_name)) between 2 and 120),
  age_years integer check (age_years is null or age_years between 0 and 130),
  sex text not null default '' check (sex in ('', 'male', 'female')),
  phone text not null default '' check (length(phone) <= 32),
  complaint text not null default '' check (length(complaint) <= 500),
  triage_level integer not null default 3 check (triage_level between 1 and 5),
  status text not null default 'waiting' check (status in ('waiting', 'in_care', 'closed')),
  assigned_doctor text not null default '' check (length(assigned_doctor) <= 120),
  outcome text not null default '' check (outcome in ('', 'discharged', 'admitted', 'referred', 'left')),
  note text not null default '' check (length(note) <= 1000),
  admission_id uuid references public.hospital_admissions(id) on delete set null,
  arrived_at timestamptz not null default now(),
  started_at timestamptz,
  closed_at timestamptz,
  created_by text not null,
  check ((status = 'closed') = (closed_at is not null)),
  check ((status = 'closed') = (outcome <> ''))
);
create index hospital_emergency_queue_idx on public.hospital_emergency_cases (facility_id, status, triage_level, arrived_at);

alter table public.hospital_emergency_cases enable row level security;
revoke all on public.hospital_emergency_cases from public, anon, authenticated;
grant all on public.hospital_emergency_cases to service_role;

create or replace function public.hospital_er_context(p_actor_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_admission_context(p_actor_id);
begin
  if not (context->>'can_admit')::boolean then
    raise exception using errcode = '42501', message = 'Emergency access is not permitted';
  end if;
  return context;
end;
$$;

create or replace function public.hospital_er_list(p_actor_id text, p_view text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_er_context(p_actor_id);
  facility uuid := (context->>'facility_id')::uuid;
begin
  if p_view not in ('active', 'closed') then
    raise exception using errcode = '22023', message = 'Invalid view';
  end if;
  return jsonb_build_object(
    'waiting', (select count(*) from public.hospital_emergency_cases where facility_id = facility and status = 'waiting'),
    'in_care', (select count(*) from public.hospital_emergency_cases where facility_id = facility and status = 'in_care'),
    'items', coalesce((
      select jsonb_agg(to_jsonb(x)) from (
        select id, patient_name, age_years, sex, phone, complaint, triage_level, status, assigned_doctor, outcome, note,
          arrived_at, started_at, closed_at
        from public.hospital_emergency_cases
        where facility_id = facility and ((p_view = 'active' and status <> 'closed') or (p_view = 'closed' and status = 'closed'))
        order by case when p_view = 'active' then triage_level end asc nulls last,
          case when p_view = 'active' then arrived_at end asc, closed_at desc
        limit 200
      ) x), '[]'::jsonb));
end;
$$;

create or replace function public.hospital_er_register(p_actor_id text, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_er_context(p_actor_id);
  facility uuid := (context->>'facility_id')::uuid;
  new_id uuid;
begin
  if length(trim(coalesce(p_data->>'patient_name', ''))) < 2 then
    raise exception using errcode = '22023', message = 'Patient name is required';
  end if;
  if (select count(*) from public.hospital_emergency_cases where facility_id = facility and arrived_at > now() - interval '1 hour') >= 300 then
    raise exception using errcode = '54000', message = 'Too many registrations';
  end if;
  insert into public.hospital_emergency_cases (facility_id, patient_name, age_years, sex, phone, complaint, triage_level, created_by)
  values (facility, trim(p_data->>'patient_name'), nullif(p_data->>'age_years', '')::integer, coalesce(p_data->>'sex', ''),
    left(coalesce(trim(p_data->>'phone'), ''), 32), left(coalesce(trim(p_data->>'complaint'), ''), 500),
    coalesce(nullif(p_data->>'triage_level', '')::integer, 3), p_actor_id)
  returning id into new_id;
  return new_id;
end;
$$;

-- action: triage (set level), start (begin care, optional doctor), close (outcome discharged/referred/left + note)
create or replace function public.hospital_er_update(p_actor_id text, p_id uuid, p_action text, p_level integer, p_text text, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_er_context(p_actor_id);
  facility uuid := (context->>'facility_id')::uuid;
  found_case public.hospital_emergency_cases%rowtype;
begin
  select * into found_case from public.hospital_emergency_cases
  where id = p_id and facility_id = facility and status <> 'closed' for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Case not found';
  end if;
  if p_action = 'triage' then
    if p_level is null or p_level not between 1 and 5 then
      raise exception using errcode = '22023', message = 'Invalid triage level';
    end if;
    update public.hospital_emergency_cases set triage_level = p_level where id = p_id;
  elsif p_action = 'start' then
    update public.hospital_emergency_cases set status = 'in_care', started_at = coalesce(started_at, now()),
      assigned_doctor = left(coalesce(trim(p_text), ''), 120) where id = p_id;
  elsif p_action = 'close' then
    if p_text not in ('discharged', 'referred', 'left') then
      raise exception using errcode = '22023', message = 'Invalid outcome';
    end if;
    update public.hospital_emergency_cases set status = 'closed', outcome = p_text, closed_at = now(),
      note = left(coalesce(trim(p_note), ''), 1000) where id = p_id;
  else
    raise exception using errcode = '22023', message = 'Invalid action';
  end if;
end;
$$;

-- Turns an emergency case into a hospital admission (optionally on a free bed) and closes the case.
create or replace function public.hospital_er_admit(p_actor_id text, p_id uuid, p_bed_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_er_context(p_actor_id);
  facility uuid := (context->>'facility_id')::uuid;
  found_case public.hospital_emergency_cases%rowtype;
  new_admission uuid;
begin
  select * into found_case from public.hospital_emergency_cases
  where id = p_id and facility_id = facility and status <> 'closed' for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Case not found';
  end if;
  new_admission := public.hospital_admit(p_actor_id, jsonb_build_object(
    'patient_name', found_case.patient_name, 'sex', found_case.sex, 'phone', found_case.phone,
    'reason', found_case.complaint, 'attending_doctor', found_case.assigned_doctor,
    'bed_id', coalesce(p_bed_id::text, '')));
  update public.hospital_emergency_cases set status = 'closed', outcome = 'admitted', closed_at = now(), admission_id = new_admission
  where id = p_id;
  return new_admission;
end;
$$;

revoke all on function public.hospital_er_context(text), public.hospital_er_list(text, text), public.hospital_er_register(text, jsonb),
  public.hospital_er_update(text, uuid, text, integer, text, text), public.hospital_er_admit(text, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.hospital_er_context(text), public.hospital_er_list(text, text), public.hospital_er_register(text, jsonb),
  public.hospital_er_update(text, uuid, text, integer, text, text), public.hospital_er_admit(text, uuid, uuid)
  to service_role;
