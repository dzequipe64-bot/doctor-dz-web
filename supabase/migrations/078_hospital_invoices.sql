-- Hospital invoices (Phase 2h): invoices with lines and recorded payments in Algerian dinars (whole DZD).
-- No online payment: staff record cash, card, CCP or insurance payments by hand. Service-role only.
-- Lines never change after issue; a mistaken invoice is canceled (only when it has no payments) and reissued.

create table public.hospital_invoices (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  number integer not null,
  patient_name text not null check (length(trim(patient_name)) between 2 and 120),
  admission_id uuid references public.hospital_admissions(id) on delete set null,
  total bigint not null check (total > 0),
  paid bigint not null default 0 check (paid >= 0),
  status text not null default 'open' check (status in ('open', 'paid', 'canceled')),
  note text not null default '' check (length(note) <= 500),
  created_by text not null,
  created_at timestamptz not null default now(),
  check (paid <= total),
  check ((status = 'paid') = (paid = total)),
  unique (facility_id, number)
);
create index hospital_invoices_status_idx on public.hospital_invoices (facility_id, status, created_at desc);

create table public.hospital_invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.hospital_invoices(id) on delete cascade,
  description text not null check (length(trim(description)) between 2 and 200),
  quantity integer not null check (quantity between 1 and 10000),
  unit_price integer not null check (unit_price between 1 and 100000000)
);
create index hospital_invoice_lines_idx on public.hospital_invoice_lines (invoice_id);

create table public.hospital_invoice_payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.hospital_invoices(id) on delete cascade,
  amount bigint not null check (amount > 0),
  method text not null check (method in ('cash', 'card', 'ccp', 'insurance', 'other')),
  note text not null default '' check (length(note) <= 300),
  created_by text not null,
  created_at timestamptz not null default now()
);
create index hospital_invoice_payments_idx on public.hospital_invoice_payments (invoice_id, created_at);

alter table public.hospital_invoices enable row level security;
alter table public.hospital_invoice_lines enable row level security;
alter table public.hospital_invoice_payments enable row level security;
revoke all on public.hospital_invoices, public.hospital_invoice_lines, public.hospital_invoice_payments from public, anon, authenticated;
grant all on public.hospital_invoices, public.hospital_invoice_lines, public.hospital_invoice_payments to service_role;

