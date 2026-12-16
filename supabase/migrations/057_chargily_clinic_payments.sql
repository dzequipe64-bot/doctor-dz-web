-- Chargily online payment for private clinics (hospitals stay blocked by block_hospital_billing).
-- Same prices/plan checks as doctors; clinic must have an APPROVED facility file.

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
    or applicant.category::text not in ('doctor', 'pharmacy', 'lab', 'radiology', 'clinic') then
    raise exception using errcode = '42501', message = 'يجب اعتماد الحساب المهني قبل الدفع';
  end if;

  if applicant.category::text = 'clinic' and not exists (
    select 1 from public.healthcare_facilities hf
    where hf.owner_id = applicant.user_id and hf.facility_type = 'clinic'
      and hf.verification_status = 'APPROVED'
  ) then
    raise exception using errcode = '42501', message = 'يجب اعتماد ملف العيادة قبل الدفع';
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

revoke all on function public.create_chargily_payment_attempt(text, uuid) from public, anon, authenticated;
grant execute on function public.create_chargily_payment_attempt(text, uuid) to service_role;
