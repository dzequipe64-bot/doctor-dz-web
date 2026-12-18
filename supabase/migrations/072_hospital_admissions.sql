-- Hospital admissions (Phase 2b of the hospital portal): admit a patient to a bed, transfer, discharge.
-- Service-role only like every facility table. Admitting marks the bed occupied, discharge marks it cleaning.

create table public.hospital_admissions (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  patient_name text not null check (length(trim(patient_name)) between 2 and 120),
  birth_date date check (birth_date is null or birth_date between date '1900-01-01' and date '2100-01-01'),
  sex text not null default '' check (sex in ('', 'male', 'female')),
  phone text not null default '' check (length(phone) <= 32),
  reason text not null default '' check (length(reason) <= 500),
  diagnosis text not null default '' check (length(diagnosis) <= 500),
  attending_doctor text not null default '' check (length(attending_doctor) <= 120),
  bed_id uuid references public.hospital_beds(id) on delete set null,
  bed_label text not null default '' check (length(bed_label) <= 200),
  status text not null default 'admitted' check (status in ('admitted', 'discharged')),
  admitted_at timestamptz not null default now(),
  discharged_at timestamptz,
  discharge_summary text not null default '' check (length(discharge_summary) <= 2000),
  created_by text not null,
  created_at timestamptz not null default now(),
  check ((status = 'discharged') = (discharged_at is not null))
);
create unique index hospital_admissions_one_per_bed on public.hospital_admissions (bed_id) where status = 'admitted';
create index hospital_admissions_facility_idx on public.hospital_admissions (facility_id, status, admitted_at desc);

alter table public.hospital_admissions enable row level security;
revoke all on public.hospital_admissions from public, anon, authenticated;
grant all on public.hospital_admissions to service_role;

