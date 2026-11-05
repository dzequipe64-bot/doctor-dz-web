create extension if not exists pg_cron;

create table public.algerian_wilayas (
  name text primary key
);
insert into public.algerian_wilayas (name) values
  ('أدرار'), ('الشلف'), ('الأغواط'), ('أم البواقي'), ('باتنة'), ('بجاية'), ('بسكرة'), ('بشار'),
  ('البليدة'), ('البويرة'), ('تمنراست'), ('تبسة'), ('تلمسان'), ('تيارت'), ('تيزي وزو'), ('الجزائر'),
  ('الجلفة'), ('جيجل'), ('سطيف'), ('سعيدة'), ('سكيكدة'), ('سيدي بلعباس'), ('عنابة'), ('قالمة'),
  ('قسنطينة'), ('المدية'), ('مستغانم'), ('المسيلة'), ('معسكر'), ('ورقلة'), ('وهران'), ('البيض'),
  ('إليزي'), ('برج بوعريريج'), ('بومرداس'), ('الطارف'), ('تندوف'), ('تيسمسيلت'), ('الوادي'), ('خنشلة'),
  ('سوق أهراس'), ('تيبازة'), ('ميلة'), ('عين الدفلى'), ('النعامة'), ('عين تموشنت'), ('غرداية'), ('غليزان'),
  ('تيميمون'), ('برج باجي مختار'), ('أولاد جلال'), ('بني عباس'), ('عين صالح'), ('عين قزام'), ('تقرت'),
  ('جانت'), ('المغير'), ('المنيعة')
on conflict (name) do nothing;
alter table public.algerian_wilayas enable row level security;
revoke all on public.algerian_wilayas from public, anon, authenticated;
grant all on public.algerian_wilayas to service_role;

alter table public.profiles
  add column if not exists wilaya text check (wilaya is null or length(trim(wilaya)) between 2 and 80),
  add column if not exists specialty text check (specialty is null or length(trim(specialty)) between 2 and 120),
  add column if not exists directory_visible boolean not null default false;
alter table public.profiles
  add constraint profiles_wilaya_known_value
  foreign key (wilaya) references public.algerian_wilayas(name);

create table public.subscription_plans (
  id uuid primary key default gen_random_uuid(),
  plan_key text not null unique check (plan_key ~ '^[a-z0-9_-]{3,80}$'),
  name text not null check (length(trim(name)) between 2 and 120),
  description text not null default '' check (length(description) <= 1000),
  audience text not null check (audience in ('patient_advanced', 'professional_advertising')),
  duration_months integer not null check (duration_months in (1, 12)),
  price_dzd integer not null check (price_dzd between 1 and 100000000),
  promo_price_dzd integer check (promo_price_dzd is null or promo_price_dzd between 1 and price_dzd),
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

insert into public.subscription_plans
  (plan_key, name, description, audience, duration_months, price_dzd, promo_price_dzd)
values
  ('patient-advanced-monthly', 'المريض المتقدم — شهري', 'مزايا إضافية لحساب المريض.', 'patient_advanced', 1, 2000, 1000),
  ('patient-advanced-yearly', 'المريض المتقدم — سنوي', 'مزايا إضافية لحساب المريض لمدة عام.', 'patient_advanced', 12, 9900, null),
  ('professional-ad-monthly', 'إعلان مهني — شهري', 'ظهور ترويجي للعيادات والمختبرات والصيدليات.', 'professional_advertising', 1, 2000, 1000),
  ('professional-ad-yearly', 'إعلان مهني — سنوي', 'ظهور ترويجي للعيادات والمختبرات والصيدليات لمدة عام.', 'professional_advertising', 12, 9900, null)
on conflict (plan_key) do nothing;

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.profiles(user_id) on delete restrict,
  plan_id uuid not null references public.subscription_plans(id) on delete restrict,
  payment_attempt_id uuid not null unique,
  status text not null check (status in ('active', 'canceled', 'expired')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  canceled_at timestamptz,
  expired_at timestamptz,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  check ((status = 'canceled' and canceled_at is not null) or status <> 'canceled'),
  check ((status = 'expired' and expired_at is not null) or status <> 'expired')
);
create index subscriptions_user_status_end_idx on public.subscriptions (user_id, status, ends_at desc);
create index subscriptions_status_end_idx on public.subscriptions (status, ends_at);

create table public.payment_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.profiles(user_id) on delete restrict,
  plan_id uuid not null references public.subscription_plans(id) on delete restrict,
  wilaya_snapshot text check (wilaya_snapshot is null or length(trim(wilaya_snapshot)) between 2 and 80),
  provider text not null default 'chargily' check (provider = 'chargily'),
  provider_checkout_id text unique,
  checkout_url text,
  amount_dzd integer not null check (amount_dzd between 1 and 100000000),
  currency text not null default 'dzd' check (currency = 'dzd'),
  audience text not null check (audience in ('patient_advanced', 'professional_advertising')),
  duration_months integer not null check (duration_months in (1, 12)),
  status text not null default 'pending' check (status in ('pending', 'processing', 'paid', 'failed', 'canceled')),
  provider_status text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  paid_at timestamptz
);
create index payment_attempts_user_created_idx on public.payment_attempts (user_id, created_at desc);
create index payment_attempts_status_created_idx on public.payment_attempts (status, created_at desc);