-- Billing is limited to hospital managers, the accountant and the medical secretary.
create or replace function public.hospital_invoice_context(p_actor_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_context(p_actor_id, false);
  actor jsonb := public.facility_resolve_actor(p_actor_id);
begin
  if not ((context->>'can_manage')::boolean or actor->>'role' in ('accountant', 'medical_secretary')) then
    raise exception using errcode = '42501', message = 'Billing is not permitted';
  end if;
  return context;
end;
$$;

create or replace function public.hospital_invoice_list(p_actor_id text, p_status text, p_search text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_invoice_context(p_actor_id);
  facility uuid := (context->>'facility_id')::uuid;
  term text := '%' || lower(left(coalesce(trim(p_search), ''), 60)) || '%';
begin
  if p_status not in ('open', 'paid', 'canceled') then
    raise exception using errcode = '22023', message = 'Invalid status';
  end if;
  return jsonb_build_object(
    'summary', (select jsonb_build_object(
        'open', count(*) filter (where status = 'open'),
        'outstanding', coalesce(sum(total - paid) filter (where status = 'open'), 0),
        'collected_month', coalesce((select sum(p.amount) from public.hospital_invoice_payments p
          join public.hospital_invoices i2 on i2.id = p.invoice_id
          where i2.facility_id = facility and p.created_at >= date_trunc('month', now())), 0))
      from public.hospital_invoices where facility_id = facility),
    'items', coalesce((
      select jsonb_agg(to_jsonb(x)) from (
        select id, number, patient_name, total, paid, status, note, created_at
        from public.hospital_invoices
        where facility_id = facility and status = p_status and (lower(patient_name) like term or number::text like term)
        order by created_at desc limit 200
      ) x), '[]'::jsonb));
end;
$$;

create or replace function public.hospital_invoice_get(p_actor_id text, p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_invoice_context(p_actor_id);
  facility uuid := (context->>'facility_id')::uuid;
begin
  if not exists (select 1 from public.hospital_invoices where id = p_id and facility_id = facility) then
    raise exception using errcode = 'P0002', message = 'Invoice not found';
  end if;
  return jsonb_build_object(
    'lines', coalesce((select jsonb_agg(jsonb_build_object('description', l.description, 'quantity', l.quantity, 'unit_price', l.unit_price) order by l.description)
      from public.hospital_invoice_lines l where l.invoice_id = p_id), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('amount', p.amount, 'method', p.method, 'note', p.note, 'created_at', p.created_at) order by p.created_at)
      from public.hospital_invoice_payments p where p.invoice_id = p_id), '[]'::jsonb));
end;
$$;

-- p_data: patient_name, admission_id (optional), note, lines [{description, quantity, unit_price}]
create or replace function public.hospital_invoice_create(p_actor_id text, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_invoice_context(p_actor_id);
  facility uuid := (context->>'facility_id')::uuid;
  admission uuid := nullif(p_data->>'admission_id', '')::uuid;
  patient text := trim(coalesce(p_data->>'patient_name', ''));
  line jsonb;
  total_amount bigint := 0;
  line_count integer;
  new_id uuid;
  next_number integer;
begin
  if jsonb_typeof(p_data->'lines') is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Invoice lines are required';
  end if;
  line_count := jsonb_array_length(p_data->'lines');
  if line_count not between 1 and 50 then
    raise exception using errcode = '22023', message = 'Invalid number of lines';
  end if;
  if admission is not null then
    select patient_name into patient from public.hospital_admissions where id = admission and facility_id = facility;
    if patient is null then
      raise exception using errcode = 'P0002', message = 'Admission not found';
    end if;
  end if;
  if length(patient) < 2 then
    raise exception using errcode = '22023', message = 'Patient name is required';
  end if;
  for line in select * from jsonb_array_elements(p_data->'lines') loop
    if length(trim(coalesce(line->>'description', ''))) < 2 or (line->>'quantity')::integer not between 1 and 10000
      or (line->>'unit_price')::integer not between 1 and 100000000 then
      raise exception using errcode = '22023', message = 'Invalid invoice line';
    end if;
    total_amount := total_amount + (line->>'quantity')::bigint * (line->>'unit_price')::bigint;
  end loop;
  if total_amount > 100000000000 then
    raise exception using errcode = '22023', message = 'Invoice total is too large';
  end if;
  if (select count(*) from public.hospital_invoices where facility_id = facility and created_at > now() - interval '1 hour') >= 300 then
    raise exception using errcode = '54000', message = 'Too many invoices';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('invoice:' || facility::text, 0));
  select coalesce(max(number), 0) + 1 into next_number from public.hospital_invoices where facility_id = facility;
  insert into public.hospital_invoices (facility_id, number, patient_name, admission_id, total, note, created_by)
  values (facility, next_number, patient, admission, total_amount, left(coalesce(trim(p_data->>'note'), ''), 500), p_actor_id)
  returning id into new_id;
  insert into public.hospital_invoice_lines (invoice_id, description, quantity, unit_price)
  select new_id, left(trim(l->>'description'), 200), (l->>'quantity')::integer, (l->>'unit_price')::integer
  from jsonb_array_elements(p_data->'lines') l;
  return new_id;
end;
$$;

-- Raises CL012 when the amount exceeds the balance, CL013 when the invoice is not open.
create or replace function public.hospital_invoice_pay(p_actor_id text, p_id uuid, p_amount bigint, p_method text, p_note text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_invoice_context(p_actor_id);
  facility uuid := (context->>'facility_id')::uuid;
  invoice public.hospital_invoices%rowtype;
  new_paid bigint;
begin
  if p_amount is null or p_amount <= 0 or p_method not in ('cash', 'card', 'ccp', 'insurance', 'other') then
    raise exception using errcode = '22023', message = 'Invalid payment';
  end if;
  select * into invoice from public.hospital_invoices where id = p_id and facility_id = facility for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Invoice not found';
  end if;
  if invoice.status <> 'open' then
    raise exception using errcode = 'CL013', message = 'The invoice is not open';
  end if;
  if p_amount > invoice.total - invoice.paid then
    raise exception using errcode = 'CL012', message = 'The payment exceeds the balance';
  end if;
  new_paid := invoice.paid + p_amount;
  insert into public.hospital_invoice_payments (invoice_id, amount, method, note, created_by)
  values (p_id, p_amount, p_method, left(coalesce(trim(p_note), ''), 300), p_actor_id);
  update public.hospital_invoices set paid = new_paid, status = case when new_paid = total then 'paid' else 'open' end where id = p_id;
  return invoice.total - new_paid;
end;
$$;

create or replace function public.hospital_invoice_cancel(p_actor_id text, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.hospital_invoice_context(p_actor_id);
  invoice public.hospital_invoices%rowtype;
begin
  select * into invoice from public.hospital_invoices where id = p_id and facility_id = (context->>'facility_id')::uuid for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Invoice not found';
  end if;
  if invoice.status <> 'open' or invoice.paid > 0 then
    raise exception using errcode = 'CL013', message = 'Only an unpaid open invoice can be canceled';
  end if;
  update public.hospital_invoices set status = 'canceled' where id = p_id;
end;
$$;

revoke all on function public.hospital_invoice_context(text), public.hospital_invoice_list(text, text, text),
  public.hospital_invoice_get(text, uuid), public.hospital_invoice_create(text, jsonb),
  public.hospital_invoice_pay(text, uuid, bigint, text, text), public.hospital_invoice_cancel(text, uuid)
  from public, anon, authenticated;
grant execute on function public.hospital_invoice_context(text), public.hospital_invoice_list(text, text, text),
  public.hospital_invoice_get(text, uuid), public.hospital_invoice_create(text, jsonb),
  public.hospital_invoice_pay(text, uuid, bigint, text, text), public.hospital_invoice_cancel(text, uuid)
  to service_role;