-- Same checks as hospital_context plus the roles allowed to handle admissions.
create or replace function public.hospital_admission_context(p_actor_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_context(p_actor_id, false);
  actor jsonb := public.facility_resolve_actor(p_actor_id);
begin
  return context || jsonb_build_object('can_admit',
    (actor->>'is_owner')::boolean
    or actor->>'role' in ('general_director', 'technical_director', 'administrator', 'department_head', 'doctor', 'nurse', 'medical_secretary'));
end;
$$;

create or replace function public.hospital_bed_label(p_bed_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select w.name || ' / ' || r.name || ' / ' || b.label
  from public.hospital_beds b
  join public.hospital_rooms r on r.id = b.room_id
  join public.hospital_wards w on w.id = r.ward_id
  where b.id = p_bed_id;
$$;

-- Moves a free bed to occupied for an admission; raises CL008 if it is not free or not active.
create or replace function public.hospital_take_bed(p_facility uuid, p_bed_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  free_bed uuid;
begin
  select b.id into free_bed
  from public.hospital_beds b
  join public.hospital_rooms r on r.id = b.room_id and r.status = 'active'
  join public.hospital_wards w on w.id = r.ward_id and w.status = 'active'
  where b.id = p_bed_id and b.facility_id = p_facility and b.status = 'available'
  for update of b;
  if free_bed is null then
    raise exception using errcode = 'CL008', message = 'The bed is not available';
  end if;
  update public.hospital_beds set status = 'occupied', status_changed_at = now() where id = free_bed;
  return public.hospital_bed_label(free_bed);
end;
$$;

create or replace function public.hospital_list_admissions(p_actor_id text, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_admission_context(p_actor_id);
begin
  if p_status not in ('admitted', 'discharged') then
    raise exception using errcode = '22023', message = 'Invalid status';
  end if;
  return jsonb_build_object('can_admit', context->'can_admit', 'items', coalesce((
    select jsonb_agg(to_jsonb(x) order by x.sort_at desc) from (
      select a.id, a.patient_name, a.birth_date, a.sex, a.phone, a.reason, a.diagnosis, a.attending_doctor,
        a.bed_id, a.bed_label, a.status, a.admitted_at, a.discharged_at, a.discharge_summary,
        coalesce(a.discharged_at, a.admitted_at) as sort_at
      from public.hospital_admissions a
      where a.facility_id = (context->>'facility_id')::uuid and a.status = p_status
      order by coalesce(a.discharged_at, a.admitted_at) desc limit 200
    ) x), '[]'::jsonb));
end;
$$;

create or replace function public.hospital_admit(p_actor_id text, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_admission_context(p_actor_id);
  facility uuid := (context->>'facility_id')::uuid;
  label text := '';
  new_id uuid;
  bed uuid := nullif(p_data->>'bed_id', '')::uuid;
begin
  if not (context->>'can_admit')::boolean then
    raise exception using errcode = '42501', message = 'Admissions are not permitted';
  end if;
  if length(trim(coalesce(p_data->>'patient_name', ''))) < 2 then
    raise exception using errcode = '22023', message = 'Patient name is required';
  end if;
  if (select count(*) from public.hospital_admissions where facility_id = facility and created_at > now() - interval '1 hour') >= 200 then
    raise exception using errcode = '54000', message = 'Too many admissions';
  end if;
  if bed is not null then
    label := public.hospital_take_bed(facility, bed);
  end if;
  insert into public.hospital_admissions (facility_id, patient_name, birth_date, sex, phone, reason, diagnosis,
    attending_doctor, bed_id, bed_label, created_by)
  values (facility, trim(p_data->>'patient_name'), nullif(p_data->>'birth_date', '')::date,
    coalesce(p_data->>'sex', ''), left(coalesce(trim(p_data->>'phone'), ''), 32),
    left(coalesce(trim(p_data->>'reason'), ''), 500), left(coalesce(trim(p_data->>'diagnosis'), ''), 500),
    left(coalesce(trim(p_data->>'attending_doctor'), ''), 120), bed, label, p_actor_id)
  returning id into new_id;
  return new_id;
end;
$$;

create or replace function public.hospital_transfer_admission(p_actor_id text, p_id uuid, p_bed_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_admission_context(p_actor_id);
  facility uuid := (context->>'facility_id')::uuid;
  admission public.hospital_admissions%rowtype;
  label text;
begin
  if not (context->>'can_admit')::boolean then
    raise exception using errcode = '42501', message = 'Admissions are not permitted';
  end if;
  select * into admission from public.hospital_admissions
  where id = p_id and facility_id = facility and status = 'admitted' for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Admission not found';
  end if;
  if p_bed_id is null then
    raise exception using errcode = '22023', message = 'A bed is required';
  end if;
  label := public.hospital_take_bed(facility, p_bed_id);
  if admission.bed_id is not null then
    update public.hospital_beds set status = 'cleaning', status_changed_at = now() where id = admission.bed_id;
  end if;
  update public.hospital_admissions set bed_id = p_bed_id, bed_label = label where id = p_id;
end;
$$;

create or replace function public.hospital_discharge_admission(p_actor_id text, p_id uuid, p_summary text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_admission_context(p_actor_id);
  facility uuid := (context->>'facility_id')::uuid;
  admission public.hospital_admissions%rowtype;
begin
  if not (context->>'can_admit')::boolean then
    raise exception using errcode = '42501', message = 'Admissions are not permitted';
  end if;
  select * into admission from public.hospital_admissions
  where id = p_id and facility_id = facility and status = 'admitted' for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Admission not found';
  end if;
  update public.hospital_admissions set status = 'discharged', discharged_at = now(),
    discharge_summary = left(coalesce(trim(p_summary), ''), 2000) where id = p_id;
  if admission.bed_id is not null then
    update public.hospital_beds set status = 'cleaning', status_changed_at = now() where id = admission.bed_id;
  end if;
end;
$$;

-- A bed holding an admitted patient cannot be flipped by hand.
create or replace function public.hospital_set_bed_status(p_actor_id text, p_bed_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_context(p_actor_id, false);
begin
  if not (context->>'can_update_status')::boolean then
    raise exception using errcode = '42501', message = 'Bed status updates are not permitted';
  end if;
  if p_status not in ('available', 'occupied', 'cleaning', 'maintenance', 'out_of_service') then
    raise exception using errcode = '22023', message = 'Invalid bed status';
  end if;
  if exists (select 1 from public.hospital_admissions where bed_id = p_bed_id and status = 'admitted') then
    raise exception using errcode = 'CL009', message = 'The bed holds an admitted patient';
  end if;
  update public.hospital_beds set status = p_status, status_changed_at = now()
  where id = p_bed_id and facility_id = (context->>'facility_id')::uuid;
  if not found then
    raise exception using errcode = 'P0002', message = 'Bed not found';
  end if;
end;
$$;

revoke all on function public.hospital_admission_context(text), public.hospital_bed_label(uuid),
  public.hospital_take_bed(uuid, uuid), public.hospital_list_admissions(text, text),
  public.hospital_admit(text, jsonb), public.hospital_transfer_admission(text, uuid, uuid),
  public.hospital_discharge_admission(text, uuid, text), public.hospital_set_bed_status(text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.hospital_admission_context(text), public.hospital_bed_label(uuid),
  public.hospital_take_bed(uuid, uuid), public.hospital_list_admissions(text, text),
  public.hospital_admit(text, jsonb), public.hospital_transfer_admission(text, uuid, uuid),
  public.hospital_discharge_admission(text, uuid, text), public.hospital_set_bed_status(text, uuid, text)
  to service_role;
