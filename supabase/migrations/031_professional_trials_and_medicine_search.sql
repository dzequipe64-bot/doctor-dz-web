alter table public.subscription_plans
  drop constraint if exists subscription_plans_audience_check;
alter table public.subscription_plans
  add constraint subscription_plans_audience_check
  check (audience in ('patient_advanced', 'professional_advertising', 'doctor', 'pharmacy', 'lab', 'radiology'));

alter table public.payment_attempts
  drop constraint if exists payment_attempts_audience_check;
alter table public.payment_attempts
  add constraint payment_attempts_audience_check
  check (audience in ('patient_advanced', 'professional_advertising', 'doctor', 'pharmacy', 'lab', 'radiology'));

update public.subscription_plans
set name = case
      when duration_months = 1 then 'الاشتراك المهني — شهري'
      else 'الاشتراك المهني — سنوي'
    end,
    description = case
      when duration_months = 1 then '١٥٠٠ دج لمدة شهر بعد انتهاء التجربة المجانية.'
      else '١٢٠٠٠ دج لمدة سنة بعد انتهاء التجربة المجانية.'
    end,
    price_dzd = case when duration_months = 1 then 1500 else 12000 end,
    promo_price_dzd = null,
    enabled = duration_months in (1, 12),
    updated_at = now()
where audience in ('doctor', 'pharmacy', 'lab')
  and duration_months in (1, 6, 12);

insert into public.subscription_plans
  (plan_key, name, description, audience, duration_months, price_dzd, promo_price_dzd, enabled)
values
  ('radiology-professional-monthly', 'الاشتراك المهني — شهري', '١٥٠٠ دج لمدة شهر بعد انتهاء التجربة المجانية.', 'radiology', 1, 1500, null, true),
  ('radiology-professional-yearly', 'الاشتراك المهني — سنوي', '١٢٠٠٠ دج لمدة سنة بعد انتهاء التجربة المجانية.', 'radiology', 12, 12000, null, true)
on conflict (plan_key) do update
set name = excluded.name,
    description = excluded.description,
    audience = excluded.audience,
    duration_months = excluded.duration_months,
    price_dzd = excluded.price_dzd,
    promo_price_dzd = null,
    enabled = true,
    updated_at = now();

alter table public.subscriptions
  drop constraint if exists subscriptions_source_check,
  drop constraint if exists subscriptions_source_details_check;
alter table public.subscriptions
  add constraint subscriptions_source_check
    check (source in ('paid', 'manual_grant', 'trial')),
  add constraint subscriptions_source_details_check
    check (
      (source = 'paid' and payment_attempt_id is not null and granted_by is null and grant_reason is null)
      or (source = 'manual_grant' and payment_attempt_id is null and granted_by is not null
        and grant_reason is not null and length(trim(grant_reason)) between 3 and 500)
      or (source = 'trial' and payment_attempt_id is null and granted_by is null and grant_reason is null)
    );

create or replace function public.chain_paid_subscription_period()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  latest_end timestamptz;
  subscription_months integer;
begin
  if new.source <> 'paid' then
    return new;
  end if;

  select max(ends_at) into latest_end
  from public.subscriptions
  where user_id = new.user_id and status = 'active' and ends_at > now();
  if latest_end is not null then
    new.starts_at := greatest(new.starts_at, latest_end);
  end if;

  select duration_months into subscription_months
  from public.payment_attempts
  where id = new.payment_attempt_id;
  if subscription_months is null then
    raise exception using errcode = 'P0002', message = 'Paid subscription payment attempt is unavailable';
  end if;
  new.ends_at := new.starts_at + make_interval(months => subscription_months);
  return new;
end;
$$;

revoke all on function public.chain_paid_subscription_period() from public, anon, authenticated;
drop trigger if exists subscriptions_chain_paid_period on public.subscriptions;
create trigger subscriptions_chain_paid_period
  before insert on public.subscriptions
  for each row
  execute function public.chain_paid_subscription_period();

create unique index if not exists subscriptions_one_professional_trial_per_user_idx
  on public.subscriptions (user_id)
  where source = 'trial';

create or replace function public.grant_professional_trial_on_verification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  monthly_plan_id uuid;
begin
  if new.status <> 'ready' or old.status = 'ready'
    or new.category not in ('doctor', 'pharmacy', 'lab', 'radiology') then
    return new;
  end if;

  select id into monthly_plan_id
  from public.subscription_plans
  where plan_key = new.category::text || '-professional-monthly'
    and enabled;
  if monthly_plan_id is null then
    raise exception using errcode = 'P0002', message = 'Professional monthly plan is unavailable';
  end if;

  if not exists (
    select 1 from public.subscriptions where user_id = new.user_id
  ) then
    insert into public.subscriptions (
      user_id, plan_id, payment_attempt_id, status, starts_at, ends_at, source
    ) values (
      new.user_id, monthly_plan_id, null, 'active', now(), now() + interval '1 month', 'trial'
    )
    on conflict (user_id) where source = 'trial' do nothing;
  end if;
  return new;
