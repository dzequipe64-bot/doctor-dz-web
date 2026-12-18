-- Phase 6a: clinic departments and the doctors linked to a clinic.
-- A doctor is a facility_members row (created only by accepting an invitation); no account is duplicated.
-- Tables are service-role only, like every facility table.

create table public.clinic_departments (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  name text not null check (length(name) between 2 and 100),
  description text not null default '' check (length(description) <= 500),
  working_hours text not null default '' check (length(working_hours) <= 300),
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now()
);
create unique index clinic_departments_name_idx on public.clinic_departments (facility_id, lower(name));

create table public.clinic_doctor_profiles (
  member_id uuid primary key references public.facility_members(id) on delete cascade,
  department_id uuid references public.clinic_departments(id) on delete set null,
  specialty text not null default '' check (length(specialty) <= 100),
  consultation_minutes integer not null default 30 check (consultation_minutes in (15, 20, 30, 45, 60)),
  updated_at timestamptz not null default now()
);

create table public.clinic_doctor_schedules (
  member_id uuid not null references public.facility_members(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  starts_at time not null,
  ends_at time not null,
  primary key (member_id, weekday),
  check (ends_at > starts_at)
);

alter table public.clinic_departments enable row level security;
alter table public.clinic_doctor_profiles enable row level security;
alter table public.clinic_doctor_schedules enable row level security;
revoke all on public.clinic_departments, public.clinic_doctor_profiles, public.clinic_doctor_schedules
  from public, anon, authenticated;
grant all on public.clinic_departments, public.clinic_doctor_profiles, public.clinic_doctor_schedules
  to service_role;

-- Returns the acting clinic context, or raises. Writes also need an approved clinic with a running trial/subscription.
create or replace function public.clinic_context(p_actor_id text, p_write boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor jsonb;
  clinic public.healthcare_facilities%rowtype;
  manager boolean;
  active boolean;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Clinic access requires the service role';
  end if;
  actor := public.facility_resolve_actor(p_actor_id);
  if actor is null then
    raise exception using errcode = '42501', message = 'No clinic access';
  end if;
  select * into clinic from public.healthcare_facilities where id = (actor->>'facility_id')::uuid;
  if not found or clinic.facility_type <> 'clinic_private' or clinic.verification_status <> 'APPROVED' then
    raise exception using errcode = '42501', message = 'The clinic is not approved';
  end if;
  manager := (actor->>'is_owner')::boolean
    or actor->>'role' in ('general_director', 'technical_director', 'administrator');
  active := clinic.access_status = 'ACTIVE' and public.clinic_has_active_access(clinic.owner_id);
  if p_write and not manager then
    raise exception using errcode = '42501', message = 'Department management is not permitted';
  end if;
  if p_write and not active then
    raise exception using errcode = 'P0001', message = 'Trial or subscription is not active';
  end if;
  return jsonb_build_object('facility_id', clinic.id, 'can_manage', manager, 'has_access', active);
end;
$$;

create or replace function public.clinic_get_structure(p_actor_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.clinic_context(p_actor_id, false);
  clinic_id uuid := (context->>'facility_id')::uuid;
begin
  return context || jsonb_build_object(
    'departments', coalesce((
      select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'description', d.description,
        'working_hours', d.working_hours, 'status', d.status,
        'doctor_count', (select count(*) from public.clinic_doctor_profiles dp
          join public.facility_members m on m.id = dp.member_id
          where dp.department_id = d.id and m.status = 'active')) order by d.name)
      from public.clinic_departments d where d.facility_id = clinic_id
    ), '[]'::jsonb),
    'doctors', coalesce((
      select jsonb_agg(jsonb_build_object('member_id', m.id, 'name', p.full_name, 'status', m.status,
        'email', case when (context->>'can_manage')::boolean then p.email end,
        'department_id', dp.department_id, 'specialty', coalesce(dp.specialty, ''),
        'consultation_minutes', coalesce(dp.consultation_minutes, 30),
        'schedule', coalesce((
          select jsonb_agg(jsonb_build_object('weekday', s.weekday,
            'starts', to_char(s.starts_at, 'HH24:MI'), 'ends', to_char(s.ends_at, 'HH24:MI')) order by s.weekday)
          from public.clinic_doctor_schedules s where s.member_id = m.id
        ), '[]'::jsonb)) order by p.full_name)
      from public.facility_members m
      join public.profiles p on p.user_id = m.user_id
      left join public.clinic_doctor_profiles dp on dp.member_id = m.id
      where m.facility_id = clinic_id and m.role = 'doctor'
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.clinic_save_department(
  p_actor_id text, p_id uuid, p_name text, p_description text, p_working_hours text, p_active boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  clinic_id uuid := (public.clinic_context(p_actor_id, true)->>'facility_id')::uuid;
  next_status text := case when p_active then 'active' else 'inactive' end;
begin
  if p_id is null then
    if (select count(*) from public.clinic_departments where facility_id = clinic_id) >= 60 then
      raise exception using errcode = '22023', message = 'Too many departments';
    end if;
    insert into public.clinic_departments (facility_id, name, description, working_hours, status)
    values (clinic_id, trim(p_name), trim(p_description), trim(p_working_hours), next_status);
  else
    update public.clinic_departments
    set name = trim(p_name), description = trim(p_description), working_hours = trim(p_working_hours), status = next_status
    where id = p_id and facility_id = clinic_id;
    if not found then raise exception using errcode = 'P0002', message = 'Department not found'; end if;
  end if;
  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values (clinic_id, p_actor_id, 'department.saved', trim(p_name));
end;
$$;

create or replace function public.clinic_save_doctor(
  p_actor_id text, p_member_id uuid, p_department_id uuid, p_specialty text,
  p_minutes integer, p_schedule jsonb, p_active boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  clinic_id uuid := (public.clinic_context(p_actor_id, true)->>'facility_id')::uuid;
begin
  perform 1 from public.facility_members
  where id = p_member_id and facility_id = clinic_id and role = 'doctor' for update;
  if not found then raise exception using errcode = 'P0002', message = 'Doctor not found'; end if;
  if p_department_id is not null and not exists (
    select 1 from public.clinic_departments where id = p_department_id and facility_id = clinic_id
  ) then
    raise exception using errcode = 'P0002', message = 'Department not found';
  end if;
  if p_schedule is null or jsonb_typeof(p_schedule) <> 'array' or jsonb_array_length(p_schedule) > 7 then
    raise exception using errcode = '22023', message = 'Invalid schedule';
  end if;

  insert into public.clinic_doctor_profiles (member_id, department_id, specialty, consultation_minutes)
  values (p_member_id, p_department_id, trim(p_specialty), p_minutes)
  on conflict (member_id) do update
  set department_id = excluded.department_id, specialty = excluded.specialty,
      consultation_minutes = excluded.consultation_minutes, updated_at = now();

  delete from public.clinic_doctor_schedules where member_id = p_member_id;
  insert into public.clinic_doctor_schedules (member_id, weekday, starts_at, ends_at)
  select p_member_id, (item->>'weekday')::smallint, (item->>'starts')::time, (item->>'ends')::time
  from jsonb_array_elements(p_schedule) item;

  update public.facility_members set status = case when p_active then 'active' else 'disabled' end
  where id = p_member_id;
  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values (clinic_id, p_actor_id, 'doctor.saved', case when p_active then 'active' else 'disabled' end);
end;
$$;

revoke all on function public.clinic_context(text, boolean), public.clinic_get_structure(text),
  public.clinic_save_department(text, uuid, text, text, text, boolean),
  public.clinic_save_doctor(text, uuid, uuid, text, integer, jsonb, boolean)
  from public, anon, authenticated;
grant execute on function public.clinic_context(text, boolean), public.clinic_get_structure(text),
  public.clinic_save_department(text, uuid, text, text, text, boolean),
  public.clinic_save_doctor(text, uuid, uuid, text, integer, jsonb, boolean)
  to service_role;
