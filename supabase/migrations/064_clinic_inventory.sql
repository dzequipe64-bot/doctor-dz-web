-- Phase 8b: stock of consumables and equipment with its maintenance history.
-- Manage: owner, general director, administrator, stock manager. The technical director reads.
-- A nurse reads and may only take stock out. Quantities change only through recorded movements.

create table public.clinic_stock_items (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  name text not null check (length(name) between 2 and 150),
  kind text not null default 'consumable' check (kind in ('consumable', 'material')),
  unit text not null default '' check (length(unit) <= 30),
  quantity integer not null default 0 check (quantity between 0 and 1000000),
  min_quantity integer not null default 0 check (min_quantity between 0 and 1000000),
  expiry_date date check (expiry_date is null or expiry_date between date '2000-01-01' and date '2100-01-01'),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index clinic_stock_items_name_idx on public.clinic_stock_items (facility_id, lower(name));

create table public.clinic_stock_movements (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  item_id uuid not null references public.clinic_stock_items(id) on delete cascade,
  delta integer not null check (delta <> 0),
  note text not null default '' check (length(note) <= 300),
  created_by text not null,
  created_at timestamptz not null default now()
);
create index clinic_stock_movements_idx on public.clinic_stock_movements (facility_id, created_at desc);

create table public.clinic_equipment (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  name text not null check (length(name) between 2 and 150),
  code text not null default '' check (length(code) <= 60),
  location text not null default '' check (length(location) <= 120),
  status text not null default 'working' check (status in ('working', 'maintenance', 'broken', 'retired')),
  next_maintenance date check (next_maintenance is null or next_maintenance between date '2000-01-01' and date '2100-01-01'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index clinic_equipment_facility_idx on public.clinic_equipment (facility_id, lower(name));

create table public.clinic_equipment_events (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  equipment_id uuid not null references public.clinic_equipment(id) on delete cascade,
  note text not null check (length(note) between 2 and 500),
  created_by text not null,
  created_at timestamptz not null default now()
);
create index clinic_equipment_events_idx on public.clinic_equipment_events (facility_id, created_at desc);

alter table public.clinic_stock_items enable row level security;
alter table public.clinic_stock_movements enable row level security;
alter table public.clinic_equipment enable row level security;
alter table public.clinic_equipment_events enable row level security;
revoke all on public.clinic_stock_items, public.clinic_stock_movements, public.clinic_equipment, public.clinic_equipment_events
  from public, anon, authenticated;
grant all on public.clinic_stock_items, public.clinic_stock_movements, public.clinic_equipment, public.clinic_equipment_events
  to service_role;

create or replace function public.clinic_inventory_context(p_actor_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  base jsonb := public.clinic_context(p_actor_id, false);
  actor jsonb := public.facility_resolve_actor(p_actor_id);
  actor_role text := actor->>'role';
  manage boolean;
begin
  manage := (actor->>'is_owner')::boolean
    or actor_role in ('general_director', 'administrator', 'stock_manager');
  if not manage and actor_role not in ('technical_director', 'nurse') then
    raise exception using errcode = '42501', message = 'Inventory access is not permitted';
  end if;
  return jsonb_build_object('facility_id', base->>'facility_id', 'has_access', base->'has_access',
    'can_manage', manage, 'can_dispense', manage or actor_role = 'nurse');
end;
$$;

create or replace function public.clinic_get_inventory(p_actor_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.clinic_inventory_context(p_actor_id);
  clinic_id uuid := (context->>'facility_id')::uuid;
  today date := (now() at time zone 'Africa/Algiers')::date;
begin
  return jsonb_build_object(
    'has_access', context->'has_access',
    'can_manage', context->'can_manage',
    'can_dispense', context->'can_dispense',
    'items', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'kind', i.kind, 'unit', i.unit,
        'quantity', i.quantity, 'min_quantity', i.min_quantity, 'expiry_date', i.expiry_date, 'active', i.active,
        'low', i.active and i.quantity <= i.min_quantity,
        'expiring', i.active and i.quantity > 0 and i.expiry_date is not null and i.expiry_date <= today + 30)
        order by i.name)
      from public.clinic_stock_items i where i.facility_id = clinic_id
    ), '[]'::jsonb),
    'movements', coalesce((
      select jsonb_agg(row_data order by created desc)
      from (
        select v.created_at as created, jsonb_build_object('id', v.id, 'item', i.name, 'delta', v.delta,
          'note', v.note, 'by', coalesce(p.full_name, ''), 'created_at', v.created_at) as row_data
        from public.clinic_stock_movements v
        join public.clinic_stock_items i on i.id = v.item_id
        left join public.profiles p on p.user_id = v.created_by
        where v.facility_id = clinic_id
        order by v.created_at desc
        limit 100
      ) rows
    ), '[]'::jsonb),
    'equipment', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'code', e.code, 'location', e.location,
        'status', e.status, 'next_maintenance', e.next_maintenance,
        'due', e.status <> 'retired' and e.next_maintenance is not null and e.next_maintenance <= today + 14,
        'events', coalesce((
          select jsonb_agg(jsonb_build_object('id', h.id, 'note', h.note, 'created_at', h.created_at) order by h.created_at desc)
          from (select * from public.clinic_equipment_events where equipment_id = e.id order by created_at desc limit 20) h
        ), '[]'::jsonb))
        order by e.name)
      from public.clinic_equipment e where e.facility_id = clinic_id
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.clinic_inventory_action(p_actor_id text, p_action text, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.clinic_inventory_context(p_actor_id);
  clinic_id uuid := (context->>'facility_id')::uuid;
  manage boolean := (context->>'can_manage')::boolean;
  target uuid := nullif(p_data->>'id', '')::uuid;
  change integer;
  stock integer;
  start_quantity integer;
begin
  if not (context->>'has_access')::boolean then
    raise exception using errcode = 'P0001', message = 'Trial or subscription is not active';
  end if;

  if p_action = 'move' then
    change := (p_data->>'delta')::integer;
    if not (context->>'can_dispense')::boolean or (not manage and coalesce(change, 0) >= 0) then
      raise exception using errcode = '42501', message = 'This stock movement is not permitted';
    end if;
    if change is null or change = 0 then
      raise exception using errcode = '22023', message = 'Invalid quantity';
    end if;
    select quantity into stock from public.clinic_stock_items
    where id = target and facility_id = clinic_id for update;
    if not found then raise exception using errcode = 'P0002', message = 'Item not found'; end if;
    if stock::bigint + change < 0 then
      raise exception using errcode = 'CL004', message = 'Not enough stock';
    end if;
    update public.clinic_stock_items set quantity = quantity + change where id = target;
    insert into public.clinic_stock_movements (facility_id, item_id, delta, note, created_by)
    values (clinic_id, target, change, trim(coalesce(p_data->>'note', '')), p_actor_id);

  elsif not manage then
    raise exception using errcode = '42501', message = 'Inventory management is not permitted';

  elsif p_action = 'save_item' then
    if target is null then
      start_quantity := coalesce(nullif(p_data->>'quantity', '')::integer, 0);
      insert into public.clinic_stock_items (facility_id, name, kind, unit, quantity, min_quantity, expiry_date)
      values (clinic_id, trim(p_data->>'name'), p_data->>'kind', trim(coalesce(p_data->>'unit', '')), start_quantity,
        coalesce(nullif(p_data->>'min_quantity', '')::integer, 0), nullif(p_data->>'expiry_date', '')::date)
      returning id into target;
      if start_quantity > 0 then
        insert into public.clinic_stock_movements (facility_id, item_id, delta, note, created_by)
        values (clinic_id, target, start_quantity, '', p_actor_id);
      end if;
    else
      update public.clinic_stock_items set
        name = trim(p_data->>'name'), kind = p_data->>'kind', unit = trim(coalesce(p_data->>'unit', '')),
        min_quantity = coalesce(nullif(p_data->>'min_quantity', '')::integer, 0),
        expiry_date = nullif(p_data->>'expiry_date', '')::date,
        active = coalesce((p_data->>'active')::boolean, true)
      where id = target and facility_id = clinic_id;
      if not found then raise exception using errcode = 'P0002', message = 'Item not found'; end if;
    end if;

  elsif p_action = 'save_equipment' then
    if target is null then
      insert into public.clinic_equipment (facility_id, name, code, location, status, next_maintenance)
      values (clinic_id, trim(p_data->>'name'), trim(coalesce(p_data->>'code', '')), trim(coalesce(p_data->>'location', '')),
        p_data->>'status', nullif(p_data->>'next_maintenance', '')::date)
      returning id into target;
    else
      update public.clinic_equipment set
        name = trim(p_data->>'name'), code = trim(coalesce(p_data->>'code', '')),
        location = trim(coalesce(p_data->>'location', '')), status = p_data->>'status',
        next_maintenance = nullif(p_data->>'next_maintenance', '')::date, updated_at = now()
      where id = target and facility_id = clinic_id;
      if not found then raise exception using errcode = 'P0002', message = 'Equipment not found'; end if;
    end if;

  elsif p_action = 'add_event' then
    if not exists (select 1 from public.clinic_equipment where id = target and facility_id = clinic_id) then
      raise exception using errcode = 'P0002', message = 'Equipment not found';
    end if;
    insert into public.clinic_equipment_events (facility_id, equipment_id, note, created_by)
    values (clinic_id, target, trim(p_data->>'note'), p_actor_id);

  else
    raise exception using errcode = '22023', message = 'Unknown operation';
  end if;

  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values (clinic_id, p_actor_id, 'inventory.' || p_action, target::text);
  return target;
end;
$$;

revoke all on function public.clinic_inventory_context(text), public.clinic_get_inventory(text),
  public.clinic_inventory_action(text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.clinic_inventory_context(text), public.clinic_get_inventory(text),
  public.clinic_inventory_action(text, text, jsonb)
  to service_role;
