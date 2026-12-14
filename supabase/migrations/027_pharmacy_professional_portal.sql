alter table public.profiles
  add column if not exists municipality text,
  add column if not exists pharmacy_responsible_name text,
  add column if not exists pharmacy_license_number text,
  add column if not exists pharmacy_license_type text,
  add column if not exists pharmacy_working_hours text,
  add column if not exists pharmacy_on_call_hours text,
  add column if not exists pharmacy_logo_path text,
  add column if not exists pharmacy_verification_state text
    check (pharmacy_verification_state in ('pending', 'verified', 'rejected', 'documents_required'));

alter table public.pharmacy_inventory
  add column if not exists dci text not null default '',
  add column if not exists active_ingredient text not null default '',
  add column if not exists concentration text not null default '',
  add column if not exists dosage_form text not null default '',
  add column if not exists package_size text not null default '',
  add column if not exists manufacturer text not null default '',
  add column if not exists barcode text not null default '',
  add column if not exists purchase_price_dzd integer not null default 0 check (purchase_price_dzd between 0 and 100000000),
  add column if not exists minimum_stock integer not null default 0 check (minimum_stock between 0 and 100000),
  add column if not exists maximum_stock integer not null default 100000 check (maximum_stock between 0 and 100000),
  add column if not exists storage_location text not null default '',
  add column if not exists legal_category text not null default '',
  add column if not exists archived_at timestamptz;

create index if not exists pharmacy_inventory_barcode_idx
  on public.pharmacy_inventory (pharmacy_id, barcode)
  where barcode <> '';
create index if not exists pharmacy_inventory_dci_idx
  on public.pharmacy_inventory (pharmacy_id, dci)
  where dci <> '';

create table public.pharmacy_suppliers (
  id uuid primary key default gen_random_uuid(),
  pharmacy_id text not null references public.profiles(user_id) on delete cascade,
  name text not null check (length(trim(name)) between 2 and 160),
  phone text check (phone is null or length(phone) between 6 and 32),
  email text check (email is null or length(email) between 5 and 254),
  address text check (address is null or length(address) <= 500),
  balance_dzd bigint not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (pharmacy_id, name)
);

create table public.pharmacy_lots (
  id uuid primary key default gen_random_uuid(),
  pharmacy_id text not null references public.profiles(user_id) on delete cascade,
  inventory_id uuid not null,
  supplier_id uuid references public.pharmacy_suppliers(id) on delete restrict,
  lot_number text not null check (length(trim(lot_number)) between 1 and 100),
  quantity integer not null default 0 check (quantity between 0 and 100000),
  purchase_price_dzd integer not null check (purchase_price_dzd between 0 and 100000000),
  expiry_date date,
  storage_location text not null default '',
  status text not null default 'available' check (status in ('available', 'expired', 'damaged', 'depleted')),
  received_at timestamptz not null default now(),
  unique (id, pharmacy_id),
  unique (pharmacy_id, inventory_id, lot_number),
  foreign key (inventory_id, pharmacy_id) references public.pharmacy_inventory(id, pharmacy_id)
);
create index pharmacy_lots_fefo_idx
  on public.pharmacy_lots (pharmacy_id, inventory_id, expiry_date, received_at);

create table public.pharmacy_purchase_invoices (
  id uuid primary key default gen_random_uuid(),
  pharmacy_id text not null references public.profiles(user_id) on delete cascade,
  supplier_id uuid not null references public.pharmacy_suppliers(id) on delete restrict,
  invoice_number text not null check (length(trim(invoice_number)) between 1 and 100),
  invoice_date date not null,
  total_dzd bigint not null check (total_dzd between 0 and 100000000000),
  status text not null default 'approved' check (status in ('draft', 'approved', 'canceled')),
  created_by text not null references public.profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (pharmacy_id, supplier_id, invoice_number)
);

create table public.pharmacy_purchase_invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.pharmacy_purchase_invoices(id) on delete cascade,
  inventory_id uuid not null references public.pharmacy_inventory(id) on delete restrict,
  lot_id uuid not null references public.pharmacy_lots(id) on delete restrict,
  quantity integer not null check (quantity between 1 and 100000),
  purchase_price_dzd integer not null check (purchase_price_dzd between 0 and 100000000),
  unique (invoice_id, inventory_id, lot_id)
);

