-- Hospital wards, rooms and beds (Phase 2a of the hospital portal).
-- Like every facility table these are service-role only; the facility-registration function
-- calls the functions below as the service role and passes the signed-in user as p_actor_id.
-- Beds carry a manual status for now; admissions will drive it in a later phase.

create table public.hospital_wards (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  name text not null check (length(trim(name)) between 2 and 100),
  kind text not null default 'general'
    check (kind in ('general', 'surgery', 'maternity', 'pediatrics', 'intensive_care', 'emergency', 'medicine', 'other')),
  description text not null default '' check (length(description) <= 500),
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now()
);
create unique index hospital_wards_name_idx on public.hospital_wards (facility_id, lower(name));

create table public.hospital_rooms (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  ward_id uuid not null references public.hospital_wards(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 60),
  floor text not null default '' check (length(floor) <= 30),
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now()
);
create unique index hospital_rooms_name_idx on public.hospital_rooms (ward_id, lower(name));

create table public.hospital_beds (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  room_id uuid not null references public.hospital_rooms(id) on delete cascade,
  label text not null check (length(trim(label)) between 1 and 40),
  status text not null default 'available'
    check (status in ('available', 'occupied', 'cleaning', 'maintenance', 'out_of_service')),
  status_changed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index hospital_beds_label_idx on public.hospital_beds (room_id, lower(label));

alter table public.hospital_wards enable row level security;
alter table public.hospital_rooms enable row level security;
alter table public.hospital_beds enable row level security;
revoke all on public.hospital_wards, public.hospital_rooms, public.hospital_beds from public, anon, authenticated;
grant all on public.hospital_wards, public.hospital_rooms, public.hospital_beds to service_role;

-- Returns the acting hospital context, or raises. 'manage' edits the structure; 'status' updates bed states.
create or replace function public.hospital_context(p_actor_id text, p_write boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor jsonb;
  hospital public.healthcare_facilities%rowtype;
  manager boolean;
  status_editor boolean;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Hospital access requires the service role';
  end if;
  actor := public.facility_resolve_actor(p_actor_id);
  if actor is null then
    raise exception using errcode = '42501', message = 'No hospital access';
  end if;
  select * into hospital from public.healthcare_facilities where id = (actor->>'facility_id')::uuid;
  if not found or hospital.facility_type not in ('hospital_private', 'hospital_public')
    or hospital.verification_status <> 'APPROVED' or hospital.access_status <> 'ACTIVE' then
    raise exception using errcode = '42501', message = 'The hospital is not approved';
  end if;
  manager := (actor->>'is_owner')::boolean
    or actor->>'role' in ('general_director', 'technical_director', 'administrator');
  status_editor := manager or actor->>'role' in ('nurse', 'department_head');
  if p_write and not manager then
    raise exception using errcode = '42501', message = 'Structure management is not permitted';
  end if;
  return jsonb_build_object('facility_id', hospital.id, 'can_manage', manager, 'can_update_status', status_editor);
end;
$$;

create or replace function public.hospital_get_structure(p_actor_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_context(p_actor_id, false);
  hospital_id uuid := (context->>'facility_id')::uuid;
begin
  return jsonb_build_object(
    'can_manage', context->'can_manage', 'can_update_status', context->'can_update_status',
    'summary', (
      select jsonb_build_object(
        'beds', count(*),
        'available', count(*) filter (where b.status = 'available'),
        'occupied', count(*) filter (where b.status = 'occupied'),
        'cleaning', count(*) filter (where b.status = 'cleaning'),
        'unavailable', count(*) filter (where b.status in ('maintenance', 'out_of_service')))
      from public.hospital_beds b
      join public.hospital_rooms r on r.id = b.room_id and r.status = 'active'
      join public.hospital_wards w on w.id = r.ward_id and w.status = 'active'
      where b.facility_id = hospital_id
    ),
    'wards', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', w.id, 'name', w.name, 'kind', w.kind, 'description', w.description, 'status', w.status,
        'rooms', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', r.id, 'name', r.name, 'floor', r.floor, 'status', r.status,
            'beds', coalesce((
              select jsonb_agg(jsonb_build_object('id', b.id, 'label', b.label, 'status', b.status) order by b.label)
              from public.hospital_beds b where b.room_id = r.id
            ), '[]'::jsonb)
          ) order by r.name)
          from public.hospital_rooms r where r.ward_id = w.id
        ), '[]'::jsonb)
      ) order by w.name)
      from public.hospital_wards w where w.facility_id = hospital_id
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.hospital_save_ward(
  p_actor_id text, p_id uuid, p_name text, p_kind text, p_description text, p_active boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  hospital_id uuid := (public.hospital_context(p_actor_id, true)->>'facility_id')::uuid;
  result_id uuid;
begin
  if p_active is null or length(trim(coalesce(p_name, ''))) < 2 then
    raise exception using errcode = '22023', message = 'Invalid ward';
  end if;
  if p_id is null then
    insert into public.hospital_wards (facility_id, name, kind, description, status)
    values (hospital_id, trim(p_name), coalesce(nullif(p_kind, ''), 'general'), coalesce(trim(p_description), ''),
      case when p_active then 'active' else 'inactive' end)
    returning id into result_id;
  else
    update public.hospital_wards set name = trim(p_name), kind = coalesce(nullif(p_kind, ''), kind),
      description = coalesce(trim(p_description), ''), status = case when p_active then 'active' else 'inactive' end
    where id = p_id and facility_id = hospital_id
    returning id into result_id;
    if result_id is null then
      raise exception using errcode = 'P0002', message = 'Ward not found';
    end if;
  end if;
  return result_id;
end;
$$;

create or replace function public.hospital_save_room(
  p_actor_id text, p_id uuid, p_ward_id uuid, p_name text, p_floor text, p_active boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  hospital_id uuid := (public.hospital_context(p_actor_id, true)->>'facility_id')::uuid;
  result_id uuid;
begin
  if p_active is null or length(trim(coalesce(p_name, ''))) < 1 then
    raise exception using errcode = '22023', message = 'Invalid room';
  end if;
  if not exists (select 1 from public.hospital_wards where id = p_ward_id and facility_id = hospital_id) then
    raise exception using errcode = 'P0002', message = 'Ward not found';
  end if;
  if p_id is null then
    insert into public.hospital_rooms (facility_id, ward_id, name, floor, status)
    values (hospital_id, p_ward_id, trim(p_name), coalesce(trim(p_floor), ''), case when p_active then 'active' else 'inactive' end)
    returning id into result_id;
  else
    update public.hospital_rooms set ward_id = p_ward_id, name = trim(p_name), floor = coalesce(trim(p_floor), ''),
      status = case when p_active then 'active' else 'inactive' end
    where id = p_id and facility_id = hospital_id
    returning id into result_id;
    if result_id is null then
      raise exception using errcode = 'P0002', message = 'Room not found';
    end if;
  end if;
  return result_id;
end;
$$;

-- Adds p_count beds named "<prefix> 1…" continuing after the highest existing number.
create or replace function public.hospital_add_beds(p_actor_id text, p_room_id uuid, p_count integer, p_prefix text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  hospital_id uuid := (public.hospital_context(p_actor_id, true)->>'facility_id')::uuid;
  prefix text := left(trim(coalesce(nullif(p_prefix, ''), 'سرير')), 30);
  start_number integer;
  total integer;
begin
  if p_count is null or p_count not between 1 and 50 then
    raise exception using errcode = '22023', message = 'Invalid bed count';
  end if;
  if not exists (select 1 from public.hospital_rooms where id = p_room_id and facility_id = hospital_id) then
    raise exception using errcode = 'P0002', message = 'Room not found';
  end if;
  select count(*) into total from public.hospital_beds where facility_id = hospital_id;
  if total + p_count > 5000 then
    raise exception using errcode = '54000', message = 'Bed limit reached';
  end if;
  select coalesce(max(nullif(regexp_replace(label, '^.* ', ''), '')::integer), 0) into start_number
  from public.hospital_beds where room_id = p_room_id and label ~ ' [0-9]+$';
  insert into public.hospital_beds (facility_id, room_id, label)
  select hospital_id, p_room_id, prefix || ' ' || (start_number + n)
  from generate_series(1, p_count) as n;
  return p_count;
end;
$$;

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
  update public.hospital_beds set status = p_status, status_changed_at = now()
  where id = p_bed_id and facility_id = (context->>'facility_id')::uuid;
  if not found then
    raise exception using errcode = 'P0002', message = 'Bed not found';
  end if;
end;
$$;

revoke all on function public.hospital_context(text, boolean), public.hospital_get_structure(text),
  public.hospital_save_ward(text, uuid, text, text, text, boolean),
  public.hospital_save_room(text, uuid, uuid, text, text, boolean),
  public.hospital_add_beds(text, uuid, integer, text),
  public.hospital_set_bed_status(text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.hospital_context(text, boolean), public.hospital_get_structure(text),
  public.hospital_save_ward(text, uuid, text, text, text, boolean),
  public.hospital_save_room(text, uuid, uuid, text, text, boolean),
  public.hospital_add_beds(text, uuid, integer, text),
  public.hospital_set_bed_status(text, uuid, text)
  to service_role;
