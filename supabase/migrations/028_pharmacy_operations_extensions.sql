create or replace function public.save_pharmacy_profile(
  p_pharmacy_id text,
  p_full_name text,
  p_responsible_name text,
  p_phone text,
  p_email text,
  p_wilaya text,
  p_municipality text,
  p_address text,
  p_latitude double precision,
  p_longitude double precision,
  p_license_number text,
  p_license_type text,
  p_working_hours text,
  p_on_call_hours text,
  p_directory_visible boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Pharmacy profile writes require the service role';
  end if;
  if p_full_name is null or length(trim(p_full_name)) not between 2 and 160
    or p_address is null or length(trim(p_address)) not between 5 and 500
    or (p_latitude is not null and p_latitude not between -90 and 90)
    or (p_longitude is not null and p_longitude not between -180 and 180) then
    raise exception using errcode = '22023', message = 'بيانات ملف الصيدلية غير صالحة';
  end if;
  update public.profiles
  set full_name = trim(p_full_name),
    phone = nullif(trim(p_phone), ''),
    email = nullif(trim(p_email), ''),
    wilaya = nullif(trim(p_wilaya), ''),
    municipality = nullif(trim(p_municipality), ''),
    pharmacy_address = trim(p_address),
    latitude = p_latitude,
    longitude = p_longitude,
    pharmacy_responsible_name = nullif(trim(p_responsible_name), ''),
    pharmacy_license_number = nullif(trim(p_license_number), ''),
    pharmacy_license_type = nullif(trim(p_license_type), ''),
    pharmacy_working_hours = nullif(trim(p_working_hours), ''),
    pharmacy_on_call_hours = nullif(trim(p_on_call_hours), ''),
    directory_visible = p_directory_visible,
    location_updated_at = case when p_latitude is not null and p_longitude is not null then now() else location_updated_at end,
    updated_at = now()
  where user_id = p_pharmacy_id
    and category = 'pharmacy'
    and status = 'ready';
  if not found then
    raise exception using errcode = '42501', message = 'حساب الصيدلية غير معتمد';
  end if;
end;
$$;

revoke all on function public.save_pharmacy_profile(text, text, text, text, text, text, text, text, double precision, double precision, text, text, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.save_pharmacy_profile(text, text, text, text, text, text, text, text, double precision, double precision, text, text, text, text, boolean)
  to service_role;

create or replace function public.open_pharmacy_cash_session(
  p_pharmacy_id text,
  p_actor_id text,
  p_opening_balance_dzd bigint
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  session_id uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Cash sessions require the service role';
  end if;
  if p_opening_balance_dzd < 0 then
    raise exception using errcode = '22023', message = 'الرصيد الافتتاحي غير صالح';
  end if;
  if exists (
    select 1 from public.pharmacy_cash_sessions
    where pharmacy_id = p_pharmacy_id and status = 'open'
  ) then
    raise exception using errcode = '23505', message = 'يوجد صندوق مفتوح بالفعل';
  end if;
  insert into public.pharmacy_cash_sessions (
    pharmacy_id, actor_id, opening_balance_dzd
  ) values (p_pharmacy_id, p_actor_id, p_opening_balance_dzd)
  returning id into session_id;
  return session_id;
end;
$$;

revoke all on function public.open_pharmacy_cash_session(text, text, bigint)
  from public, anon, authenticated;
grant execute on function public.open_pharmacy_cash_session(text, text, bigint)
  to service_role;

create or replace function public.record_pharmacy_stocktake(
  p_pharmacy_id text,
  p_actor_id text,
  p_scope text,
  p_notes text,
  p_lines jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  stocktake_id uuid;
  line record;
  product public.pharmacy_inventory%rowtype;
  physical_quantity integer;
  difference_quantity integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Stocktakes require the service role';
  end if;
  if p_scope not in ('full', 'category', 'product', 'lot', 'location')
    or jsonb_typeof(p_lines) is distinct from 'array'
    or jsonb_array_length(p_lines) not between 1 and 1000 then
    raise exception using errcode = '22023', message = 'بيانات الجرد غير صالحة';
  end if;
  insert into public.pharmacy_stocktakes (
    pharmacy_id, actor_id, scope, notes, status
  ) values (
    p_pharmacy_id, p_actor_id, p_scope, coalesce(trim(p_notes), ''), 'approved'
  ) returning id into stocktake_id;

  for line in
    select * from jsonb_to_recordset(p_lines) as x(
      inventory_id uuid,
      lot_id uuid,
      physical_quantity integer,
      reason text
    )
  loop
    if line.inventory_id is null or line.physical_quantity not between 0 and 100000 then
      raise exception using errcode = '22023', message = 'سطر الجرد غير صالح';
    end if;
    select * into product
    from public.pharmacy_inventory
    where id = line.inventory_id and pharmacy_id = p_pharmacy_id
    for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'أحد الأدوية غير موجود';
    end if;
    physical_quantity := line.physical_quantity;
    difference_quantity := physical_quantity - product.stock_quantity;
    insert into public.pharmacy_stocktake_lines (
      stocktake_id, inventory_id, lot_id, theoretical_quantity,
      physical_quantity, difference_quantity, reason
    ) values (
      stocktake_id, product.id, line.lot_id, product.stock_quantity,
      physical_quantity, difference_quantity, coalesce(trim(line.reason), '')
    );
    update public.pharmacy_inventory
    set stock_quantity = physical_quantity, updated_at = now()
    where id = product.id;
    insert into public.pharmacy_stock_movements (
      pharmacy_id, inventory_id, lot_id, actor_id, movement_type,
      quantity_delta, previous_quantity, new_quantity, reason, reference_id
    ) values (
      p_pharmacy_id, product.id, line.lot_id, p_actor_id, 'stocktake',
      difference_quantity, product.stock_quantity, physical_quantity,
      coalesce(trim(line.reason), 'اعتماد جرد مخزون'), stocktake_id
    );
  end loop;
  return stocktake_id;
end;
$$;

revoke all on function public.record_pharmacy_stocktake(text, text, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.record_pharmacy_stocktake(text, text, text, text, jsonb)
  to service_role;

create or replace function public.record_pharmacy_return(
  p_pharmacy_id text,
  p_actor_id text,
  p_direction text,
  p_inventory_id uuid,
  p_lot_id uuid,
  p_quantity integer,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  return_id uuid;
  product public.pharmacy_inventory%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Returns require the service role';
  end if;
  if p_direction not in ('customer', 'supplier')
    or p_quantity not between 1 and 100000
    or p_reason is null or length(trim(p_reason)) not between 3 and 500 then
    raise exception using errcode = '22023', message = 'بيانات الإرجاع غير صالحة';
  end if;
  select * into product
  from public.pharmacy_inventory
  where id = p_inventory_id and pharmacy_id = p_pharmacy_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'الدواء غير موجود';
  end if;
  if p_direction = 'supplier' and product.stock_quantity < p_quantity then
    raise exception using errcode = 'P0001', message = 'الكمية غير متوفرة للإرجاع للمورد';
  end if;
  insert into public.pharmacy_returns (
    pharmacy_id, actor_id, direction, inventory_id, lot_id, quantity, reason, status
  ) values (
    p_pharmacy_id, p_actor_id, p_direction, p_inventory_id, p_lot_id,
    p_quantity, trim(p_reason), 'pending'
  ) returning id into return_id;
  return return_id;
end;
$$;

revoke all on function public.record_pharmacy_return(text, text, text, uuid, uuid, integer, text)
  from public, anon, authenticated;
grant execute on function public.record_pharmacy_return(text, text, text, uuid, uuid, integer, text)
  to service_role;