alter table public.subscriptions
  add constraint subscriptions_payment_attempt_fk
  foreign key (payment_attempt_id) references public.payment_attempts(id) on delete restrict;

create table public.payment_events (
  id uuid primary key default gen_random_uuid(),
  provider_event_id text not null unique,
  event_type text not null check (length(event_type) between 1 and 120),
  checkout_id text,
  received_at timestamptz not null default now(),
  processed boolean not null default false,
  outcome text not null check (outcome in ('activated', 'recorded', 'ignored', 'rejected')),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object')
);

create table public.refund_records (
  id uuid primary key default gen_random_uuid(),
  payment_attempt_id uuid not null references public.payment_attempts(id) on delete restrict,
  external_status text not null check (external_status in ('recorded', 'pending', 'completed', 'failed')),
  reference text not null check (length(trim(reference)) between 1 and 200),
  note text not null default '' check (length(note) <= 500),
  actor_id text not null,
  created_at timestamptz not null default now()
);

alter table public.subscription_plans enable row level security;
alter table public.subscriptions enable row level security;
alter table public.payment_attempts enable row level security;
alter table public.payment_events enable row level security;
alter table public.refund_records enable row level security;

revoke all on public.subscription_plans, public.subscriptions, public.payment_attempts,
  public.payment_events, public.refund_records from public, anon, authenticated;
grant all on public.subscription_plans, public.subscriptions, public.payment_attempts,
  public.payment_events, public.refund_records to service_role;

grant select (id, plan_key, name, description, audience, duration_months, price_dzd, promo_price_dzd)
  on public.subscription_plans to anon, authenticated;
create policy "Anyone can read enabled plan fields"
  on public.subscription_plans for select to anon, authenticated using (enabled);

create view public.public_subscription_plans
with (security_invoker = true)
as
  select id, plan_key, name, description, audience, duration_months, price_dzd,
         promo_price_dzd, 'dzd'::text as currency
  from public.subscription_plans
  where enabled;
grant select on public.public_subscription_plans to anon, authenticated;

create table public.public_banners (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 2 and 140),
  body text not null check (length(trim(body)) between 1 and 1000),
  destination_url text not null check (
    length(destination_url) <= 2048
    and destination_url ~* '^https://[^[:space:]]+$'
  ),
  active boolean not null default false,
  starts_at timestamptz,
  ends_at timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  check (starts_at is null or ends_at is null or ends_at > starts_at)
);
alter table public.public_banners enable row level security;
revoke all on public.public_banners from public, anon, authenticated;
grant select (id, title, body, destination_url, active, starts_at, ends_at)
  on public.public_banners to anon, authenticated;
create policy "Public can read active banners"
  on public.public_banners for select to anon, authenticated
  using (active and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at > now()));
create view public.public_active_banners
with (security_invoker = true)
as
  select id, title, body, destination_url
  from public.public_banners
  where active and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at > now());
grant select on public.public_active_banners to anon, authenticated;

create view public.public_professional_directory
with (security_barrier = true)
as
  select full_name as display_name, category, wilaya, specialty
  from public.profiles
  where category in ('doctor', 'lab', 'pharmacy')
    and status = 'ready'
    and directory_visible;
grant select on public.public_professional_directory to anon, authenticated;

