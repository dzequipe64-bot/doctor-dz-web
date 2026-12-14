create table public.radiology_finance_entries (
  id uuid primary key default gen_random_uuid(),
  center_id text not null references public.profiles(user_id) on delete cascade,
  entry_type text not null check (entry_type in ('income', 'expense')),
  amount_minor integer not null check (amount_minor between 1 and 100000000),
  category text not null check (length(trim(category)) between 1 and 80),
  description text not null check (length(trim(description)) between 1 and 1500),
  entry_date date not null,
  order_id uuid references public.doctor_radiology_orders(id) on delete restrict,
  voided_at timestamptz,
  void_reason text,
  created_at timestamptz not null default now(),
  check (
    (voided_at is null and void_reason is null)
    or (voided_at is not null and length(trim(void_reason)) between 2 and 500)
  )
);

create index radiology_finance_entries_center_date_idx
  on public.radiology_finance_entries (center_id, entry_date desc, created_at desc);
create index radiology_finance_entries_center_type_idx
  on public.radiology_finance_entries (center_id, entry_type)
  where voided_at is null;
create index radiology_finance_entries_order_idx
  on public.radiology_finance_entries (order_id)
  where order_id is not null;

alter table public.radiology_finance_entries enable row level security;

revoke all on public.radiology_finance_entries
  from public, anon, authenticated;
grant all on public.radiology_finance_entries
  to service_role;

create or replace function public.verify_radiology_finance_center()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'radiology'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_center
        and p.category = 'radiology'
        and p.status = 'ready'
    ) then
    raise exception using errcode = '42501',
      message = 'المالية متاحة للمركز الموثّق فقط';
  end if;
end;
$$;

revoke all on function public.verify_radiology_finance_center()
  from public, anon, authenticated;

create or replace function public.create_radiology_finance_entry(
  p_entry_type text,
  p_amount_minor integer,
  p_category text,
  p_description text,
  p_entry_date date,
  p_order_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
  normalized_category text := trim(coalesce(p_category, ''));
  normalized_description text := trim(coalesce(p_description, ''));
  entry_id uuid;
begin
  perform public.verify_radiology_finance_center();
  if p_entry_type not in ('income', 'expense')
    or p_amount_minor is null
    or p_amount_minor not between 1 and 100000000
    or length(normalized_category) not between 1 and 80
    or length(normalized_description) not between 1 and 1500
    or p_entry_date is null
    or (p_order_id is not null and not exists (
      select 1
      from public.doctor_radiology_orders o
      where o.id = p_order_id
        and o.center_id = requesting_center
    )) then
    raise exception using errcode = '22023',
      message = 'بيانات السجل المالي غير صالحة';
  end if;
  insert into public.radiology_finance_entries
    (center_id, entry_type, amount_minor, category, description, entry_date, order_id)
  values
    (requesting_center, p_entry_type, p_amount_minor, normalized_category,
     normalized_description, p_entry_date, p_order_id)
  returning id into entry_id;
  return entry_id;
end;
$$;

create or replace function public.get_radiology_finance_summary(
  p_start_date date,
  p_end_date date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
  income_minor bigint := 0;
  expense_minor bigint := 0;
begin
  perform public.verify_radiology_finance_center();
  if p_start_date is null
    or p_end_date is null
    or p_end_date < p_start_date
    or p_end_date - p_start_date > 365
  then
    raise exception using errcode = '22023',
      message = 'نطاق التاريخ يجب ألا يتجاوز 366 يوماً';
  end if;

  select coalesce(sum(e.amount_minor) filter (where e.entry_type = 'income'), 0),
         coalesce(sum(e.amount_minor) filter (where e.entry_type = 'expense'), 0)
  into income_minor, expense_minor
  from public.radiology_finance_entries e
  where e.center_id = requesting_center
    and e.entry_date between p_start_date and p_end_date
    and e.voided_at is null;

  return jsonb_build_object(
    'income_minor', income_minor,
    'expense_minor', expense_minor,
    'net_minor', income_minor - expense_minor,
    'entry_count', (
      select count(*)
      from public.radiology_finance_entries e
      where e.center_id = requesting_center
        and e.entry_date between p_start_date and p_end_date
        and e.voided_at is null
    ),
    'entries', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', e.id,
          'entry_type', e.entry_type,
          'amount_minor', e.amount_minor,
          'category', e.category,
          'description', e.description,
          'entry_date', e.entry_date,
          'order_id', e.order_id,
          'voided_at', e.voided_at,
          'void_reason', e.void_reason,
          'created_at', e.created_at
        ) order by e.entry_date desc, e.created_at desc
      )
      from public.radiology_finance_entries e
      where e.center_id = requesting_center
        and e.entry_date between p_start_date and p_end_date
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.void_radiology_finance_entry(
  p_entry_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
  normalized_reason text := trim(coalesce(p_reason, ''));
begin
  perform public.verify_radiology_finance_center();
  if p_entry_id is null
    or length(normalized_reason) not between 2 and 500
  then
    raise exception using errcode = '22023',
      message = 'سبب الإبطال غير صالح';
  end if;
  update public.radiology_finance_entries
  set voided_at = now(), void_reason = normalized_reason
  where id = p_entry_id
    and center_id = requesting_center
    and voided_at is null;
  if not found then
    raise exception using errcode = 'P0002',
      message = 'السجل غير موجود أو ملغى مسبقاً';
  end if;
end;
$$;

revoke all on function public.create_radiology_finance_entry(text, integer, text, text, date, uuid),
  public.get_radiology_finance_summary(date, date),
  public.void_radiology_finance_entry(uuid, text)
  from public, anon, authenticated;

grant execute on function public.create_radiology_finance_entry(text, integer, text, text, date, uuid),
  public.get_radiology_finance_summary(date, date),
  public.void_radiology_finance_entry(uuid, text)
  to authenticated;
