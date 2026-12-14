create table public.radiology_supplies (
  id uuid primary key default gen_random_uuid(),
  center_id text not null references public.profiles(user_id) on delete cascade,
  name text not null check (length(trim(name)) between 2 and 160),
  category text not null check (length(trim(category)) between 1 and 80),
  unit text not null check (length(trim(unit)) between 1 and 40),
  stock_quantity numeric not null default 0
    check (
      stock_quantity >= 0
      and stock_quantity::text !~* '^(?:nan|[+-]?inf(?:inity)?)$'
    ),
  minimum_quantity numeric not null default 0
    check (
      minimum_quantity >= 0
      and minimum_quantity::text !~* '^(?:nan|[+-]?inf(?:inity)?)$'
    ),
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (center_id, id)
);

create table public.radiology_supply_movements (
  id uuid primary key default gen_random_uuid(),
  center_id text not null references public.profiles(user_id) on delete cascade,
  supply_id uuid not null,
  movement_type text not null check (movement_type in ('in', 'out', 'adjustment')),
  quantity numeric not null check (quantity >= 0),
  reason text check (reason is null or length(trim(reason)) between 1 and 500),
  created_at timestamptz not null default now(),
  foreign key (supply_id, center_id)
    references public.radiology_supplies(id, center_id)
    on delete cascade
);

create index radiology_supplies_center_status_idx
  on public.radiology_supplies (center_id, status, name);
create index radiology_supply_movements_supply_idx
  on public.radiology_supply_movements (supply_id, created_at desc);
create index radiology_supply_movements_center_idx
  on public.radiology_supply_movements (center_id, created_at desc);

alter table public.radiology_supplies enable row level security;
alter table public.radiology_supply_movements enable row level security;

revoke all on public.radiology_supplies, public.radiology_supply_movements
  from public, anon, authenticated;
grant all on public.radiology_supplies, public.radiology_supply_movements
  to service_role;

create or replace function public.create_radiology_supply(
  p_name text,
  p_category text,
  p_unit text,
  p_stock_quantity numeric,
  p_minimum_quantity numeric,
  p_status text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
  normalized_name text := trim(coalesce(p_name, ''));
  normalized_category text := trim(coalesce(p_category, ''));
  normalized_unit text := trim(coalesce(p_unit, ''));
  initial_stock numeric := coalesce(p_stock_quantity, 0);
  minimum_stock numeric := coalesce(p_minimum_quantity, 0);
  supply_id uuid;
begin
  perform public.verify_radiology_resource_center();
  if length(normalized_name) not between 2 and 160
    or length(normalized_category) not between 1 and 80
    or length(normalized_unit) not between 1 and 40
    or initial_stock < 0
    or minimum_stock < 0
    or initial_stock::text ~* '^(?:nan|[+-]?inf(?:inity)?)$'
    or minimum_stock::text ~* '^(?:nan|[+-]?inf(?:inity)?)$'
    or p_status not in ('active', 'inactive') then
    raise exception using errcode = '22023', message = 'بيانات المستلزم غير صالحة';
  end if;
  perform pg_advisory_xact_lock(hashtext('radiology-center:' || requesting_center));
  insert into public.radiology_supplies
    (center_id, name, category, unit, stock_quantity, minimum_quantity, status)
  values
    (requesting_center, normalized_name, normalized_category, normalized_unit,
     initial_stock, minimum_stock, p_status)
  returning id into supply_id;
  if initial_stock > 0 then
    insert into public.radiology_supply_movements
      (center_id, supply_id, movement_type, quantity, reason)
    values
      (requesting_center, supply_id, 'adjustment', initial_stock, 'Stock initial');
  end if;
  return supply_id;
end;
$$;

create or replace function public.update_radiology_supply(
  p_supply_id uuid,
  p_name text,
  p_category text,
  p_unit text,
  p_minimum_quantity numeric,
  p_status text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
  normalized_name text := trim(coalesce(p_name, ''));
  normalized_category text := trim(coalesce(p_category, ''));
  normalized_unit text := trim(coalesce(p_unit, ''));
  minimum_stock numeric := coalesce(p_minimum_quantity, 0);
begin
  perform public.verify_radiology_resource_center();
  if p_supply_id is null
    or length(normalized_name) not between 2 and 160
    or length(normalized_category) not between 1 and 80
    or length(normalized_unit) not between 1 and 40
    or minimum_stock < 0
    or minimum_stock::text ~* '^(?:nan|[+-]?inf(?:inity)?)$'
    or p_status not in ('active', 'inactive') then
    raise exception using errcode = '22023', message = 'بيانات المستلزم غير صالحة';
  end if;
  perform pg_advisory_xact_lock(hashtext('radiology-center:' || requesting_center));
  update public.radiology_supplies
  set name = normalized_name,
      category = normalized_category,
      unit = normalized_unit,
      minimum_quantity = minimum_stock,
      status = p_status,
      updated_at = now()
  where id = p_supply_id and center_id = requesting_center;
  if not found then
    raise exception using errcode = 'P0002', message = 'المستلزم غير موجود أو غير مرتبط بهذا المركز';
  end if;
end;
$$;

create or replace function public.get_radiology_supplies()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
begin
  perform public.verify_radiology_resource_center();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', s.id,
      'name', s.name,
      'category', s.category,
      'unit', s.unit,
      'stock_quantity', s.stock_quantity,
      'minimum_quantity', s.minimum_quantity,
      'status', s.status,
      'low_stock', s.stock_quantity <= s.minimum_quantity,
      'created_at', s.created_at,
      'updated_at', s.updated_at
    ) order by s.created_at desc)
    from public.radiology_supplies s
    where s.center_id = requesting_center
  ), '[]'::jsonb);
