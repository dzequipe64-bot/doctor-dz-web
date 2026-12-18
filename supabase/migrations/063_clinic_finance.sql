-- Phase 8a: price catalogue, invoices, payments and expenses of a clinic.
-- Full finance: owner, general director, administrator, accountant. The medical secretary only invoices and collects.
-- Nothing is deleted: invoices, payments and expenses are canceled and stay in the history.

create table public.clinic_price_items (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  name text not null check (length(name) between 2 and 150),
  price_dzd integer not null check (price_dzd between 0 and 100000000),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index clinic_price_items_name_idx on public.clinic_price_items (facility_id, lower(name));

create table public.clinic_invoices (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  number integer not null,
  patient_id uuid not null references public.clinic_patients(id) on delete cascade,
  member_id uuid references public.facility_members(id) on delete set null,
  -- Kept at invoicing time so later moves of a doctor do not rewrite department statistics.
  department_id uuid references public.clinic_departments(id) on delete set null,
  lines jsonb not null check (jsonb_typeof(lines) = 'array'),
  total_dzd bigint not null check (total_dzd > 0),
  note text not null default '' check (length(note) <= 500),
  status text not null default 'issued' check (status in ('issued', 'canceled')),
  created_by text not null,
  created_at timestamptz not null default now(),
  canceled_at timestamptz,
  unique (facility_id, number)
);
create index clinic_invoices_facility_idx on public.clinic_invoices (facility_id, created_at desc);

create table public.clinic_payments (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  invoice_id uuid not null references public.clinic_invoices(id) on delete cascade,
  amount_dzd bigint not null check (amount_dzd > 0),
  method text not null check (method in ('cash', 'ccp', 'card', 'other')),
  paid_at timestamptz not null default now(),
  created_by text not null,
  canceled_at timestamptz
);
create index clinic_payments_invoice_idx on public.clinic_payments (invoice_id);
create index clinic_payments_facility_idx on public.clinic_payments (facility_id, paid_at);

create table public.clinic_expenses (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  label text not null check (length(label) between 2 and 150),
  category text not null default '' check (length(category) <= 80),
  amount_dzd integer not null check (amount_dzd between 1 and 100000000),
  spent_on date not null check (spent_on between date '2000-01-01' and date '2100-01-01'),
  created_by text not null,
  created_at timestamptz not null default now(),
  canceled_at timestamptz
);
create index clinic_expenses_facility_idx on public.clinic_expenses (facility_id, spent_on);

alter table public.clinic_price_items enable row level security;
alter table public.clinic_invoices enable row level security;
alter table public.clinic_payments enable row level security;
alter table public.clinic_expenses enable row level security;
revoke all on public.clinic_price_items, public.clinic_invoices, public.clinic_payments, public.clinic_expenses
  from public, anon, authenticated;
grant all on public.clinic_price_items, public.clinic_invoices, public.clinic_payments, public.clinic_expenses
  to service_role;

create or replace function public.clinic_finance_context(p_actor_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  base jsonb := public.clinic_context(p_actor_id, false);
  actor jsonb := public.facility_resolve_actor(p_actor_id);
  actor_role text := actor->>'role';
  full_access boolean;
begin
  full_access := (actor->>'is_owner')::boolean
    or actor_role in ('general_director', 'administrator', 'accountant');
  if not full_access and actor_role <> 'medical_secretary' then
    raise exception using errcode = '42501', message = 'Finance access is not permitted';
  end if;
  return jsonb_build_object('facility_id', base->>'facility_id', 'has_access', base->'has_access',
    'can_manage', full_access);
end;
$$;

create or replace function public.clinic_get_finance(p_actor_id text, p_month date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.clinic_finance_context(p_actor_id);
  clinic_id uuid := (context->>'facility_id')::uuid;
  manage boolean := (context->>'can_manage')::boolean;
  today date := (now() at time zone 'Africa/Algiers')::date;
  month_start date := date_trunc('month', coalesce(p_month, today))::date;
  month_end date := (date_trunc('month', coalesce(p_month, today)) + interval '1 month')::date;
  result jsonb;
begin
  result := jsonb_build_object(
    'has_access', context->'has_access',
    'can_manage', manage,
    'clinic', (select official_name from public.healthcare_facilities where id = clinic_id),
    'today_cash', (select coalesce(sum(amount_dzd), 0) from public.clinic_payments
      where facility_id = clinic_id and canceled_at is null and (paid_at at time zone 'Africa/Algiers')::date = today),
    'today_by_method', coalesce((
      select jsonb_object_agg(method, amount) from (
        select method, sum(amount_dzd) as amount from public.clinic_payments
        where facility_id = clinic_id and canceled_at is null and (paid_at at time zone 'Africa/Algiers')::date = today
        group by method
      ) m
    ), '{}'::jsonb),
    'price_items', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'price_dzd', i.price_dzd, 'active', i.active) order by i.name)
      from public.clinic_price_items i where i.facility_id = clinic_id
    ), '[]'::jsonb),
    'patients', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'file_number', p.file_number, 'full_name', p.full_name) order by p.full_name)
      from public.clinic_patients p where p.facility_id = clinic_id
    ), '[]'::jsonb),
    'doctors', coalesce((
      select jsonb_agg(jsonb_build_object('member_id', m.id, 'name', d.full_name) order by d.full_name)
      from public.facility_members m join public.profiles d on d.user_id = m.user_id
      where m.facility_id = clinic_id and m.role = 'doctor' and m.status = 'active'
    ), '[]'::jsonb),
    -- The month's invoices, plus every older one still waiting for money.
    'invoices', coalesce((
      select jsonb_agg(row_data order by number desc)
      from (
        select i.number, jsonb_build_object('id', i.id, 'number', i.number, 'patient', p.full_name,
          'file_number', p.file_number, 'doctor', d.full_name, 'lines', i.lines, 'note', i.note,
          'total_dzd', i.total_dzd, 'paid_dzd', paid.amount, 'status', i.status, 'created_at', i.created_at,
          'payments', coalesce((select jsonb_agg(jsonb_build_object('id', y.id, 'amount_dzd', y.amount_dzd,
              'method', y.method, 'paid_at', y.paid_at, 'canceled', y.canceled_at is not null) order by y.paid_at)
            from public.clinic_payments y where y.invoice_id = i.id), '[]'::jsonb)) as row_data
        from public.clinic_invoices i
        join public.clinic_patients p on p.id = i.patient_id
        left join public.facility_members m on m.id = i.member_id
        left join public.profiles d on d.user_id = m.user_id
        cross join lateral (select coalesce(sum(y.amount_dzd), 0) as amount from public.clinic_payments y
          where y.invoice_id = i.id and y.canceled_at is null) paid
        where i.facility_id = clinic_id and (
          (i.created_at at time zone 'Africa/Algiers')::date >= month_start
            and (i.created_at at time zone 'Africa/Algiers')::date < month_end
          or i.status = 'issued' and paid.amount < i.total_dzd)
        order by i.number desc
        limit 300
      ) rows
    ), '[]'::jsonb)
  );

  if not manage then return result; end if;

  return result || jsonb_build_object('report', jsonb_build_object(
    'billed', (select coalesce(sum(total_dzd), 0) from public.clinic_invoices
      where facility_id = clinic_id and status = 'issued'
        and (created_at at time zone 'Africa/Algiers')::date >= month_start
        and (created_at at time zone 'Africa/Algiers')::date < month_end),
    'collected', (select coalesce(sum(amount_dzd), 0) from public.clinic_payments
      where facility_id = clinic_id and canceled_at is null
        and (paid_at at time zone 'Africa/Algiers')::date >= month_start
        and (paid_at at time zone 'Africa/Algiers')::date < month_end),
    'outstanding', (select coalesce(sum(total_dzd), 0) from public.clinic_invoices
        where facility_id = clinic_id and status = 'issued')
      - (select coalesce(sum(y.amount_dzd), 0) from public.clinic_payments y
        join public.clinic_invoices i on i.id = y.invoice_id
        where i.facility_id = clinic_id and i.status = 'issued' and y.canceled_at is null),
    'spent', (select coalesce(sum(amount_dzd), 0) from public.clinic_expenses
      where facility_id = clinic_id and canceled_at is null and spent_on >= month_start and spent_on < month_end),
    'by_doctor', coalesce((
      select jsonb_agg(jsonb_build_object('name', name, 'count', total_count, 'billed', billed) order by billed desc)
      from (
        select d.full_name as name, count(*) as total_count, sum(i.total_dzd) as billed
        from public.clinic_invoices i
        left join public.facility_members m on m.id = i.member_id
        left join public.profiles d on d.user_id = m.user_id
        where i.facility_id = clinic_id and i.status = 'issued'
          and (i.created_at at time zone 'Africa/Algiers')::date >= month_start
          and (i.created_at at time zone 'Africa/Algiers')::date < month_end
        group by i.member_id, d.full_name
      ) g
    ), '[]'::jsonb),
    'by_department', coalesce((
      select jsonb_agg(jsonb_build_object('name', name, 'count', total_count, 'billed', billed) order by billed desc)
      from (
        select p.name, count(*) as total_count, sum(i.total_dzd) as billed
        from public.clinic_invoices i
        left join public.clinic_departments p on p.id = i.department_id
        where i.facility_id = clinic_id and i.status = 'issued'
          and (i.created_at at time zone 'Africa/Algiers')::date >= month_start
          and (i.created_at at time zone 'Africa/Algiers')::date < month_end
        group by i.department_id, p.name
      ) g
    ), '[]'::jsonb),
    'monthly', (
      select jsonb_agg(jsonb_build_object('month', to_char(m.month, 'YYYY-MM'),
        'collected', (select coalesce(sum(amount_dzd), 0) from public.clinic_payments
          where facility_id = clinic_id and canceled_at is null
            and date_trunc('month', paid_at at time zone 'Africa/Algiers') = m.month),
        'spent', (select coalesce(sum(amount_dzd), 0) from public.clinic_expenses
          where facility_id = clinic_id and canceled_at is null and date_trunc('month', spent_on::timestamp) = m.month)
      ) order by m.month)
      from generate_series(month_start::timestamp - interval '11 months', month_start::timestamp, interval '1 month') as m(month)
    ),
    'expenses', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'label', e.label, 'category', e.category,
        'amount_dzd', e.amount_dzd, 'spent_on', e.spent_on, 'canceled', e.canceled_at is not null)
        order by e.spent_on desc, e.created_at desc)
      from public.clinic_expenses e
      where e.facility_id = clinic_id and e.spent_on >= month_start and e.spent_on < month_end
    ), '[]'::jsonb)
  ));
