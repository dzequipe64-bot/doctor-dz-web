-- Allows live Chargily events. The webhook checks that the event mode matches CHARGILY_MODE
-- and that it is signed with that mode's secret key before calling this function.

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
  if p_livemode is null then
    raise exception using errcode = '22023', message = 'Chargily event mode is required';
  end if;

  insert into public.payment_events (
    provider_event_id, event_type, checkout_id, processed, outcome, metadata
  ) values (
    'chargily:' || p_event_id, p_event_type, p_checkout_id, false, 'ignored',
    jsonb_build_object('livemode', p_livemode)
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
        'livemode', p_livemode,
        'provider_status', p_provider_status,
        'amount_dzd', p_amount
      )
  where id = event_record_id;
  return jsonb_build_object('duplicate', false, 'activated', should_activate, 'outcome', event_outcome);
end;
$$;

-- A checkout created in one mode cannot be paid after switching to the other.
create or replace function public.cancel_stale_chargily_attempt(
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
  update public.payment_attempts
  set status = 'canceled', updated_at = now()
  where id = p_attempt_id
    and user_id = p_user_id
    and provider = 'chargily'
    and status in ('pending', 'processing');
end;
$$;

revoke all on function public.cancel_stale_chargily_attempt(text, uuid) from public, anon, authenticated;
grant execute on function public.cancel_stale_chargily_attempt(text, uuid) to service_role;
