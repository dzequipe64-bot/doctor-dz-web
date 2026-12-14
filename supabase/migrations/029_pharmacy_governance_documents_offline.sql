create table public.pharmacy_audit_events (
  id uuid primary key default gen_random_uuid(),
  pharmacy_id text not null references public.profiles(user_id) on delete cascade,
  actor_id text not null references public.profiles(user_id) on delete restrict,
  action text not null check (length(trim(action)) between 2 and 120),
  entity_type text not null check (length(trim(entity_type)) between 2 and 80),
  entity_id text,
  before_json jsonb,
  after_json jsonb,
  reason text,
  created_at timestamptz not null default now()
);
create index pharmacy_audit_owner_created_idx
  on public.pharmacy_audit_events (pharmacy_id, created_at desc);

create table public.pharmacy_documents (
  id uuid primary key default gen_random_uuid(),
  pharmacy_id text not null references public.profiles(user_id) on delete cascade,
  document_type text not null check (document_type in (
    'license', 'responsible_pharmacist', 'invoice', 'purchase_receipt',
    'return', 'stocktake', 'regulatory', 'identity', 'other'
  )),
  title text not null check (length(trim(title)) between 2 and 200),
  storage_path text not null,
  content_type text,
  byte_size bigint check (byte_size is null or byte_size between 1 and 52428800),
  sha256 text check (sha256 is null or sha256 ~ '^[a-f0-9]{64}$'),
  uploaded_by text not null references public.profiles(user_id) on delete restrict,
  created_at timestamptz not null default now()
);

create table public.pharmacy_offline_outbox (
  id uuid primary key default gen_random_uuid(),
  pharmacy_id text not null references public.profiles(user_id) on delete cascade,
  actor_id text not null references public.profiles(user_id) on delete restrict,
  idempotency_key text not null,
  operation text not null,
  payload jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'synced', 'failed')),
  error_message text,
  created_at timestamptz not null default now(),
  synced_at timestamptz,
  unique (pharmacy_id, idempotency_key)
);

alter table public.pharmacy_staff_memberships enable row level security;
alter table public.pharmacy_audit_events enable row level security;
alter table public.pharmacy_documents enable row level security;
alter table public.pharmacy_offline_outbox enable row level security;

revoke all on
  public.pharmacy_staff_memberships, public.pharmacy_audit_events,
  public.pharmacy_documents, public.pharmacy_offline_outbox
  from public, anon, authenticated;
grant all on
  public.pharmacy_staff_memberships, public.pharmacy_audit_events,
  public.pharmacy_documents, public.pharmacy_offline_outbox
  to service_role;

create or replace function public.set_pharmacy_staff_membership(
  p_pharmacy_id text,
  p_staff_id text,
  p_role text,
  p_permissions text[]
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  membership_id uuid;
  allowed_permissions text[] := array[
    'inventory','purchases','counter_sales','cash','stocktakes',
    'suppliers','returns','reports','staff','profile','documents'
  ];
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Staff writes require the service role';
  end if;
  if p_role not in ('responsible_pharmacist', 'assistant_pharmacist', 'cashier', 'stock_manager', 'accountant')
    or p_permissions is null
    or exists (
      select 1 from unnest(p_permissions) permission
      where not (permission = any(allowed_permissions))
    ) then
    raise exception using errcode = '22023', message = 'دور الموظف أو صلاحياته غير صالحة';
  end if;
  if not exists (
    select 1 from public.profiles
    where user_id = p_staff_id and status = 'ready'
  ) then
    raise exception using errcode = 'P0002', message = 'حساب الموظف غير موجود';
  end if;
  insert into public.pharmacy_staff_memberships (
    pharmacy_id, staff_id, role, permissions, status
  ) values (
    p_pharmacy_id, p_staff_id, p_role, p_permissions, 'active'
  )
  on conflict (pharmacy_id, staff_id) do update set
    role = excluded.role,
    permissions = excluded.permissions,
    status = 'active',
    revoked_at = null
  returning id into membership_id;
  insert into public.pharmacy_audit_events (
    pharmacy_id, actor_id, action, entity_type, entity_id, after_json
  ) values (
    p_pharmacy_id, p_pharmacy_id, 'staff.membership.updated',
    'pharmacy_staff_membership', membership_id::text,
    jsonb_build_object('role', p_role, 'permissions', to_jsonb(p_permissions))
  );
  return membership_id;
end;
$$;

revoke all on function public.set_pharmacy_staff_membership(text, text, text, text[])
  from public, anon, authenticated;
grant execute on function public.set_pharmacy_staff_membership(text, text, text, text[])
  to service_role;

create or replace function public.queue_pharmacy_offline_operation(
  p_pharmacy_id text,
  p_actor_id text,
  p_idempotency_key text,
  p_operation text,
  p_payload jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  queued_id uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Offline queue requires the service role';
  end if;
  if p_idempotency_key is null or length(trim(p_idempotency_key)) not between 8 and 120
    or p_operation is null or length(trim(p_operation)) not between 2 and 120
    or jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'بيانات مزامنة العملية غير صالحة';
  end if;
  insert into public.pharmacy_offline_outbox (
    pharmacy_id, actor_id, idempotency_key, operation, payload
  ) values (
    p_pharmacy_id, p_actor_id, trim(p_idempotency_key), trim(p_operation), p_payload
  )
  on conflict (pharmacy_id, idempotency_key) do update
  set payload = excluded.payload
  returning id into queued_id;
  return queued_id;
end;
$$;

revoke all on function public.queue_pharmacy_offline_operation(text, text, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.queue_pharmacy_offline_operation(text, text, text, text, jsonb)
  to service_role;
