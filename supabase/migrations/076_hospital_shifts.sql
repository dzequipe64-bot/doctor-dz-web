-- Hospital shifts and on-call roster (Phase 2f). Managers assign active staff members to a day and shift kind;
-- every hospital staff member can read the roster. Service-role only like every facility table.

create table public.hospital_shifts (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  member_id uuid not null references public.facility_members(id) on delete cascade,
  shift_date date not null,
  kind text not null check (kind in ('morning', 'evening', 'night', 'oncall')),
  place text not null default '' check (length(place) <= 80),
  note text not null default '' check (length(note) <= 300),
  created_by text not null,
  created_at timestamptz not null default now(),
  unique (member_id, shift_date, kind)
);
create index hospital_shifts_day_idx on public.hospital_shifts (facility_id, shift_date);

alter table public.hospital_shifts enable row level security;
revoke all on public.hospital_shifts from public, anon, authenticated;
grant all on public.hospital_shifts to service_role;

create or replace function public.hospital_roster(p_actor_id text, p_from date, p_days integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_context(p_actor_id, false);
  facility uuid := (context->>'facility_id')::uuid;
  mine uuid;
begin
  if p_from is null or p_days is null or p_days not between 1 and 14 then
    raise exception using errcode = '22023', message = 'Invalid range';
  end if;
  select id into mine from public.facility_members where facility_id = facility and user_id = p_actor_id and status = 'active';
  return jsonb_build_object(
    'can_manage', context->'can_manage', 'my_member_id', mine,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'name', p.full_name, 'role', m.role) order by p.full_name)
      from public.facility_members m join public.profiles p on p.user_id = m.user_id
      where m.facility_id = facility and m.status = 'active' and m.role <> 'institution_owner'), '[]'::jsonb),
    'shifts', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'member_id', s.member_id, 'name', p.full_name, 'role', m.role,
        'date', s.shift_date, 'kind', s.kind, 'place', s.place, 'note', s.note) order by s.shift_date, s.kind, p.full_name)
      from public.hospital_shifts s
      join public.facility_members m on m.id = s.member_id
      join public.profiles p on p.user_id = m.user_id
      where s.facility_id = facility and s.shift_date >= p_from and s.shift_date < p_from + p_days), '[]'::jsonb));
end;
$$;

create or replace function public.hospital_shift_save(p_actor_id text, p_member_id uuid, p_date date, p_kind text, p_place text, p_note text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  facility uuid := (public.hospital_context(p_actor_id, true)->>'facility_id')::uuid;
  new_id uuid;
begin
  if p_kind not in ('morning', 'evening', 'night', 'oncall') or p_date is null
    or p_date < current_date - 1 or p_date > current_date + 180 then
    raise exception using errcode = '22023', message = 'Invalid shift';
  end if;
  if not exists (select 1 from public.facility_members where id = p_member_id and facility_id = facility and status = 'active') then
    raise exception using errcode = 'P0002', message = 'Member not found';
  end if;
  if (select count(*) from public.hospital_shifts where facility_id = facility and created_at > now() - interval '1 hour') >= 500 then
    raise exception using errcode = '54000', message = 'Too many shifts';
  end if;
  insert into public.hospital_shifts (facility_id, member_id, shift_date, kind, place, note, created_by)
  values (facility, p_member_id, p_date, p_kind, left(coalesce(trim(p_place), ''), 80), left(coalesce(trim(p_note), ''), 300), p_actor_id)
  returning id into new_id;
  return new_id;
end;
$$;

create or replace function public.hospital_shift_delete(p_actor_id text, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  facility uuid := (public.hospital_context(p_actor_id, true)->>'facility_id')::uuid;
begin
  delete from public.hospital_shifts where id = p_id and facility_id = facility;
  if not found then
    raise exception using errcode = 'P0002', message = 'Shift not found';
  end if;
end;
$$;

revoke all on function public.hospital_roster(text, date, integer), public.hospital_shift_save(text, uuid, date, text, text, text),
  public.hospital_shift_delete(text, uuid) from public, anon, authenticated;
grant execute on function public.hospital_roster(text, date, integer), public.hospital_shift_save(text, uuid, date, text, text, text),
  public.hospital_shift_delete(text, uuid) to service_role;