end;
$$;

revoke all on function public.grant_professional_trial_on_verification()
  from public, anon, authenticated;

drop trigger if exists profiles_grant_professional_trial on public.profiles;
create trigger profiles_grant_professional_trial
  after update of status on public.profiles
  for each row
  when (new.status = 'ready' and old.status <> 'ready')
  execute function public.grant_professional_trial_on_verification();

do $$
declare
  professional record;
  monthly_plan_id uuid;
begin
  for professional in
    select p.user_id, p.category
    from public.profiles p
    where p.status = 'ready'
      and p.category in ('doctor', 'pharmacy', 'lab', 'radiology')
      and not exists (
        select 1 from public.subscriptions s where s.user_id = p.user_id
      )
  loop
    select id into monthly_plan_id
    from public.subscription_plans
    where plan_key = professional.category::text || '-professional-monthly'
      and enabled;
    if monthly_plan_id is null then
      raise exception 'Professional monthly plan is unavailable for category %', professional.category;
    end if;
    insert into public.subscriptions (
      user_id, plan_id, payment_attempt_id, status, starts_at, ends_at, source
    ) values (
      professional.user_id, monthly_plan_id, null, 'active', now(), now() + interval '1 month', 'trial'
    );
  end loop;
end;
$$;

create or replace view public.public_pharmacy_medicine_catalogue
with (security_barrier = true)
as
  select id, name, category, dci, active_ingredient, concentration, dosage_form,
         package_size, in_stock, pharmacy_name, wilaya, municipality,
         pharmacy_address, working_hours, latitude, longitude
  from (
    select
      inventory.id,
      inventory.name,
      inventory.category,
      inventory.dci,
      inventory.active_ingredient,
      inventory.concentration,
      inventory.dosage_form,
      inventory.package_size,
      inventory.stock_quantity > 0 as in_stock,
      pharmacy.full_name as pharmacy_name,
      pharmacy.wilaya,
      pharmacy.municipality,
      pharmacy.pharmacy_address,
      pharmacy.pharmacy_working_hours as working_hours,
      pharmacy.latitude,
      pharmacy.longitude,
      row_number() over (
        partition by pharmacy.user_id
        order by inventory.updated_at desc, inventory.id
      ) as listing_number,
      exists (
        select 1 from public.subscriptions subscription
        where subscription.user_id = pharmacy.user_id
          and subscription.status = 'active'
          and subscription.starts_at <= now()
          and subscription.ends_at > now()
          and subscription.source in ('paid', 'manual_grant')
      ) as paid_subscription
    from public.pharmacy_inventory inventory
    join public.profiles pharmacy on pharmacy.user_id = inventory.pharmacy_id
    where pharmacy.category = 'pharmacy'
      and pharmacy.status = 'ready'
      and pharmacy.directory_visible
      and inventory.active
      and inventory.archived_at is null
      and inventory.stock_quantity > 0
      and exists (
        select 1 from public.subscriptions subscription
        where subscription.user_id = pharmacy.user_id
          and subscription.status = 'active'
          and subscription.starts_at <= now()
          and subscription.ends_at > now()
      )
  ) available_medicines
  where paid_subscription or listing_number <= 10;

revoke all on public.public_pharmacy_medicine_catalogue from public;
grant select on public.public_pharmacy_medicine_catalogue to anon, authenticated;

create or replace view public.public_professional_directory
with (security_barrier = true)
as
  select profile.full_name as display_name, profile.category, profile.wilaya, profile.specialty,
         profile.pharmacy_address as address, profile.latitude, profile.longitude,
         profile.municipality,
         profile.pharmacy_responsible_name as responsible_name,
         profile.pharmacy_working_hours as working_hours,
         profile.pharmacy_on_call_hours as on_call_hours,
         profile.pharmacy_logo_path as logo_path
  from public.profiles profile
  where profile.category in ('doctor', 'lab', 'pharmacy', 'radiology')
    and profile.status = 'ready'
    and profile.directory_visible
    and exists (
      select 1 from public.subscriptions subscription
      where subscription.user_id = profile.user_id
        and subscription.status = 'active'
        and subscription.starts_at <= now()
        and subscription.ends_at > now()
    );

