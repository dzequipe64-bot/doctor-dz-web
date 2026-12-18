-- Hospital stock and internal pharmacy (Phase 2g): items with a quantity, movements (receive, dispense, adjust)
-- and alerts for low stock and expiry. Service-role only like every facility table.

create table public.hospital_stock_items (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  name text not null check (length(trim(name)) between 2 and 120),
  category text not null default 'medicine' check (category in ('medicine', 'supply', 'equipment', 'other')),
  unit text not null default '' check (length(unit) <= 30),
  quantity integer not null default 0 check (quantity >= 0),
  min_level integer not null default 0 check (min_level >= 0),
  expiry_date date,
  location text not null default '' check (length(location) <= 80),
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now()
);
create unique index hospital_stock_items_name_idx on public.hospital_stock_items (facility_id, lower(name));

create table public.hospital_stock_moves (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  item_id uuid not null references public.hospital_stock_items(id) on delete cascade,
  kind text not null check (kind in ('in', 'out', 'adjust')),
  delta integer not null check (delta <> 0),
  balance_after integer not null check (balance_after >= 0),
  reason text not null default '' check (length(reason) <= 300),
  created_by text not null,
  created_at timestamptz not null default now()
);
create index hospital_stock_moves_item_idx on public.hospital_stock_moves (item_id, created_at desc);

alter table public.hospital_stock_items enable row level security;
alter table public.hospital_stock_moves enable row level security;
revoke all on public.hospital_stock_items, public.hospital_stock_moves from public, anon, authenticated;
grant all on public.hospital_stock_items, public.hospital_stock_moves to service_role;