end;
$$;

create or replace function public.clinic_finance_action(p_actor_id text, p_action text, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.clinic_finance_context(p_actor_id);
  clinic_id uuid := (context->>'facility_id')::uuid;
  manage boolean := (context->>'can_manage')::boolean;
  target uuid := nullif(p_data->>'id', '')::uuid;
  doctor uuid := nullif(p_data->>'member_id', '')::uuid;
  invoice public.clinic_invoices%rowtype;
  line jsonb;
  clean jsonb := '[]'::jsonb;
  total bigint := 0;
  qty integer;
  price integer;
  amount bigint;
  paid bigint;
begin
  if not (context->>'has_access')::boolean then
    raise exception using errcode = 'P0001', message = 'Trial or subscription is not active';
  end if;
  if not manage and p_action not in ('create_invoice', 'add_payment') then
    raise exception using errcode = '42501', message = 'This finance operation is not permitted';
  end if;

  if p_action = 'save_item' then
    if target is null then
      insert into public.clinic_price_items (facility_id, name, price_dzd)
      values (clinic_id, trim(p_data->>'name'), (p_data->>'price_dzd')::integer)
      returning id into target;
    else
      update public.clinic_price_items
      set name = trim(p_data->>'name'), price_dzd = (p_data->>'price_dzd')::integer,
        active = coalesce((p_data->>'active')::boolean, true)
      where id = target and facility_id = clinic_id;
      if not found then raise exception using errcode = 'P0002', message = 'Item not found'; end if;
    end if;

  elsif p_action = 'create_invoice' then
    if jsonb_typeof(p_data->'lines') is distinct from 'array'
      or jsonb_array_length(p_data->'lines') not between 1 and 30 then
      raise exception using errcode = '22023', message = 'An invoice needs between 1 and 30 lines';
    end if;
    for line in select value from jsonb_array_elements(p_data->'lines') loop
      qty := (line->>'qty')::integer;
      price := (line->>'unit_price')::integer;
      if length(trim(coalesce(line->>'name', ''))) not between 1 and 150
        or qty is null or qty not between 1 and 1000 or price is null or price not between 0 and 100000000 then
        raise exception using errcode = '22023', message = 'Invalid invoice line';
      end if;
      clean := clean || jsonb_build_object('name', trim(line->>'name'), 'qty', qty, 'unit_price', price);
      total := total + qty::bigint * price;
    end loop;
    if not exists (select 1 from public.clinic_patients where id = (p_data->>'patient_id')::uuid and facility_id = clinic_id) then
      raise exception using errcode = 'P0002', message = 'Patient not found';
    end if;
    if doctor is not null and not exists (select 1 from public.facility_members
      where id = doctor and facility_id = clinic_id and role = 'doctor' and status = 'active') then
      raise exception using errcode = 'P0002', message = 'Doctor not found';
    end if;
    -- One invoice number at a time per clinic.
    perform 1 from public.healthcare_facilities where id = clinic_id for update;
    insert into public.clinic_invoices (facility_id, number, patient_id, member_id, department_id, lines, total_dzd, note, created_by)
    values (clinic_id,
      (select coalesce(max(number), 0) + 1 from public.clinic_invoices where facility_id = clinic_id),
      (p_data->>'patient_id')::uuid, doctor,
      (select department_id from public.clinic_doctor_profiles where member_id = doctor),
      clean, total, trim(coalesce(p_data->>'note', '')), p_actor_id)
    returning id into target;

  elsif p_action in ('add_payment', 'cancel_invoice') then
    -- The invoice row is locked so two cashiers cannot collect the same remainder.
    select * into invoice from public.clinic_invoices where id = target and facility_id = clinic_id for update;
    if not found or invoice.status <> 'issued' then
      raise exception using errcode = 'P0002', message = 'Invoice not found';
    end if;
    select coalesce(sum(amount_dzd), 0) into paid from public.clinic_payments
    where invoice_id = invoice.id and canceled_at is null;
    if p_action = 'add_payment' then
      amount := (p_data->>'amount')::bigint;
      if amount is null or amount < 1 then
        raise exception using errcode = '22023', message = 'Invalid amount';
      end if;
      if amount > invoice.total_dzd - paid then
        raise exception using errcode = 'CL002', message = 'Amount exceeds what remains';
      end if;
      insert into public.clinic_payments (facility_id, invoice_id, amount_dzd, method, created_by)
      values (clinic_id, invoice.id, amount, p_data->>'method', p_actor_id);
    else
      if paid > 0 then
        raise exception using errcode = 'CL003', message = 'Cancel the payments first';
      end if;
      update public.clinic_invoices set status = 'canceled', canceled_at = now() where id = invoice.id;
    end if;

  elsif p_action = 'cancel_payment' then
    update public.clinic_payments set canceled_at = now()
    where id = target and facility_id = clinic_id and canceled_at is null;
    if not found then raise exception using errcode = 'P0002', message = 'Payment not found'; end if;

  elsif p_action = 'add_expense' then
    insert into public.clinic_expenses (facility_id, label, category, amount_dzd, spent_on, created_by)
    values (clinic_id, trim(p_data->>'label'), trim(coalesce(p_data->>'category', '')),
      (p_data->>'amount')::integer, (p_data->>'spent_on')::date, p_actor_id)
    returning id into target;

  elsif p_action = 'cancel_expense' then
    update public.clinic_expenses set canceled_at = now()
    where id = target and facility_id = clinic_id and canceled_at is null;
    if not found then raise exception using errcode = 'P0002', message = 'Expense not found'; end if;

  else
    raise exception using errcode = '22023', message = 'Unknown operation';
  end if;

  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values (clinic_id, p_actor_id, 'finance.' || p_action, target::text);
  return target;
end;
$$;

revoke all on function public.clinic_finance_context(text), public.clinic_get_finance(text, date),
  public.clinic_finance_action(text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.clinic_finance_context(text), public.clinic_get_finance(text, date),
  public.clinic_finance_action(text, text, jsonb)
  to service_role;
