-- Hospital operating theatres (Phase 2d): theatres and a surgery schedule without overlaps per theatre.
-- Service-role only. Scheduling uses the admissions role gate; theatres are managed by hospital managers.

create table public.hospital_theatres (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 80),
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now()
);
create unique index hospital_theatres_name_idx on public.hospital_theatres (facility_id, lower(name));

create table public.hospital_surgeries (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  theatre_id uuid not null references public.hospital_theatres(id) on delete cascade,
  admission_id uuid references public.hospital_admissions(id) on delete set null,
  patient_name text not null check (length(trim(patient_name)) between 2 and 120),
  procedure_name text not null check (length(trim(procedure_name)) between 2 and 200),
  surgeon text not null default '' check (length(surgeon) <= 120),
  anesthetist text not null default '' check (length(anesthetist) <= 120),
  scheduled_start timestamptz not null,
  duration_minutes integer not null check (duration_minutes between 15 and 720),
  status text not null default 'scheduled' check (status in ('scheduled', 'in_progress', 'completed', 'canceled')),
  note text not null default '' check (length(note) <= 1000),
  started_at timestamptz,
  ended_at timestamptz,
  created_by text not null,
  created_at timestamptz not null default now()
);
create index hospital_surgeries_theatre_idx on public.hospital_surgeries (theatre_id, scheduled_start);
create index hospital_surgeries_facility_idx on public.hospital_surgeries (facility_id, status, scheduled_start);

alter table public.hospital_theatres enable row level security;
alter table public.hospital_surgeries enable row level security;
revoke all on public.hospital_theatres, public.hospital_surgeries from public, anon, authenticated;
grant all on public.hospital_theatres, public.hospital_surgeries to service_role;

create or replace function public.hospital_or_list(p_actor_id text, p_view text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_admission_context(p_actor_id);
  facility uuid := (context->>'facility_id')::uuid;
begin
  if p_view not in ('upcoming', 'done') then
    raise exception using errcode = '22023', message = 'Invalid view';
  end if;
  return jsonb_build_object(
    'can_manage', context->'can_manage', 'can_schedule', context->'can_admit',
    'theatres', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'status', t.status) order by t.name)
      from public.hospital_theatres t where t.facility_id = facility), '[]'::jsonb),
    'surgeries', coalesce((
      select jsonb_agg(to_jsonb(x)) from (
        select s.id, s.theatre_id, t.name as theatre_name, s.patient_name, s.procedure_name, s.surgeon, s.anesthetist,
          s.scheduled_start, s.duration_minutes, s.status, s.note, s.started_at, s.ended_at
        from public.hospital_surgeries s join public.hospital_theatres t on t.id = s.theatre_id
        where s.facility_id = facility
          and ((p_view = 'upcoming' and s.status in ('scheduled', 'in_progress')) or (p_view = 'done' and s.status in ('completed', 'canceled')))
        order by case when p_view = 'upcoming' then s.scheduled_start end asc, s.scheduled_start desc
        limit 200
      ) x), '[]'::jsonb));
end;
$$;

