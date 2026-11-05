create table public.pharmacy_inventory (
  id uuid primary key default gen_random_uuid(),
  pharmacy_id text not null references public.profiles(user_id) on delete cascade,
  name text not null check (length(trim(name)) between 2 and 160),
  category text not null default '' check (length(category) <= 80),
  stock_quantity integer not null default 0 check (stock_quantity between 0 and 100000),
  price_dzd integer not null check (price_dzd between 1 and 100000000),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, pharmacy_id)
);
create index pharmacy_inventory_owner_idx
  on public.pharmacy_inventory (pharmacy_id, active, updated_at desc);

create table public.pharmacy_orders (
  id uuid primary key default gen_random_uuid(),
  patient_id text not null references public.profiles(user_id) on delete restrict,
  pharmacy_id text not null references public.profiles(user_id) on delete restrict,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'ready', 'out_for_delivery', 'completed', 'canceled')),
  delivery_method text not null check (delivery_method in ('pickup', 'delivery')),
  delivery_address text check (delivery_address is null or length(trim(delivery_address)) between 8 and 500),
  delivery_contact_phone text check (delivery_contact_phone is null or length(trim(delivery_contact_phone)) between 6 and 32),
  total_dzd bigint not null default 0 check (total_dzd between 0 and 100000000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (delivery_method = 'pickup' and delivery_address is null and delivery_contact_phone is null)
    or (delivery_method = 'delivery' and delivery_address is not null and delivery_contact_phone is not null)
  )
);
create index pharmacy_orders_owner_updated_idx
  on public.pharmacy_orders (pharmacy_id, updated_at desc);
create index pharmacy_orders_patient_created_idx
  on public.pharmacy_orders (patient_id, created_at desc);

create table public.pharmacy_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.pharmacy_orders(id) on delete cascade,
  inventory_id uuid not null references public.pharmacy_inventory(id) on delete restrict,
  name_snapshot text not null check (length(trim(name_snapshot)) between 2 and 160),
  quantity integer not null check (quantity between 1 and 1000),
  unit_price_dzd integer not null check (unit_price_dzd between 1 and 100000000),
  unique (order_id, inventory_id)
);
create index pharmacy_order_items_order_idx on public.pharmacy_order_items (order_id);

create table public.pharmacy_order_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.pharmacy_orders(id) on delete cascade,
  actor_id text not null references public.profiles(user_id) on delete restrict,
  previous_status text check (previous_status is null or previous_status in ('pending', 'accepted', 'ready', 'out_for_delivery', 'completed', 'canceled')),
  new_status text not null check (new_status in ('pending', 'accepted', 'ready', 'out_for_delivery', 'completed', 'canceled')),
  created_at timestamptz not null default now()
);
create index pharmacy_order_events_order_created_idx
  on public.pharmacy_order_events (order_id, created_at desc);

create table public.pharmacy_inventory_events (
  id uuid primary key default gen_random_uuid(),
  pharmacy_id text not null references public.profiles(user_id) on delete cascade,
  inventory_id uuid not null references public.pharmacy_inventory(id) on delete restrict,
  actor_id text not null references public.profiles(user_id) on delete restrict,
  event_type text not null check (event_type in ('created', 'updated', 'stock_adjusted', 'reserved', 'restored', 'archived')),
  quantity_delta integer not null,
  note text not null default '' check (length(note) <= 200),
  created_at timestamptz not null default now()
);
create index pharmacy_inventory_events_owner_created_idx
  on public.pharmacy_inventory_events (pharmacy_id, created_at desc);

alter table public.pharmacy_inventory enable row level security;
alter table public.pharmacy_orders enable row level security;
alter table public.pharmacy_order_items enable row level security;
alter table public.pharmacy_order_events enable row level security;
alter table public.pharmacy_inventory_events enable row level security;

revoke all on public.pharmacy_inventory, public.pharmacy_orders, public.pharmacy_order_items,
  public.pharmacy_order_events, public.pharmacy_inventory_events from public, anon, authenticated;
grant all on public.pharmacy_inventory, public.pharmacy_orders, public.pharmacy_order_items,
  public.pharmacy_order_events, public.pharmacy_inventory_events to service_role;