-- Item managers: hospital managers and the stock manager. Dispensers also include clinical staff.
create or replace function public.hospital_stock_context(p_actor_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_context(p_actor_id, false);
  actor jsonb := public.facility_resolve_actor(p_actor_id);
  item_manager boolean := (context->>'can_manage')::boolean or actor->>'role' = 'stock_manager';
begin
  return jsonb_build_object('facility_id', context->'facility_id', 'can_manage_items', item_manager,
    'can_dispense', item_manager or actor->>'role' in ('nurse', 'doctor', 'department_head'));
end;
$$;

create or replace function public.hospital_stock_list(p_actor_id text, p_search text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_stock_context(p_actor_id);
  facility uuid := (context->>'facility_id')::uuid;
  term text := '%' || lower(left(coalesce(trim(p_search), ''), 60)) || '%';
begin
  return jsonb_build_object(
    'can_manage_items', context->'can_manage_items', 'can_dispense', context->'can_dispense',
    'summary', (select jsonb_build_object('items', count(*),
        'low', count(*) filter (where quantity <= min_level and min_level > 0),
        'out', count(*) filter (where quantity = 0),
        'expiring', count(*) filter (where expiry_date is not null and expiry_date >= current_date and expiry_date <= current_date + 60),
        'expired', count(*) filter (where expiry_date is not null and expiry_date < current_date and quantity > 0))
      from public.hospital_stock_items where facility_id = facility and status = 'active'),
    'items', coalesce((
      select jsonb_agg(to_jsonb(x)) from (
        select id, name, category, unit, quantity, min_level, expiry_date, location, status
        from public.hospital_stock_items
        where facility_id = facility and lower(name) like term
        order by status, name limit 300
      ) x), '[]'::jsonb));
end;
$$;

create or replace function public.hospital_stock_save_item(
  p_actor_id text, p_id uuid, p_name text, p_category text, p_unit text, p_min_level integer,
  p_expiry date, p_location text, p_active boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_stock_context(p_actor_id);
  facility uuid := (context->>'facility_id')::uuid;
  result_id uuid;
begin
  if not (context->>'can_manage_items')::boolean then
    raise exception using errcode = '42501', message = 'Stock management is not permitted';
  end if;
  if p_active is null or length(trim(coalesce(p_name, ''))) < 2 or p_category not in ('medicine', 'supply', 'equipment', 'other')
    or p_min_level is null or p_min_level not between 0 and 1000000 then
    raise exception using errcode = '22023', message = 'Invalid item';
  end if;
  if p_id is null then
    if (select count(*) from public.hospital_stock_items where facility_id = facility) >= 5000 then
      raise exception using errcode = '54000', message = 'Item limit reached';
    end if;
    insert into public.hospital_stock_items (facility_id, name, category, unit, min_level, expiry_date, location, status)
    values (facility, trim(p_name), p_category, left(coalesce(trim(p_unit), ''), 30), p_min_level, p_expiry,
      left(coalesce(trim(p_location), ''), 80), case when p_active then 'active' else 'inactive' end)
    returning id into result_id;
  else
    update public.hospital_stock_items set name = trim(p_name), category = p_category, unit = left(coalesce(trim(p_unit), ''), 30),
      min_level = p_min_level, expiry_date = p_expiry, location = left(coalesce(trim(p_location), ''), 80),
      status = case when p_active then 'active' else 'inactive' end
    where id = p_id and facility_id = facility returning id into result_id;
    if result_id is null then
      raise exception using errcode = 'P0002', message = 'Item not found';
    end if;
  end if;
  return result_id;
end;
$$;

-- kind: in (receive), out (dispense), adjust (set the counted quantity). Raises CL011 when stock is insufficient.
create or replace function public.hospital_stock_move(p_actor_id text, p_item_id uuid, p_kind text, p_quantity integer, p_reason text, p_expiry date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_stock_context(p_actor_id);
  facility uuid := (context->>'facility_id')::uuid;
  item public.hospital_stock_items%rowtype;
  new_quantity integer;
begin
  if p_kind not in ('in', 'out', 'adjust') or p_quantity is null or p_quantity < 0 or p_quantity > 1000000
    or (p_kind <> 'adjust' and p_quantity = 0) then
    raise exception using errcode = '22023', message = 'Invalid movement';
  end if;
  if p_kind = 'out' and not (context->>'can_dispense')::boolean then
    raise exception using errcode = '42501', message = 'Dispensing is not permitted';
  end if;
  if p_kind <> 'out' and not (context->>'can_manage_items')::boolean then
    raise exception using errcode = '42501', message = 'Stock management is not permitted';
  end if;
  select * into item from public.hospital_stock_items where id = p_item_id and facility_id = facility and status = 'active' for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Item not found';
  end if;
  new_quantity := case p_kind when 'in' then item.quantity + p_quantity when 'out' then item.quantity - p_quantity else p_quantity end;
  if new_quantity < 0 then
    raise exception using errcode = 'CL011', message = 'Insufficient stock';
  end if;
  if new_quantity > 100000000 then
    raise exception using errcode = '22023', message = 'Quantity too large';
  end if;
  if new_quantity = item.quantity then
    raise exception using errcode = '22023', message = 'Nothing changes';
  end if;
  update public.hospital_stock_items set quantity = new_quantity,
    expiry_date = case when p_kind = 'in' and p_expiry is not null then p_expiry else expiry_date end
  where id = item.id;
  insert into public.hospital_stock_moves (facility_id, item_id, kind, delta, balance_after, reason, created_by)
  values (facility, item.id, p_kind, new_quantity - item.quantity, new_quantity, left(coalesce(trim(p_reason), ''), 300), p_actor_id);
  return new_quantity;
end;
$$;

create or replace function public.hospital_stock_moves(p_actor_id text, p_item_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_stock_context(p_actor_id);
begin
  return coalesce((
    select jsonb_agg(to_jsonb(x)) from (
      select m.kind, m.delta, m.balance_after, m.reason, m.created_at
      from public.hospital_stock_moves m
      where m.item_id = p_item_id and m.facility_id = (context->>'facility_id')::uuid
      order by m.created_at desc limit 50
    ) x), '[]'::jsonb);
end;
$$;

revoke all on function public.hospital_stock_context(text), public.hospital_stock_list(text, text),
  public.hospital_stock_save_item(text, uuid, text, text, text, integer, date, text, boolean),
  public.hospital_stock_move(text, uuid, text, integer, text, date), public.hospital_stock_moves(text, uuid)
  from public, anon, authenticated;
grant execute on function public.hospital_stock_context(text), public.hospital_stock_list(text, text),
  public.hospital_stock_save_item(text, uuid, text, text, text, integer, date, text, boolean),
  public.hospital_stock_move(text, uuid, text, integer, text, date), public.hospital_stock_moves(text, uuid)
  to service_role;