create table public.pharmacy_stock_movements (
  id uuid primary key default gen_random_uuid(),
  pharmacy_id text not null references public.profiles(user_id) on delete cascade,
  inventory_id uuid not null,
  lot_id uuid,
  actor_id text not null references public.profiles(user_id) on delete restrict,
  movement_type text not null check (movement_type in (
    'purchase', 'sale', 'sale_correction', 'return_customer',
    'return_supplier', 'damaged', 'expired', 'transfer', 'stocktake', 'adjustment'
  )),
  quantity_delta integer not null,
  previous_quantity integer not null,
  new_quantity integer not null,
  reason text not null default '' check (length(reason) <= 500),
  reference_id uuid,
  created_at timestamptz not null default now(),
  foreign key (inventory_id, pharmacy_id) references public.pharmacy_inventory(id, pharmacy_id)
);
create index pharmacy_stock_movements_owner_created_idx
  on public.pharmacy_stock_movements (pharmacy_id, created_at desc);

create table public.pharmacy_counter_sales (
  id uuid primary key default gen_random_uuid(),
  pharmacy_id text not null references public.profiles(user_id) on delete cascade,
  actor_id text not null references public.profiles(user_id) on delete restrict,
  payment_method text not null check (payment_method in ('cash', 'card', 'bank_transfer', 'other')),
  total_dzd bigint not null check (total_dzd between 0 and 100000000000),
  status text not null default 'completed' check (status in ('completed', 'corrected', 'canceled')),
  corrected_by text references public.profiles(user_id) on delete restrict,
  correction_reason text,
  corrected_at timestamptz,
  created_at timestamptz not null default now()
);
create index pharmacy_counter_sales_owner_created_idx
  on public.pharmacy_counter_sales (pharmacy_id, created_at desc);

create table public.pharmacy_counter_sale_lines (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.pharmacy_counter_sales(id) on delete restrict,
  inventory_id uuid not null references public.pharmacy_inventory(id) on delete restrict,
  lot_id uuid,
  name_snapshot text not null,
  quantity integer not null check (quantity between 1 and 100000),
  sale_price_dzd integer not null check (sale_price_dzd between 1 and 100000000)
);

create table public.pharmacy_cash_sessions (
  id uuid primary key default gen_random_uuid(),
  pharmacy_id text not null references public.profiles(user_id) on delete cascade,
  actor_id text not null references public.profiles(user_id) on delete restrict,
  opening_balance_dzd bigint not null check (opening_balance_dzd >= 0),
  expected_closing_dzd bigint,
  actual_closing_dzd bigint,
  variance_dzd bigint,
  status text not null default 'open' check (status in ('open', 'closed')),
  opened_at timestamptz not null default now(),
  closed_at timestamptz
);

create table public.pharmacy_cash_movements (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.pharmacy_cash_sessions(id) on delete cascade,
  pharmacy_id text not null references public.profiles(user_id) on delete cascade,
  actor_id text not null references public.profiles(user_id) on delete restrict,
  movement_type text not null check (movement_type in ('sale', 'expense', 'withdrawal', 'deposit', 'adjustment')),
  amount_dzd bigint not null check (amount_dzd >= 0),
  reference_id uuid,
  note text not null default '' check (length(note) <= 500),
  created_at timestamptz not null default now()
);