end;
$$;

create or replace function public.record_radiology_supply_movement(
  p_supply_id uuid,
  p_movement_type text,
  p_quantity numeric,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
  supply record;
  movement_quantity numeric;
  normalized_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  perform public.verify_radiology_resource_center();
  if p_supply_id is null
    or p_movement_type not in ('in', 'out', 'adjustment')
    or p_quantity is null
    or p_quantity < 0
    or p_quantity::text ~* '^(?:nan|[+-]?inf(?:inity)?)$'
    or (p_movement_type in ('in', 'out') and p_quantity <= 0)
    or (normalized_reason is not null and length(normalized_reason) > 500) then
    raise exception using errcode = '22023', message = 'بيانات حركة المخزون غير صالحة';
  end if;
  perform pg_advisory_xact_lock(hashtext('radiology-center:' || requesting_center));
  select s.* into supply
  from public.radiology_supplies s
  where s.id = p_supply_id
    and s.center_id = requesting_center
  for update;
  if supply.id is null then
    raise exception using errcode = 'P0002', message = 'المستلزم غير موجود أو غير مرتبط بهذا المركز';
  end if;
  if supply.status <> 'active' then
    raise exception using errcode = '22023', message = 'لا يمكن تسجيل حركة لمستلزم غير نشط';
  end if;
  if p_movement_type = 'in' then
    update public.radiology_supplies
    set stock_quantity = stock_quantity + p_quantity, updated_at = now()
    where id = p_supply_id and center_id = requesting_center;
    movement_quantity := p_quantity;
  elsif p_movement_type = 'out' then
    if supply.stock_quantity < p_quantity then
      raise exception using errcode = '22023', message = 'الكمية الخارجة لا يمكن أن تتجاوز المخزون المتاح';
    end if;
    update public.radiology_supplies
    set stock_quantity = stock_quantity - p_quantity, updated_at = now()
    where id = p_supply_id and center_id = requesting_center;
    movement_quantity := p_quantity;
  else
    update public.radiology_supplies
    set stock_quantity = p_quantity, updated_at = now()
    where id = p_supply_id and center_id = requesting_center;
    movement_quantity := abs(p_quantity - supply.stock_quantity);
  end if;
  insert into public.radiology_supply_movements
    (center_id, supply_id, movement_type, quantity, reason)
  values
    (requesting_center, p_supply_id, p_movement_type, movement_quantity, normalized_reason);
end;
$$;

revoke all on function public.create_radiology_supply(text, text, text, numeric, numeric, text),
  public.update_radiology_supply(uuid, text, text, text, numeric, text),
  public.get_radiology_supplies(),
  public.record_radiology_supply_movement(uuid, text, numeric, text)
  from public, anon, authenticated;

grant execute on function public.create_radiology_supply(text, text, text, numeric, numeric, text),
  public.update_radiology_supply(uuid, text, text, text, numeric, text),
  public.get_radiology_supplies(),
  public.record_radiology_supply_movement(uuid, text, numeric, text)
  to authenticated;