create or replace function public.hospital_or_save_theatre(p_actor_id text, p_id uuid, p_name text, p_active boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  facility uuid := (public.hospital_context(p_actor_id, true)->>'facility_id')::uuid;
  result_id uuid;
begin
  if p_active is null or length(trim(coalesce(p_name, ''))) < 1 then
    raise exception using errcode = '22023', message = 'Invalid theatre';
  end if;
  if p_id is null then
    insert into public.hospital_theatres (facility_id, name, status)
    values (facility, trim(p_name), case when p_active then 'active' else 'inactive' end) returning id into result_id;
  else
    update public.hospital_theatres set name = trim(p_name), status = case when p_active then 'active' else 'inactive' end
    where id = p_id and facility_id = facility returning id into result_id;
    if result_id is null then
      raise exception using errcode = 'P0002', message = 'Theatre not found';
    end if;
  end if;
  return result_id;
end;
$$;

create or replace function public.hospital_or_schedule(p_actor_id text, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_admission_context(p_actor_id);
  facility uuid := (context->>'facility_id')::uuid;
  theatre uuid := nullif(p_data->>'theatre_id', '')::uuid;
  admission uuid := nullif(p_data->>'admission_id', '')::uuid;
  patient text := trim(coalesce(p_data->>'patient_name', ''));
  starts timestamptz := (p_data->>'scheduled_start')::timestamptz;
  minutes integer := (p_data->>'duration_minutes')::integer;
  new_id uuid;
begin
  if not (context->>'can_admit')::boolean then
    raise exception using errcode = '42501', message = 'Scheduling is not permitted';
  end if;
  if not exists (select 1 from public.hospital_theatres where id = theatre and facility_id = facility and status = 'active') then
    raise exception using errcode = 'P0002', message = 'Theatre not found';
  end if;
  if admission is not null then
    select patient_name into patient from public.hospital_admissions where id = admission and facility_id = facility;
    if patient is null then
      raise exception using errcode = 'P0002', message = 'Admission not found';
    end if;
  end if;
  if length(patient) < 2 or length(trim(coalesce(p_data->>'procedure_name', ''))) < 2 or starts is null
    or minutes is null or minutes not between 15 and 720 or starts < now() - interval '1 day' then
    raise exception using errcode = '22023', message = 'Invalid surgery';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(theatre::text, 0));
  if exists (
    select 1 from public.hospital_surgeries s
    where s.theatre_id = theatre and s.status in ('scheduled', 'in_progress')
      and s.scheduled_start < starts + make_interval(mins => minutes)
      and starts < s.scheduled_start + make_interval(mins => s.duration_minutes)
  ) then
    raise exception using errcode = '23P01', message = 'The theatre is busy at that time';
  end if;
  insert into public.hospital_surgeries (facility_id, theatre_id, admission_id, patient_name, procedure_name, surgeon, anesthetist,
    scheduled_start, duration_minutes, note, created_by)
  values (facility, theatre, admission, patient, left(trim(p_data->>'procedure_name'), 200),
    left(coalesce(trim(p_data->>'surgeon'), ''), 120), left(coalesce(trim(p_data->>'anesthetist'), ''), 120),
    starts, minutes, left(coalesce(trim(p_data->>'note'), ''), 1000), p_actor_id)
  returning id into new_id;
  return new_id;
end;
$$;

-- status: start (scheduled -> in_progress), finish (in_progress -> completed), cancel (scheduled/in_progress -> canceled)
create or replace function public.hospital_or_set_status(p_actor_id text, p_id uuid, p_action text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_admission_context(p_actor_id);
  facility uuid := (context->>'facility_id')::uuid;
  current_status text;
begin
  if not (context->>'can_admit')::boolean then
    raise exception using errcode = '42501', message = 'Scheduling is not permitted';
  end if;
  select status into current_status from public.hospital_surgeries where id = p_id and facility_id = facility for update;
  if current_status is null then
    raise exception using errcode = 'P0002', message = 'Surgery not found';
  end if;
  if p_action = 'start' and current_status = 'scheduled' then
    update public.hospital_surgeries set status = 'in_progress', started_at = now() where id = p_id;
  elsif p_action = 'finish' and current_status = 'in_progress' then
    update public.hospital_surgeries set status = 'completed', ended_at = now() where id = p_id;
  elsif p_action = 'cancel' and current_status in ('scheduled', 'in_progress') then
    update public.hospital_surgeries set status = 'canceled', ended_at = now() where id = p_id;
  else
    raise exception using errcode = '22023', message = 'Invalid transition';
  end if;
end;
$$;

revoke all on function public.hospital_or_list(text, text), public.hospital_or_save_theatre(text, uuid, text, boolean),
  public.hospital_or_schedule(text, jsonb), public.hospital_or_set_status(text, uuid, text) from public, anon, authenticated;
grant execute on function public.hospital_or_list(text, text), public.hospital_or_save_theatre(text, uuid, text, boolean),
  public.hospital_or_schedule(text, jsonb), public.hospital_or_set_status(text, uuid, text) to service_role;