create table public.pharmacy_stocktakes (
  id uuid primary key default gen_random_uuid(),
  pharmacy_id text not null references public.profiles(user_id) on delete cascade,
  actor_id text not null references public.profiles(user_id) on delete restrict,
  scope text not null check (scope in ('full', 'category', 'product', 'lot', 'location')),
  status text not null default 'draft' check (status in ('draft', 'approved', 'canceled')),
  notes text not null default '',
  approved_by text references public.profiles(user_id) on delete restrict,
  approved_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.pharmacy_stocktake_lines (
  id uuid primary key default gen_random_uuid(),
  stocktake_id uuid not null references public.pharmacy_stocktakes(id) on delete cascade,
  inventory_id uuid not null references public.pharmacy_inventory(id) on delete restrict,
  lot_id uuid,
  theoretical_quantity integer not null check (theoretical_quantity >= 0),
  physical_quantity integer not null check (physical_quantity >= 0),
  difference_quantity integer not null,
  reason text not null default '' check (length(reason) <= 500)
);

create table public.pharmacy_returns (
  id uuid primary key default gen_random_uuid(),
  pharmacy_id text not null references public.profiles(user_id) on delete cascade,
  actor_id text not null references public.profiles(user_id) on delete restrict,
  direction text not null check (direction in ('customer', 'supplier')),
  inventory_id uuid not null,
  lot_id uuid,
  quantity integer not null check (quantity between 1 and 100000),
  reason text not null check (length(trim(reason)) between 3 and 500),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  approved_by text references public.profiles(user_id) on delete restrict,
  created_at timestamptz not null default now()
);

create table public.pharmacy_staff_memberships (
  id uuid primary key default gen_random_uuid(),
  pharmacy_id text not null references public.profiles(user_id) on delete cascade,
  staff_id text not null references public.profiles(user_id) on delete cascade,
  role text not null check (role in ('responsible_pharmacist', 'assistant_pharmacist', 'cashier', 'stock_manager', 'accountant')),
  permissions text[] not null default '{}',
  status text not null default 'active' check (status in ('active', 'revoked')),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (pharmacy_id, staff_id)
);

alter table public.pharmacy_suppliers enable row level security;
alter table public.pharmacy_lots enable row level security;
alter table public.pharmacy_purchase_invoices enable row level security;
alter table public.pharmacy_purchase_invoice_lines enable row level security;
alter table public.pharmacy_stock_movements enable row level security;
alter table public.pharmacy_counter_sales enable row level security;
alter table public.pharmacy_counter_sale_lines enable row level security;
alter table public.pharmacy_cash_sessions enable row level security;
alter table public.pharmacy_cash_movements enable row level security;
alter table public.pharmacy_stocktakes enable row level security;
alter table public.pharmacy_stocktake_lines enable row level security;
alter table public.pharmacy_returns enable row level security;
alter table public.pharmacy_staff_memberships enable row level security;

revoke all on
  public.pharmacy_suppliers, public.pharmacy_lots, public.pharmacy_purchase_invoices,
  public.pharmacy_purchase_invoice_lines, public.pharmacy_stock_movements,
  public.pharmacy_counter_sales, public.pharmacy_counter_sale_lines,
  public.pharmacy_cash_sessions, public.pharmacy_cash_movements,
  public.pharmacy_stocktakes, public.pharmacy_stocktake_lines, public.pharmacy_returns,
  public.pharmacy_staff_memberships
  from public, anon, authenticated;
grant all on
  public.pharmacy_suppliers, public.pharmacy_lots, public.pharmacy_purchase_invoices,
  public.pharmacy_purchase_invoice_lines, public.pharmacy_stock_movements,
  public.pharmacy_counter_sales, public.pharmacy_counter_sale_lines,
  public.pharmacy_cash_sessions, public.pharmacy_cash_movements,
  public.pharmacy_stocktakes, public.pharmacy_stocktake_lines, public.pharmacy_returns,
  public.pharmacy_staff_memberships
  to service_role;

create or replace function public.save_pharmacy_product(
  p_pharmacy_id text,
  p_inventory_id uuid,
  p_name text,
  p_category text,
  p_dci text,
  p_active_ingredient text,
  p_concentration text,
  p_dosage_form text,
  p_package_size text,
  p_manufacturer text,
  p_barcode text,
  p_purchase_price_dzd integer,
  p_sale_price_dzd integer,
  p_minimum_stock integer,
  p_maximum_stock integer,
  p_storage_location text,
  p_legal_category text,
  p_active boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  saved_id uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Pharmacy product writes require the service role';
  end if;
  if p_name is null or length(trim(p_name)) not between 2 and 160
    or p_sale_price_dzd not between 1 and 100000000
    or p_purchase_price_dzd not between 0 and 100000000
    or p_minimum_stock not between 0 and 100000
    or p_maximum_stock not between p_minimum_stock and 100000
    or p_barcode is null or length(p_barcode) > 100 then
    raise exception using errcode = '22023', message = 'بيانات الدواء غير صالحة';
  end if;
  if p_inventory_id is null then
    insert into public.pharmacy_inventory (
      pharmacy_id, name, category, stock_quantity, price_dzd, dci, active_ingredient,
      concentration, dosage_form, package_size, manufacturer, barcode,
      purchase_price_dzd, minimum_stock, maximum_stock, storage_location,
      legal_category, active
    ) values (
      p_pharmacy_id, trim(p_name), coalesce(trim(p_category), ''), 0, p_sale_price_dzd,
      coalesce(trim(p_dci), ''), coalesce(trim(p_active_ingredient), ''),
      coalesce(trim(p_concentration), ''), coalesce(trim(p_dosage_form), ''),
      coalesce(trim(p_package_size), ''), coalesce(trim(p_manufacturer), ''),
      coalesce(trim(p_barcode), ''), p_purchase_price_dzd, p_minimum_stock,
      p_maximum_stock, coalesce(trim(p_storage_location), ''),
      coalesce(trim(p_legal_category), ''), p_active
    ) returning id into saved_id;
  else
    update public.pharmacy_inventory
    set name = trim(p_name), category = coalesce(trim(p_category), ''),
      price_dzd = p_sale_price_dzd, dci = coalesce(trim(p_dci), ''),
      active_ingredient = coalesce(trim(p_active_ingredient), ''),
      concentration = coalesce(trim(p_concentration), ''),
      dosage_form = coalesce(trim(p_dosage_form), ''),
      package_size = coalesce(trim(p_package_size), ''),
      manufacturer = coalesce(trim(p_manufacturer), ''),
      barcode = coalesce(trim(p_barcode), ''),
      purchase_price_dzd = p_purchase_price_dzd,
      minimum_stock = p_minimum_stock, maximum_stock = p_maximum_stock,
      storage_location = coalesce(trim(p_storage_location), ''),
      legal_category = coalesce(trim(p_legal_category), ''),
      active = p_active, updated_at = now()
    where id = p_inventory_id and pharmacy_id = p_pharmacy_id
    returning id into saved_id;
    if saved_id is null then
      raise exception using errcode = 'P0002', message = 'الدواء غير موجود في مخزون هذه الصيدلية';
    end if;
  end if;
  return saved_id;
end;
$$;

revoke all on function public.save_pharmacy_product(text, uuid, text, text, text, text, text, text, text, text, text, integer, integer, integer, integer, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.save_pharmacy_product(text, uuid, text, text, text, text, text, text, text, text, text, integer, integer, integer, integer, text, text, boolean)
  to service_role;

create or replace function public.save_pharmacy_supplier(
  p_pharmacy_id text,
  p_supplier_id uuid,
  p_name text,
  p_phone text,
  p_email text,
  p_address text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  saved_id uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Pharmacy supplier writes require the service role';
  end if;
  if p_name is null or length(trim(p_name)) not between 2 and 160 then
    raise exception using errcode = '22023', message = 'اسم المورد غير صالح';
  end if;
  if p_supplier_id is null then
    insert into public.pharmacy_suppliers (pharmacy_id, name, phone, email, address)
    values (p_pharmacy_id, trim(p_name), nullif(trim(p_phone), ''),
      nullif(trim(p_email), ''), nullif(trim(p_address), ''))
    returning id into saved_id;
  else
    update public.pharmacy_suppliers
    set name = trim(p_name), phone = nullif(trim(p_phone), ''),
      email = nullif(trim(p_email), ''), address = nullif(trim(p_address), ''),
      updated_at = now()
    where id = p_supplier_id and pharmacy_id = p_pharmacy_id
    returning id into saved_id;
  end if;
  return saved_id;
end;
$$;

revoke all on function public.save_pharmacy_supplier(text, uuid, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.save_pharmacy_supplier(text, uuid, text, text, text, text)
  to service_role;

create or replace function public.receive_pharmacy_purchase(
  p_pharmacy_id text,
  p_actor_id text,
  p_supplier_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_items jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  invoice_id uuid;
  item record;
  product public.pharmacy_inventory%rowtype;
  lot_id uuid;
  total_amount bigint := 0;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Stock receipt requires the service role';
  end if;
  if p_invoice_number is null or length(trim(p_invoice_number)) not between 1 and 100
    or jsonb_typeof(p_items) is distinct from 'array'
    or jsonb_array_length(p_items) not between 1 and 100 then
    raise exception using errcode = '22023', message = 'بيانات الاستلام غير صالحة';
  end if;
  if not exists (
    select 1 from public.pharmacy_suppliers
    where id = p_supplier_id and pharmacy_id = p_pharmacy_id
  ) then
    raise exception using errcode = 'P0002', message = 'المورد غير موجود';
  end if;

  insert into public.pharmacy_purchase_invoices (
    pharmacy_id, supplier_id, invoice_number, invoice_date, total_dzd, created_by
  ) values (
    p_pharmacy_id, p_supplier_id, trim(p_invoice_number),
    p_invoice_date, 0, p_actor_id
  ) returning id into invoice_id;

  for item in
    select * from jsonb_to_recordset(p_items) as x(
      inventory_id uuid,
      lot_number text,
      quantity integer,
      purchase_price_dzd integer,
      expiry_date date,
      storage_location text
    )
  loop
    if item.quantity not between 1 and 100000
      or item.purchase_price_dzd not between 0 and 100000000
      or item.lot_number is null or length(trim(item.lot_number)) not between 1 and 100 then
      raise exception using errcode = '22023', message = 'بيانات سطر الاستلام غير صالحة';
    end if;
    select * into product
    from public.pharmacy_inventory
    where id = item.inventory_id and pharmacy_id = p_pharmacy_id
    for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'أحد الأدوية غير موجود';
    end if;

    insert into public.pharmacy_lots (
      pharmacy_id, inventory_id, supplier_id, lot_number, quantity,
      purchase_price_dzd, expiry_date, storage_location
    ) values (
      p_pharmacy_id, product.id, p_supplier_id, trim(item.lot_number), item.quantity,
      item.purchase_price_dzd, item.expiry_date, coalesce(trim(item.storage_location), product.storage_location)
    )
    on conflict (pharmacy_id, inventory_id, lot_number) do update
    set quantity = public.pharmacy_lots.quantity + excluded.quantity,
      purchase_price_dzd = excluded.purchase_price_dzd,
      expiry_date = excluded.expiry_date,
      storage_location = excluded.storage_location,
      status = 'available'
    returning id into lot_id;

    update public.pharmacy_inventory
    set stock_quantity = stock_quantity + item.quantity,
      purchase_price_dzd = item.purchase_price_dzd,
      updated_at = now()
    where id = product.id;

    insert into public.pharmacy_purchase_invoice_lines (
      invoice_id, inventory_id, lot_id, quantity, purchase_price_dzd
    ) values (
      invoice_id, product.id, lot_id, item.quantity, item.purchase_price_dzd
    );
    insert into public.pharmacy_stock_movements (
      pharmacy_id, inventory_id, lot_id, actor_id, movement_type,
      quantity_delta, previous_quantity, new_quantity, reason, reference_id
    ) values (
      p_pharmacy_id, product.id, lot_id, p_actor_id, 'purchase',
      item.quantity, product.stock_quantity, product.stock_quantity + item.quantity,
      'استلام فاتورة مورد', invoice_id
    );
    total_amount := total_amount + item.quantity::bigint * item.purchase_price_dzd;
  end loop;

  update public.pharmacy_purchase_invoices
  set total_dzd = total_amount
  where id = invoice_id;
  return invoice_id;
end;
$$;

revoke all on function public.receive_pharmacy_purchase(text, text, uuid, text, date, jsonb)
  from public, anon, authenticated;
grant execute on function public.receive_pharmacy_purchase(text, text, uuid, text, date, jsonb)
  to service_role;

create or replace function public.record_pharmacy_counter_sale(
  p_pharmacy_id text,
  p_actor_id text,
  p_payment_method text,
  p_items jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  sale_id uuid;
  item record;
  lot record;
  product public.pharmacy_inventory%rowtype;
  quantity_left integer;
  total_amount bigint := 0;
  sale_price integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Counter sales require the service role';
  end if;
  if p_payment_method not in ('cash', 'card', 'bank_transfer', 'other')
    or jsonb_typeof(p_items) is distinct from 'array'
    or jsonb_array_length(p_items) not between 1 and 100 then
    raise exception using errcode = '22023', message = 'بيانات البيع غير صالحة';
  end if;

  insert into public.pharmacy_counter_sales (
    pharmacy_id, actor_id, payment_method, total_dzd
  ) values (p_pharmacy_id, p_actor_id, p_payment_method, 0)
  returning id into sale_id;

  for item in
    select * from jsonb_to_recordset(p_items) as x(
      inventory_id uuid,
      quantity integer,
      sale_price_dzd integer
    )
  loop
    if item.quantity not between 1 and 100000
      or item.sale_price_dzd not between 1 and 100000000 then
      raise exception using errcode = '22023', message = 'كمية البيع أو السعر غير صالح';
    end if;
    select * into product
    from public.pharmacy_inventory
    where id = item.inventory_id and pharmacy_id = p_pharmacy_id and active
      and archived_at is null
    for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'الدواء غير متاح للبيع';
    end if;
    if product.stock_quantity < item.quantity then
      raise exception using errcode = 'P0001', message = 'الكمية غير متوفرة';
    end if;
    sale_price := item.sale_price_dzd;
    quantity_left := item.quantity;

    for lot in
      select * from public.pharmacy_lots
      where pharmacy_id = p_pharmacy_id
        and inventory_id = product.id
        and status = 'available'
        and quantity > 0
        and (expiry_date is null or expiry_date >= current_date)
      order by expiry_date asc nulls last, received_at asc
      for update
    loop
      exit when quantity_left = 0;
      declare
        used_quantity integer := least(quantity_left, lot.quantity);
      begin
        update public.pharmacy_lots
        set quantity = quantity - used_quantity,
          status = case when quantity - used_quantity = 0 then 'depleted' else status end
        where id = lot.id;
        insert into public.pharmacy_counter_sale_lines (
          sale_id, inventory_id, lot_id, name_snapshot, quantity, sale_price_dzd
        ) values (
          sale_id, product.id, lot.id, product.name, used_quantity, sale_price
        );
        insert into public.pharmacy_stock_movements (
          pharmacy_id, inventory_id, lot_id, actor_id, movement_type,
          quantity_delta, previous_quantity, new_quantity, reason, reference_id
        ) values (
          p_pharmacy_id, product.id, lot.id, p_actor_id, 'sale',
          -used_quantity,
          product.stock_quantity + quantity_left,
          product.stock_quantity + quantity_left - used_quantity,
          'بيع فعلي في الصيدلية', sale_id
        );
        quantity_left := quantity_left - used_quantity;
      end;
    end loop;

    if quantity_left > 0 then
      raise exception using errcode = 'P0001', message = 'لا يوجد دفعات متاحة وصالحة لهذه الكمية';
    end if;
    update public.pharmacy_inventory
    set stock_quantity = stock_quantity - item.quantity, updated_at = now()
    where id = product.id;
    total_amount := total_amount + item.quantity::bigint * sale_price;
  end loop;

  update public.pharmacy_counter_sales set total_dzd = total_amount where id = sale_id;
  return sale_id;
end;
$$;

revoke all on function public.record_pharmacy_counter_sale(text, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.record_pharmacy_counter_sale(text, text, text, jsonb)
  to service_role;

create or replace view public.public_professional_directory
with (security_barrier = true)
as
  select full_name as display_name, category, wilaya, specialty,
         pharmacy_address as address, latitude, longitude,
         municipality,
         pharmacy_responsible_name as responsible_name,
         pharmacy_working_hours as working_hours,
         pharmacy_on_call_hours as on_call_hours,
         pharmacy_logo_path as logo_path
  from public.profiles
  where category in ('doctor', 'lab', 'pharmacy', 'radiology')
    and status = 'ready'
    and directory_visible;
