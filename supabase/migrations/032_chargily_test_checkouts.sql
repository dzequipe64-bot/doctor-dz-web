alter table public.payment_attempts
  drop constraint if exists payment_attempts_provider_check;
alter table public.payment_attempts
  add constraint payment_attempts_provider_check
  check (provider in ('legacy_chargily', 'manual_transfer', 'chargily'));

create index if not exists payment_attempts_chargily_user_status_idx
  on public.payment_attempts (user_id, plan_id, created_at desc)
  where provider = 'chargily' and status in ('pending', 'processing');

create or replace function public.create_chargily_payment_attempt(
  p_user_id text,
  p_plan_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  applicant public.profiles%rowtype;
  selected_plan public.subscription_plans%rowtype;
  existing_attempt public.payment_attempts%rowtype;
  payment_id uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Chargily checkout requires the service role';
  end if;
  if p_user_id is null or length(trim(p_user_id)) not between 1 and 128 or p_plan_id is null then
    raise exception using errcode = '22023', message = 'Invalid Chargily checkout request';
  end if;

  select * into applicant
  from public.profiles
  where user_id = p_user_id
  for update;
  if not found or applicant.status <> 'ready'
    or applicant.category not in ('doctor', 'pharmacy', 'lab', 'radiology') then
    raise exception using errcode = '42501', message = 'يجب اعتماد الحساب المهني قبل الدفع';
  end if;

  select * into selected_plan
  from public.subscription_plans
  where id = p_plan_id and enabled
  for share;
  if not found
    or selected_plan.audience <> applicant.category::text
    or selected_plan.duration_months not in (1, 12)
    or selected_plan.price_dzd <> (case selected_plan.duration_months
      when 1 then 1500
      when 12 then 12000
      else -1
    end)
    or selected_plan.promo_price_dzd is not null then
    raise exception using errcode = 'P0002', message = 'الخطة غير متاحة لفئة حسابك أو تغيّر سعرها';
  end if;

  select * into existing_attempt
  from public.payment_attempts
  where user_id = p_user_id
    and plan_id = selected_plan.id
    and provider = 'chargily'
    and status in ('pending', 'processing')
  order by created_at desc
  limit 1
  for update;
  if found then
    if existing_attempt.checkout_url is not null then
      return jsonb_build_object(
        'attempt_id', existing_attempt.id,
        'amount_dzd', existing_attempt.amount_dzd,
        'duration_months', existing_attempt.duration_months,
        'plan_name', selected_plan.name,
        'provider_checkout_id', existing_attempt.provider_checkout_id,
        'checkout_url', existing_attempt.checkout_url,
        'existing', true
      );
    end if;
    if existing_attempt.provider_checkout_id is not null then
      return jsonb_build_object(
        'attempt_id', existing_attempt.id,
        'amount_dzd', existing_attempt.amount_dzd,
        'duration_months', existing_attempt.duration_months,
        'plan_name', selected_plan.name,
        'provider_checkout_id', existing_attempt.provider_checkout_id,
        'checkout_url', null,
        'existing', true
      );
    end if;
    if existing_attempt.created_at > now() - interval '5 minutes' then
      return jsonb_build_object(
        'attempt_id', existing_attempt.id,
        'amount_dzd', existing_attempt.amount_dzd,
        'duration_months', existing_attempt.duration_months,
        'plan_name', selected_plan.name,
        'provider_checkout_id', existing_attempt.provider_checkout_id,
        'checkout_url', null,
        'creating', true
      );
    end if;
    update public.payment_attempts
    set status = 'failed', provider_status = 'checkout_creation_failed', updated_at = now()
    where id = existing_attempt.id and provider_checkout_id is null;
  end if;

  insert into public.payment_attempts (
    user_id, plan_id, wilaya_snapshot, provider, amount_dzd, currency,
    audience, duration_months, status, provider_status
  ) values (
    p_user_id, selected_plan.id, applicant.wilaya, 'chargily',
    selected_plan.price_dzd, 'dzd', selected_plan.audience,
    selected_plan.duration_months, 'pending', 'checkout_creating'
  )
  returning id into payment_id;

  return jsonb_build_object(
    'attempt_id', payment_id,
    'amount_dzd', selected_plan.price_dzd,
    'duration_months', selected_plan.duration_months,
    'plan_name', selected_plan.name,
    'provider_checkout_id', null,
    'checkout_url', null,
    'existing', false
  );
end;
$$;

create or replace function public.attach_chargily_checkout(
  p_user_id text,
  p_attempt_id uuid,
  p_checkout_id text,
  p_checkout_url text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Chargily checkout updates require the service role';
  end if;
  if p_user_id is null or p_attempt_id is null
    or p_checkout_id !~ '^[A-Za-z0-9_-]{1,200}$'
    or p_checkout_url !~ '^https://pay\.chargily\.dz/test/checkouts/[A-Za-z0-9_-]{1,200}/pay$' then
    raise exception using errcode = '22023', message = 'Invalid Chargily checkout response';
  end if;

  update public.payment_attempts
  set provider_checkout_id = p_checkout_id,
      checkout_url = p_checkout_url,
      provider_status = 'pending',
      updated_at = now()
  where id = p_attempt_id
    and user_id = p_user_id
    and provider = 'chargily'
    and status in ('pending', 'processing')
    and (provider_checkout_id is null or provider_checkout_id = p_checkout_id);
  if not found then
    raise exception using errcode = 'P0002', message = 'Chargily payment attempt is unavailable';
  end if;
end;
$$;

create or replace function public.mark_chargily_checkout_failed(
  p_user_id text,
  p_attempt_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Chargily checkout updates require the service role';
  end if;
  if p_user_id is null or p_attempt_id is null then
    raise exception using errcode = '22023', message = 'Invalid Chargily payment attempt';
  end if;

  update public.payment_attempts
  set status = 'failed', provider_status = 'checkout_creation_failed', updated_at = now()
  where id = p_attempt_id
    and user_id = p_user_id
    and provider = 'chargily'
    and provider_checkout_id is null
    and status = 'pending';
end;
$$;

create or replace function public.apply_chargily_checkout_event(
  p_event_id text,
  p_event_type text,
  p_checkout_id text,
  p_provider_status text,
  p_amount integer,
  p_currency text,
  p_livemode boolean,
  p_metadata jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  attempt public.payment_attempts%rowtype;
  applicant public.profiles%rowtype;
  event_record_id uuid;
  event_outcome text := 'ignored';
  metadata_attempt_id uuid;
  metadata_user_id text;
  metadata_plan_id uuid;
  should_activate boolean := false;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Verified Chargily events require the service role';
  end if;
  if p_event_id is null or length(p_event_id) not between 1 and 200
    or p_event_type is null or length(p_event_type) not between 1 and 120
    or p_checkout_id is null or length(p_checkout_id) not between 1 and 200 then
    raise exception using errcode = '22023', message = 'Invalid signed Chargily event';
  end if;
  if p_livemode is distinct from false then
    raise exception using errcode = '22023', message = 'Live Chargily events are disabled';
  end if;

  insert into public.payment_events (
    provider_event_id, event_type, checkout_id, processed, outcome, metadata
  ) values (
    'chargily:' || p_event_id, p_event_type, p_checkout_id, false, 'ignored',
    jsonb_build_object('livemode', false)
  )
  on conflict (provider_event_id) do nothing
  returning id into event_record_id;
  if event_record_id is null then
    return jsonb_build_object('duplicate', true, 'activated', false);
  end if;

  if p_event_type not in ('checkout.paid', 'checkout.failed', 'checkout.canceled') then
    update public.payment_events
    set processed = true, outcome = 'ignored'
    where id = event_record_id;
    return jsonb_build_object('duplicate', false, 'activated', false, 'outcome', 'ignored');
  end if;

  if p_amount is null or p_amount < 1 or lower(coalesce(p_currency, '')) <> 'dzd'
    or p_provider_status is null or length(p_provider_status) not between 1 and 40
    or p_metadata is null or jsonb_typeof(p_metadata) is distinct from 'object'
    or coalesce(p_metadata ->> 'attempt_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or coalesce(p_metadata ->> 'plan_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or length(coalesce(p_metadata ->> 'user_id', '')) not between 1 and 128 then
    event_outcome := 'rejected';
  else
    metadata_attempt_id := (p_metadata ->> 'attempt_id')::uuid;
    metadata_plan_id := (p_metadata ->> 'plan_id')::uuid;
    metadata_user_id := p_metadata ->> 'user_id';

    select * into attempt
    from public.payment_attempts
    where id = metadata_attempt_id
      and payment_attempts.user_id = metadata_user_id
      and payment_attempts.plan_id = metadata_plan_id
      and provider = 'chargily'
      and amount_dzd = p_amount
      and currency = lower(p_currency)
      and (provider_checkout_id is null or provider_checkout_id = p_checkout_id)
    for update;

    if found then
      update public.payment_attempts
      set provider_checkout_id = coalesce(provider_checkout_id, p_checkout_id),
          provider_status = p_provider_status,
          updated_at = now()
      where id = attempt.id;

      if p_event_type = 'checkout.paid' and p_provider_status = 'paid'
        and (attempt.status in ('pending', 'processing')
          or (attempt.status = 'failed' and attempt.provider_status = 'checkout_creation_failed')) then
        select * into applicant
        from public.profiles
        where user_id = attempt.user_id
        for update;
        should_activate := found
          and applicant.status = 'ready'
          and applicant.category::text = attempt.audience
          and attempt.duration_months in (1, 12);

        update public.payment_attempts
        set status = 'paid', provider_status = 'paid', paid_at = now(), updated_at = now()
        where id = attempt.id;

        if should_activate then
          insert into public.subscriptions (
            user_id, plan_id, payment_attempt_id, status, starts_at, ends_at, source
          ) values (
            attempt.user_id, attempt.plan_id, attempt.id, 'active', now(),
            now() + make_interval(months => attempt.duration_months), 'paid'
          );
          event_outcome := 'activated';
        else
          event_outcome := 'rejected';
        end if;
      else
        if p_event_type = 'checkout.failed' or p_provider_status = 'failed' then
          update public.payment_attempts
          set status = 'failed', updated_at = now()
          where id = attempt.id and status in ('pending', 'processing');
        elsif p_event_type = 'checkout.canceled' or p_provider_status = 'canceled' then
          update public.payment_attempts
          set status = 'canceled', updated_at = now()
          where id = attempt.id and status in ('pending', 'processing');
        elsif p_provider_status = 'processing' then
          update public.payment_attempts
          set status = 'processing', updated_at = now()
          where id = attempt.id and status = 'pending';
        end if;
        event_outcome := 'recorded';
      end if;
    else
      event_outcome := 'rejected';
    end if;
  end if;

  update public.payment_events
  set processed = true,
      outcome = event_outcome,
      metadata = jsonb_build_object(
        'livemode', false,
        'provider_status', p_provider_status,
        'amount_dzd', p_amount
      )
  where id = event_record_id;
  return jsonb_build_object('duplicate', false, 'activated', should_activate, 'outcome', event_outcome);
end;
$$;

revoke all on function public.create_chargily_payment_attempt(text, uuid),
  public.attach_chargily_checkout(text, uuid, text, text),
  public.mark_chargily_checkout_failed(text, uuid),
  public.apply_chargily_checkout_event(text, text, text, text, integer, text, boolean, jsonb)
  from public, anon, authenticated;
grant execute on function public.create_chargily_payment_attempt(text, uuid),
  public.attach_chargily_checkout(text, uuid, text, text),
  public.mark_chargily_checkout_failed(text, uuid),
  public.apply_chargily_checkout_event(text, text, text, text, integer, text, boolean, jsonb)
  to service_role;