create or replace function public.save_pharmacy_inventory(
  p_pharmacy_id text,
  p_inventory_id uuid,
  p_name text,
  p_category text,
  p_stock_quantity integer,
  p_price_dzd integer,
  p_active boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_item public.pharmacy_inventory%rowtype;
  saved_item public.pharmacy_inventory%rowtype;
  next_event text;
  previous_stock integer := 0;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Pharmacy inventory requires the service role';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.user_id = p_pharmacy_id and p.category = 'pharmacy' and p.status = 'ready'
  ) then
    raise exception using errcode = '42501', message = 'حساب الصيدلية غير معتمد';
  end if;
  if p_name is null or length(trim(p_name)) not between 2 and 160
     or p_category is null or length(p_category) > 80
     or p_stock_quantity not between 0 and 100000
     or p_price_dzd not between 1 and 100000000
     or p_active is null then
    raise exception using errcode = '22023', message = 'بيانات الصنف غير صالحة';
  end if;

  if p_inventory_id is null then
    insert into public.pharmacy_inventory (
      pharmacy_id, name, category, stock_quantity, price_dzd, active
    ) values (
      p_pharmacy_id, trim(p_name), trim(p_category), p_stock_quantity, p_price_dzd, p_active
    ) returning * into saved_item;
    next_event := 'created';
  else
    select * into selected_item from public.pharmacy_inventory
    where id = p_inventory_id and pharmacy_id = p_pharmacy_id
    for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'لم يُعثر على الصنف في مخزون الصيدلية';
    end if;
    previous_stock := selected_item.stock_quantity;
    update public.pharmacy_inventory
    set name = trim(p_name), category = trim(p_category), stock_quantity = p_stock_quantity,
        price_dzd = p_price_dzd, active = p_active, updated_at = now()
    where id = p_inventory_id
    returning * into saved_item;
    next_event := case
      when selected_item.active and not p_active then 'archived'
      when previous_stock <> p_stock_quantity then 'stock_adjusted'
      else 'updated'
    end;
  end if;

  insert into public.pharmacy_inventory_events (
    pharmacy_id, inventory_id, actor_id, event_type, quantity_delta, note
  ) values (
    p_pharmacy_id, saved_item.id, p_pharmacy_id, next_event,
    saved_item.stock_quantity - previous_stock,
    case when next_event = 'stock_adjusted' then 'تعديل يدوي للكمية' else '' end
  );
  return saved_item.id;
end;
$$;

create or replace function public.place_pharmacy_order(
  p_patient_id text,
  p_pharmacy_id text,
  p_items jsonb,
  p_delivery_method text,
  p_delivery_address text,
  p_delivery_contact_phone text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_order_id uuid;
  item record;
  product public.pharmacy_inventory%rowtype;
  order_total bigint := 0;
  item_count integer := 0;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Pharmacy orders require the service role';
  end if;
  if p_patient_id is null or p_pharmacy_id is null
     or jsonb_typeof(p_items) is distinct from 'array'
     or p_delivery_method is null
     or p_delivery_method not in ('pickup', 'delivery') then
    raise exception using errcode = '22023', message = 'بيانات طلب الصيدلية غير صالحة';
  end if;
  if jsonb_array_length(p_items) not between 1 and 30 then
    raise exception using errcode = '22023', message = 'عدد الأصناف في الطلب غير صالح';
  end if;
  if (p_delivery_method = 'delivery' and (
       p_delivery_address is null or length(trim(p_delivery_address)) not between 8 and 500
       or p_delivery_contact_phone is null or length(trim(p_delivery_contact_phone)) not between 6 and 32
     ))
     or (p_delivery_method = 'pickup' and (p_delivery_address is not null or p_delivery_contact_phone is not null)) then
    raise exception using errcode = '22023', message = 'بيانات طلب الصيدلية غير صالحة';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.user_id = p_patient_id and p.category = 'patient' and p.status = 'ready'
  ) or not exists (
    select 1 from public.profiles p
    where p.user_id = p_pharmacy_id and p.category = 'pharmacy'
      and p.status = 'ready' and p.directory_visible
  ) then
    raise exception using errcode = '42501', message = 'حساب المريض أو الصيدلية غير معتمد';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_items) as requested(inventory_id uuid, quantity integer)
    group by requested.inventory_id having count(*) > 1
  ) then
    raise exception using errcode = '22023', message = 'لا تكرر الصنف نفسه في الطلب';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_items) as requested(inventory_id uuid, quantity integer)
    where requested.inventory_id is null or requested.quantity not between 1 and 1000
  ) then
    raise exception using errcode = '22023', message = 'كمية أو صنف غير صالح';
  end if;

  insert into public.pharmacy_orders (
    patient_id, pharmacy_id, delivery_method, delivery_address, delivery_contact_phone
  ) values (
    p_patient_id, p_pharmacy_id, p_delivery_method,
    nullif(trim(p_delivery_address), ''), nullif(trim(p_delivery_contact_phone), '')
  ) returning id into new_order_id;

  for item in
    select requested.inventory_id, requested.quantity
    from jsonb_to_recordset(p_items) as requested(inventory_id uuid, quantity integer)
    order by requested.inventory_id
  loop
    select * into product
    from public.pharmacy_inventory i
    where i.id = item.inventory_id
      and i.pharmacy_id = p_pharmacy_id
      and i.active
    for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'أحد الأصناف لم يعد متاحاً لدى هذه الصيدلية';
    end if;
    if product.stock_quantity < item.quantity then
      raise exception using errcode = 'P0001', message = 'الكمية المطلوبة غير متوفرة حالياً';
    end if;

    update public.pharmacy_inventory
    set stock_quantity = stock_quantity - item.quantity, updated_at = now()
    where id = product.id;
    insert into public.pharmacy_order_items (order_id, inventory_id, name_snapshot, quantity, unit_price_dzd)
    values (new_order_id, product.id, product.name, item.quantity, product.price_dzd);
    insert into public.pharmacy_inventory_events (
      pharmacy_id, inventory_id, actor_id, event_type, quantity_delta, note
    ) values (
      p_pharmacy_id, product.id, p_patient_id, 'reserved', -item.quantity, 'حجز ضمن طلب جديد'
    );
    order_total := order_total + (product.price_dzd::bigint * item.quantity);
    item_count := item_count + 1;
  end loop;
  if item_count = 0 or order_total > 100000000000 then
    raise exception using errcode = '22023', message = 'قيمة الطلب خارج النطاق المسموح';
  end if;
  update public.pharmacy_orders set total_dzd = order_total where id = new_order_id;
  insert into public.pharmacy_order_events (order_id, actor_id, previous_status, new_status)
  values (new_order_id, p_patient_id, null, 'pending');
  return new_order_id;