create or replace function public.provision_profile(
  p_user_id text,
  p_email text,
  p_phone text,
  p_full_name text,
  p_category public.account_category,
  p_consent_version text,
  p_wilaya text
)
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  inserted_profile public.profiles;
  profile_status public.profile_status;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Profile provisioning requires the service role';
  end if;
  if p_user_id is null or length(trim(p_user_id)) = 0
     or p_category not in ('patient', 'doctor', 'lab', 'pharmacy')
     or p_consent_version is null or length(trim(p_consent_version)) = 0
     or length(trim(p_full_name)) not between 1 and 160
     or (p_wilaya is not null and length(trim(p_wilaya)) not between 2 and 80)
     or (p_wilaya is not null and not exists (select 1 from public.algerian_wilayas where name = trim(p_wilaya))) then
    raise exception using errcode = '22023', message = 'Invalid profile details';
  end if;
  profile_status := case when p_category = 'patient' then 'ready'::public.profile_status
                         else 'pending'::public.profile_status end;
  insert into public.profiles (
    user_id, email, phone, full_name, category, app_role, status, consent_at, consent_version, wilaya
  ) values (
    p_user_id, p_email, p_phone, trim(p_full_name), p_category, p_category::text,
    profile_status, now(), trim(p_consent_version), nullif(trim(p_wilaya), '')
  ) returning * into inserted_profile;
  return inserted_profile;
end;
$$;
revoke all on function public.provision_profile(text, text, text, text, public.account_category, text, text)
  from public, anon, authenticated;
grant execute on function public.provision_profile(text, text, text, text, public.account_category, text, text)
  to service_role;