create or replace function public.submit_manual_payment(
  p_user_id text,
  p_plan_id uuid,
  p_proof_path text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  applicant public.profiles%rowtype;
  selected_plan public.subscription_plans%rowtype;
  payment_id uuid;
  submission_id uuid;
  amount integer;
  eligible boolean;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Manual payment submission requires the service role';
  end if;
  if p_user_id is null or p_plan_id is null or p_proof_path is null
    or split_part(p_proof_path, '/', 1) <> p_user_id then
    raise exception using errcode = '22023', message = 'Invalid manual payment details';
  end if;

  select * into applicant from public.profiles where user_id = p_user_id for update;
  if not found or applicant.status <> 'ready' then
    raise exception using errcode = '42501', message = 'يجب أن يكون الحساب نشطاً لإرسال طلب الاشتراك';
  end if;
  select * into selected_plan from public.subscription_plans
  where id = p_plan_id and enabled for share;
  if not found then
    raise exception using errcode = 'P0002', message = 'الخطة غير متاحة حالياً';
  end if;
  eligible :=
    (selected_plan.audience = 'patient_advanced' and applicant.category = 'patient')
    or (selected_plan.audience = applicant.category::text and applicant.category in ('doctor', 'pharmacy', 'lab', 'radiology'))
    or (selected_plan.audience = 'professional_advertising' and applicant.category in ('lab', 'pharmacy'));
  if not eligible then
    raise exception using errcode = '42501', message = 'هذه الخطة غير متاحة لفئة حسابك';
  end if;
  if exists (
    select 1 from public.manual_payment_submissions s
    where s.user_id = p_user_id and s.status = 'pending'
  ) then
    raise exception using errcode = '23505', message = 'لديك طلب دفع قيد المراجعة بالفعل';
  end if;

  amount := coalesce(selected_plan.promo_price_dzd, selected_plan.price_dzd);
  insert into public.payment_attempts (
    user_id, plan_id, wilaya_snapshot, provider, amount_dzd, currency,
    audience, duration_months, status, provider_status
  ) values (
    p_user_id, selected_plan.id, applicant.wilaya, 'manual_transfer', amount, 'dzd',
    selected_plan.audience, selected_plan.duration_months, 'processing', 'awaiting_manual_review'
  ) returning id into payment_id;
  insert into public.manual_payment_submissions (payment_attempt_id, user_id, proof_path)
  values (payment_id, p_user_id, p_proof_path)
  returning id into submission_id;
  return submission_id;
end;
$$;

revoke all on function public.submit_manual_payment(text, uuid, text)
  from public, anon, authenticated;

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
     or p_audience not in ('patient_advanced', 'professional_advertising', 'doctor', 'pharmacy', 'lab', 'radiology')
     or p_duration_months not in (1, 12) or p_price_dzd not between 1 and 100000000
     or (p_promo_price_dzd is not null and p_promo_price_dzd not between 1 and p_price_dzd) then
    raise exception using errcode = '22023', message = 'Invalid subscription plan';
  end if;
  if p_plan_id is null then
    insert into public.subscription_plans
      (plan_key, name, description, audience, duration_months, price_dzd, promo_price_dzd, enabled, updated_at)
    values (p_plan_key, trim(p_name), coalesce(p_description, ''), p_audience, p_duration_months,
      p_price_dzd, p_promo_price_dzd, p_enabled, now())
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

create or replace function public.admin_grant_subscription(
  p_user_id text,
  p_plan_id uuid,
  p_actor_id text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  target public.profiles%rowtype;
  selected_plan public.subscription_plans%rowtype;
  starts timestamptz;
  ends timestamptz;
  subscription_id uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Manual subscription grants require the service role';
  end if;
  if p_user_id is null or length(trim(p_user_id)) not between 4 and 128
     or p_actor_id is null or length(trim(p_actor_id)) not between 4 and 128
     or p_plan_id is null or length(trim(coalesce(p_reason, ''))) not between 3 and 500 then
    raise exception using errcode = '22023', message = 'Invalid manual subscription grant';
  end if;

  select * into target from public.profiles where user_id = p_user_id for update;
  if not found or target.category not in ('doctor', 'lab', 'pharmacy', 'radiology') or target.status <> 'ready' then
    raise exception using errcode = 'P0002', message = 'An active, verified professional account was not found';
  end if;
  select * into selected_plan from public.subscription_plans
  where id = p_plan_id and enabled = true;
  if not found or selected_plan.audience <> target.category then
    raise exception using errcode = '22023', message = 'Plan is unavailable for this professional account';
  end if;

  select greatest(now(), coalesce(max(ends_at), now())) into starts
  from public.subscriptions
  where user_id = p_user_id and status = 'active' and ends_at > now();
  ends := starts + make_interval(months => selected_plan.duration_months);
  insert into public.subscriptions (
    user_id, plan_id, payment_attempt_id, status, starts_at, ends_at,
    source, granted_by, grant_reason
  ) values (
    p_user_id, p_plan_id, null, 'active', starts, ends,
    'manual_grant', p_actor_id, trim(p_reason)
  )
  returning id into subscription_id;

  insert into public.admin_audit_log (actor_id, action, target_id, metadata)
  values (
    p_actor_id, 'subscription.manually_granted', p_user_id,
    jsonb_build_object(
      'subscription_id', subscription_id, 'plan_id', selected_plan.id,
      'duration_months', selected_plan.duration_months, 'starts_at', starts,
      'ends_at', ends, 'reason', trim(p_reason)
    )
  );
  return jsonb_build_object('subscription_id', subscription_id, 'starts_at', starts, 'ends_at', ends, 'extended', starts > now());
end;
$$;
grant execute on function public.submit_manual_payment(text, uuid, text)
  to service_role;