end;
$$;

create or replace function public.transition_pharmacy_order(
  p_order_id uuid,
  p_actor_id text,
  p_actor_role text,
  p_next_status text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_order public.pharmacy_orders%rowtype;
  item record;
  allowed boolean := false;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Pharmacy order updates require the service role';
  end if;
  if p_actor_role not in ('patient', 'pharmacy') or p_next_status not in (
    'accepted', 'ready', 'out_for_delivery', 'completed', 'canceled'
  ) then
    raise exception using errcode = '22023', message = 'حالة الطلب أو الحساب غير صالحة';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.user_id = p_actor_id and p.category = p_actor_role and p.status = 'ready'
  ) then
    raise exception using errcode = '42501', message = 'الحساب غير معتمد';
  end if;
  select * into selected_order from public.pharmacy_orders
  where id = p_order_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'الطلب غير موجود';
  end if;

  if p_actor_role = 'patient' and selected_order.patient_id = p_actor_id then
    allowed := selected_order.status = 'pending' and p_next_status = 'canceled';
  elsif p_actor_role = 'pharmacy' and selected_order.pharmacy_id = p_actor_id then
    allowed := (selected_order.status = 'pending' and p_next_status in ('accepted', 'canceled'))
      or (selected_order.status = 'accepted' and p_next_status in ('ready', 'canceled'))
      or (selected_order.status = 'ready' and p_next_status in ('out_for_delivery', 'completed', 'canceled'))
      or (selected_order.status = 'out_for_delivery' and p_next_status = 'completed');
  end if;
  if not allowed then
    raise exception using errcode = '42501', message = 'لا يسمح انتقال حالة الطلب هذا';
  end if;
  if p_next_status = 'out_for_delivery' and selected_order.delivery_method <> 'delivery' then
    raise exception using errcode = '22023', message = 'الطلب للاستلام من الصيدلية وليس للتوصيل';
  end if;
  if p_next_status = 'completed' and selected_order.delivery_method = 'delivery'
     and selected_order.status <> 'out_for_delivery' then
    raise exception using errcode = '22023', message = 'يجب بدء التوصيل قبل إكمال هذا الطلب';
  end if;

  update public.pharmacy_orders set status = p_next_status, updated_at = now()
  where id = p_order_id;
  insert into public.pharmacy_order_events (order_id, actor_id, previous_status, new_status)
  values (p_order_id, p_actor_id, selected_order.status, p_next_status);

  if p_next_status = 'canceled' then
    for item in
      select inventory_id, quantity from public.pharmacy_order_items
      where order_id = p_order_id order by inventory_id
    loop
      update public.pharmacy_inventory
      set stock_quantity = stock_quantity + item.quantity, updated_at = now()
      where id = item.inventory_id and pharmacy_id = selected_order.pharmacy_id;
      insert into public.pharmacy_inventory_events (
        pharmacy_id, inventory_id, actor_id, event_type, quantity_delta, note
      ) values (
        selected_order.pharmacy_id, item.inventory_id, p_actor_id, 'restored', item.quantity, 'إعادة مخزون طلب ملغى'
      );
    end loop;
  end if;
end;
$$;

revoke all on function public.place_pharmacy_order(text, text, jsonb, text, text, text)
  from public, anon, authenticated;
grant execute on function public.place_pharmacy_order(text, text, jsonb, text, text, text)
  to service_role;
revoke all on function public.save_pharmacy_inventory(text, uuid, text, text, integer, integer, boolean)
  from public, anon, authenticated;
grant execute on function public.save_pharmacy_inventory(text, uuid, text, text, integer, integer, boolean)
  to service_role;
revoke all on function public.transition_pharmacy_order(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.transition_pharmacy_order(uuid, text, text, text)
  to service_role;