create or replace function public.apply_verified_chargily_event(
  p_event_id text,
  p_event_type text,
  p_checkout_id text,
  p_provider_status text,
  p_amount integer,
  p_currency text,
  p_attempt_id uuid,
  p_metadata jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  attempt public.payment_attempts%rowtype;
  selected_plan public.subscription_plans%rowtype;
  event_outcome text := 'ignored';
  should_activate boolean := false;
  event_record_id uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Verified payment events require the service role';
  end if;
  if p_event_id is null or length(p_event_id) not between 1 and 200
     or p_event_type is null or length(p_event_type) not between 1 and 120
     or p_checkout_id is null or length(p_checkout_id) not between 1 and 200
     or p_amount is null or p_currency is null
     or p_metadata is null or jsonb_typeof(p_metadata) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'Invalid signed payment event';
  end if;

  insert into public.payment_events
    (provider_event_id, event_type, checkout_id, processed, outcome, metadata)
  values
    (p_event_id, p_event_type, p_checkout_id, false, 'ignored', '{}'::jsonb)
  on conflict (provider_event_id) do nothing
  returning id into event_record_id;
  if event_record_id is null then
    return jsonb_build_object('duplicate', true, 'activated', false);
  end if;

  select * into attempt
  from public.payment_attempts
  where id = p_attempt_id
    and provider_checkout_id = p_checkout_id
    and amount_dzd = p_amount
    and currency = lower(p_currency)
    and user_id = (p_metadata ->> 'user_id')
    and plan_id::text = (p_metadata ->> 'plan_id')
  for update;

  if found then
    select * into selected_plan
    from public.subscription_plans
    where id = attempt.plan_id;
    should_activate := p_event_type = 'checkout.paid'
      and p_provider_status = 'paid'
      and attempt.status in ('pending', 'processing')
      and selected_plan.id is not null
      and exists (
        select 1 from public.profiles p
        where p.user_id = attempt.user_id
          and p.status = 'ready'
          and (
            (attempt.audience = 'patient_advanced' and p.category = 'patient')
            or (attempt.audience = 'professional_advertising' and p.category in ('lab', 'pharmacy'))
          )
      );
    if should_activate then
      update public.payment_attempts
        set status = 'paid', provider_status = p_provider_status, paid_at = now(), updated_at = now()
        where id = attempt.id;
      insert into public.subscriptions (user_id, plan_id, payment_attempt_id, status, starts_at, ends_at)
      values (
        attempt.user_id, attempt.plan_id, attempt.id, 'active', now(),
        now() + make_interval(months => attempt.duration_months)
      );
      event_outcome := 'activated';
    else
      update public.payment_attempts
        set status = case
          when p_event_type = 'checkout.failed' or p_provider_status = 'failed' then 'failed'
          when p_event_type = 'checkout.canceled' or p_provider_status = 'canceled' then 'canceled'
          when p_provider_status = 'processing' then 'processing'
          else status
        end,
        provider_status = p_provider_status,
        updated_at = now()
        where id = attempt.id and status in ('pending', 'processing');
      event_outcome := 'recorded';
    end if;
  end if;

  update public.payment_events set processed = true, outcome = event_outcome
  where id = event_record_id;
  return jsonb_build_object('duplicate', false, 'activated', should_activate);
end;
$$;
revoke all on function public.apply_verified_chargily_event(text, text, text, text, integer, text, uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.apply_verified_chargily_event(text, text, text, text, integer, text, uuid, jsonb)
  to service_role;

create or replace function public.expire_paid_subscriptions()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  expired_count integer;
begin
  if auth.role() is distinct from 'service_role' and current_user <> 'postgres' then
    raise exception using errcode = '42501', message = 'Subscription expiry requires a trusted database role';
  end if;
  update public.subscriptions
  set status = 'expired', expired_at = now()
  where status = 'active' and ends_at <= now();
  get diagnostics expired_count = row_count;
  return expired_count;
end;
$$;
revoke all on function public.expire_paid_subscriptions() from public, anon, authenticated;
grant execute on function public.expire_paid_subscriptions() to service_role;

select cron.schedule(
  'doctor-dz-expire-paid-subscriptions',
  '17 2 * * *',
  $cron$select public.expire_paid_subscriptions();$cron$
);

create or replace function public.admin_cancel_subscription(
  p_subscription_id uuid,
  p_actor_id text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Admin cancellation requires the service role';
  end if;
  if p_actor_id is null or length(trim(p_actor_id)) < 4 then
    raise exception using errcode = '22023', message = 'Invalid admin actor';
  end if;
  update public.subscriptions set status = 'canceled', canceled_at = now()
  where id = p_subscription_id and status = 'active';
  if not found then raise exception using errcode = 'P0002', message = 'Active subscription not found'; end if;
  insert into public.admin_audit_log (actor_id, action, target_id, metadata)
  values (p_actor_id, 'subscription.canceled', p_subscription_id::text, '{}'::jsonb);
end;
$$;

create or replace function public.admin_record_refund(
  p_payment_attempt_id uuid,
  p_actor_id text,
  p_external_status text,
  p_reference text,
  p_note text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  refund_id uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Admin refund records require the service role';
  end if;
  if p_actor_id is null or p_external_status not in ('recorded', 'pending', 'completed', 'failed')
     or p_reference is null or length(trim(p_reference)) not between 1 and 200
     or length(coalesce(p_note, '')) > 500
     or not exists (select 1 from public.payment_attempts where id = p_payment_attempt_id and status = 'paid') then
    raise exception using errcode = '22023', message = 'Invalid manual refund record';
  end if;
  insert into public.refund_records (payment_attempt_id, external_status, reference, note, actor_id)
  values (p_payment_attempt_id, p_external_status, trim(p_reference), coalesce(trim(p_note), ''), p_actor_id)
  returning id into refund_id;
  insert into public.admin_audit_log (actor_id, action, target_id, metadata)
  values (p_actor_id, 'refund.recorded', p_payment_attempt_id::text,
    jsonb_build_object('refund_record_id', refund_id, 'external_status', p_external_status));
  return refund_id;
end;
$$;

create or replace function public.admin_upsert_plan(
  p_actor_id text,
  p_plan_id uuid,
  p_plan_key text,
  p_name text,
  p_description text,
  p_audience text,
  p_duration_months integer,
  p_price_dzd integer,
  p_promo_price_dzd integer,
  p_enabled boolean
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
    raise exception using errcode = '42501', message = 'Plan changes require the service role';
  end if;
  if p_actor_id is null or p_plan_key !~ '^[a-z0-9_-]{3,80}$'
     or length(trim(p_name)) not between 2 and 120 or length(coalesce(p_description, '')) > 1000
     or p_audience not in ('patient_advanced', 'professional_advertising')
     or p_duration_months not in (1, 12) or p_price_dzd not between 1 and 100000000
     or (p_promo_price_dzd is not null and p_promo_price_dzd not between 1 and p_price_dzd) then
    raise exception using errcode = '22023', message = 'Invalid subscription plan';
  end if;
  if p_plan_id is null then
    insert into public.subscription_plans
      (plan_key, name, description, audience, duration_months, price_dzd, promo_price_dzd, enabled, updated_at)
    values (p_plan_key, trim(p_name), coalesce(p_description, ''), p_audience, p_duration_months, p_price_dzd, p_promo_price_dzd, p_enabled, now())
    returning id into saved_id;
  else
    update public.subscription_plans set
      plan_key = p_plan_key, name = trim(p_name), description = coalesce(p_description, ''),
      audience = p_audience, duration_months = p_duration_months, price_dzd = p_price_dzd,
      promo_price_dzd = p_promo_price_dzd, enabled = p_enabled, updated_at = now()
    where id = p_plan_id returning id into saved_id;
    if not found then raise exception using errcode = 'P0002', message = 'Plan not found'; end if;
  end if;
  insert into public.admin_audit_log (actor_id, action, target_id, metadata)
  values (p_actor_id, case when p_plan_id is null then 'plan.created' else 'plan.updated' end,
    saved_id::text, jsonb_build_object('audience', p_audience, 'enabled', p_enabled));
  return saved_id;
end;
$$;

create or replace function public.admin_save_banner(
  p_actor_id text,
  p_banner_id uuid,
  p_title text,
  p_body text,
  p_destination_url text,
  p_active boolean,
  p_starts_at timestamptz,
  p_ends_at timestamptz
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
    raise exception using errcode = '42501', message = 'Content changes require the service role';
  end if;
  if p_actor_id is null or length(trim(p_title)) not between 2 and 140
     or length(trim(p_body)) not between 1 and 1000
     or length(p_destination_url) > 2048 or p_destination_url !~* '^https://[^[:space:]]+$'
     or (p_starts_at is not null and p_ends_at is not null and p_ends_at <= p_starts_at) then
    raise exception using errcode = '22023', message = 'Invalid public content';
  end if;
  if p_banner_id is null then
    insert into public.public_banners (title, body, destination_url, active, starts_at, ends_at, updated_at)
    values (trim(p_title), trim(p_body), p_destination_url, p_active, p_starts_at, p_ends_at, now())
    returning id into saved_id;
  else
    update public.public_banners set title = trim(p_title), body = trim(p_body),
      destination_url = p_destination_url, active = p_active, starts_at = p_starts_at,
      ends_at = p_ends_at, updated_at = now()
    where id = p_banner_id returning id into saved_id;
    if not found then raise exception using errcode = 'P0002', message = 'Banner not found'; end if;
  end if;
  insert into public.admin_audit_log (actor_id, action, target_id, metadata)
  values (p_actor_id, case when p_banner_id is null then 'content.created' else 'content.updated' end,
    saved_id::text, jsonb_build_object('active', p_active));
  return saved_id;
end;
$$;

create or replace function public.admin_delete_banner(p_actor_id text, p_banner_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Content changes require the service role';
  end if;
  if p_actor_id is null then raise exception using errcode = '22023', message = 'Invalid admin actor'; end if;
  delete from public.public_banners where id = p_banner_id;
  if not found then raise exception using errcode = 'P0002', message = 'Banner not found'; end if;
  insert into public.admin_audit_log (actor_id, action, target_id, metadata)
  values (p_actor_id, 'content.deleted', p_banner_id::text, '{}'::jsonb);
end;
$$;

create or replace function public.admin_set_directory_profile(
  p_actor_id text,
  p_user_id text,
  p_visible boolean,
  p_wilaya text,
  p_specialty text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Directory changes require the service role';
  end if;
  if p_actor_id is null or p_user_id is null
     or (p_wilaya is not null and length(trim(p_wilaya)) not between 2 and 80)
     or (p_specialty is not null and length(trim(p_specialty)) not between 2 and 120) then
    raise exception using errcode = '22023', message = 'Invalid directory profile';
  end if;
  update public.profiles set directory_visible = p_visible,
    wilaya = nullif(trim(p_wilaya), ''), specialty = nullif(trim(p_specialty), ''), updated_at = now()
  where user_id = p_user_id and category in ('doctor', 'lab', 'pharmacy')
    and (not p_visible or status = 'ready');
  if not found then raise exception using errcode = 'P0002', message = 'Professional profile not found'; end if;
  insert into public.admin_audit_log (actor_id, action, target_id, metadata)
  values (p_actor_id, 'directory.updated', p_user_id,
    jsonb_build_object('visible', p_visible, 'wilaya_provided', nullif(trim(p_wilaya), '') is not null));
end;
$$;

create or replace function public.admin_get_reports(p_start timestamptz, p_end timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_users bigint;
  paid_conversions bigint;
  conversion_rate numeric;
  active_paid bigint;
  churned bigint;
  churn_denominator bigint;
  churn_rate numeric;
  revenue_by_wilaya jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Reports require the service role';
  end if;
  if p_start is null or p_end is null or p_start >= p_end or p_end - p_start > interval '366 days' then
    raise exception using errcode = '22023', message = 'Report range must be between 1 and 366 days';
  end if;
  select count(*) into new_users
  from public.profiles where created_at >= p_start and created_at < p_end;
  select count(distinct p.user_id) into paid_conversions
  from public.profiles p
  join public.payment_attempts a on a.user_id = p.user_id and a.status = 'paid'
  where p.created_at >= p_start and p.created_at < p_end
    and a.paid_at >= p_start and a.paid_at < p_end;
  conversion_rate := case when new_users = 0 then 0 else round(100.0 * paid_conversions / new_users, 2) end;
  select count(*) into active_paid from public.subscriptions
  where status = 'active' and starts_at <= now() and ends_at > now();
  select count(*) into churned from public.subscriptions
  where (status = 'canceled' and canceled_at >= p_start and canceled_at < p_end)
     or (status = 'expired' and expired_at >= p_start and expired_at < p_end);
  select count(*) into churn_denominator from public.subscriptions
  where (starts_at < p_start and ends_at > p_start
         and (status = 'active' or (status = 'canceled' and canceled_at >= p_start)
           or (status = 'expired' and expired_at >= p_start)))
     or (starts_at >= p_start and starts_at < p_end);
  churn_rate := case when churn_denominator = 0 then 0 else round(100.0 * churned / churn_denominator, 2) end;
  select coalesce(jsonb_agg(jsonb_build_object('wilaya', region, 'revenue_dzd', coalesce(revenue, 0)) order by coalesce(revenue, 0) desc), '[]'::jsonb)
  into revenue_by_wilaya
  from (
    select regions.region, totals.revenue
    from (
      select coalesce(nullif(trim(wilaya_snapshot), ''), 'غير محدد') as region from public.payment_attempts
      union select 'غير محدد'
    ) regions
    left join (
      select coalesce(nullif(trim(wilaya_snapshot), ''), 'غير محدد') as region, sum(amount_dzd)::bigint as revenue
      from public.payment_attempts a
      where a.status = 'paid' and a.paid_at >= p_start and a.paid_at < p_end
      group by coalesce(nullif(trim(wilaya_snapshot), ''), 'غير محدد')
    ) totals on totals.region = regions.region
  ) report_regions;
  return jsonb_build_object(
    'window', jsonb_build_object('start', p_start, 'end_exclusive', p_end),
    'new_users', new_users,
    'active_paid_subscriptions', active_paid,
    'churn', jsonb_build_object('count', churned, 'denominator', churn_denominator, 'rate_percent', churn_rate,
      'definition', 'الإلغاءات والانتهاء خلال الفترة ÷ الاشتراكات النشطة عند بدايتها مضافاً إليها الاشتراكات الجديدة خلالها'),
    'free_to_paid', jsonb_build_object('conversions', paid_conversions, 'new_user_denominator', new_users, 'rate_percent', conversion_rate),
    'revenue_by_wilaya', revenue_by_wilaya
  );
end;
$$;

revoke all on function public.admin_cancel_subscription(uuid, text),
  public.admin_record_refund(uuid, text, text, text, text),
  public.admin_upsert_plan(text, uuid, text, text, text, text, integer, integer, integer, boolean),
  public.admin_save_banner(text, uuid, text, text, text, boolean, timestamptz, timestamptz),
  public.admin_delete_banner(text, uuid),
  public.admin_set_directory_profile(text, text, boolean, text, text),
  public.admin_get_reports(timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.admin_cancel_subscription(uuid, text),
  public.admin_record_refund(uuid, text, text, text, text),
  public.admin_upsert_plan(text, uuid, text, text, text, text, integer, integer, integer, boolean),
  public.admin_save_banner(text, uuid, text, text, text, boolean, timestamptz, timestamptz),
  public.admin_delete_banner(text, uuid),
  public.admin_set_directory_profile(text, text, boolean, text, text),
  public.admin_get_reports(timestamptz, timestamptz)
  to service_role;

alter table public.admin_audit_log drop constraint admin_audit_log_action_check;
alter table public.admin_audit_log add constraint admin_audit_log_action_check check (action in (
  'verification.approved', 'verification.rejected', 'user.blocked', 'user.unblocked',
  'admin.role.granted', 'admin.role.revoked',
  'plan.created', 'plan.updated', 'subscription.canceled', 'refund.recorded',
  'content.created', 'content.updated', 'content.deleted', 'directory.updated'
));
