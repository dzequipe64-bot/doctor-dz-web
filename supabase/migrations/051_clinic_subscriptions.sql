-- Phase 7: clinic subscription, one-month trial after approval, CCP manual payment.
-- Hospitals (private and public) never get a trial, subscription or payment.

-- 1. Plan / payment audiences: add 'clinic'.
alter table public.subscription_plans drop constraint if exists subscription_plans_audience_check;
alter table public.subscription_plans
  add constraint subscription_plans_audience_check
  check (audience in ('patient_advanced', 'professional_advertising', 'doctor', 'pharmacy', 'lab', 'radiology', 'clinic'));
alter table public.payment_attempts drop constraint if exists payment_attempts_audience_check;
alter table public.payment_attempts
  add constraint payment_attempts_audience_check
  check (audience in ('patient_advanced', 'professional_advertising', 'doctor', 'pharmacy', 'lab', 'radiology', 'clinic'));

-- 2. Default clinic plans (same prices as doctors; editable by admin afterwards).
insert into public.subscription_plans
  (plan_key, name, description, audience, duration_months, price_dzd, promo_price_dzd, enabled)
values
  ('clinic-professional-monthly', 'اشتراك العيادة — شهري',
   '١٥٠٠ دج لمدة شهر بعد انتهاء التجربة المجانية.', 'clinic', 1, 1500, null, true),
  ('clinic-professional-yearly', 'اشتراك العيادة — سنوي',
   '١٢٠٠٠ دج لمدة سنة بعد انتهاء التجربة المجانية.', 'clinic', 12, 12000, null, true)
on conflict (plan_key) do nothing;

-- 3. Admin plan editor accepts the clinic audience.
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
     or p_audience not in ('patient_advanced', 'professional_advertising', 'doctor', 'pharmacy', 'lab', 'radiology', 'clinic')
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
revoke all on function public.admin_upsert_plan(text, uuid, text, text, text, text, integer, integer, integer, boolean)
  from public, anon, authenticated;
grant execute on function public.admin_upsert_plan(text, uuid, text, text, text, text, integer, integer, integer, boolean)
  to service_role;

-- 4. Hard guarantee: hospital accounts can never hold billing records.
create or replace function public.block_hospital_billing()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.profiles p
    where p.user_id = new.user_id and p.category::text = 'hospital'
  ) then
    raise exception using errcode = '42501',
      message = 'المستشفيات لا تخضع لأي اشتراك أو تجربة مجانية أو دفع';
  end if;
  return new;
end;
$$;
revoke all on function public.block_hospital_billing() from public, anon, authenticated;

drop trigger if exists subscriptions_block_hospital on public.subscriptions;
create trigger subscriptions_block_hospital before insert on public.subscriptions
  for each row execute function public.block_hospital_billing();
drop trigger if exists payment_attempts_block_hospital on public.payment_attempts;
create trigger payment_attempts_block_hospital before insert on public.payment_attempts
  for each row execute function public.block_hospital_billing();
drop trigger if exists manual_payments_block_hospital on public.manual_payment_submissions;
create trigger manual_payments_block_hospital before insert on public.manual_payment_submissions
  for each row execute function public.block_hospital_billing();

-- 5. Trial: clinics get one month, only when the admin approval makes the profile ready.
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
    or new.category::text not in ('doctor', 'pharmacy', 'lab', 'radiology', 'clinic') then
    return new;
  end if;
  if new.category::text = 'clinic' and not exists (
    select 1 from public.healthcare_facilities f
    where f.owner_id = new.user_id and f.facility_type = 'clinic'
      and f.verification_status = 'APPROVED'
  ) then
    return new;
  end if;

  select id into monthly_plan_id
  from public.subscription_plans
  where plan_key = new.category::text || '-professional-monthly'
    and enabled;
  if monthly_plan_id is null then
    raise exception using errcode = 'P0002', message = 'Professional monthly plan is unavailable';
  end if;

  if not exists (select 1 from public.subscriptions where user_id = new.user_id) then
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

-- 6. Eligibility for manual payment: clinics may pay for the clinic audience only.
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
  if applicant.category::text = 'hospital' then
    raise exception using errcode = '42501', message = 'المستشفيات لا تخضع لأي اشتراك أو دفع';
  end if;
  select * into selected_plan from public.subscription_plans
  where id = p_plan_id and enabled for share;
  if not found then
    raise exception using errcode = 'P0002', message = 'الخطة غير متاحة حالياً';
  end if;
  eligible :=
    (selected_plan.audience = 'patient_advanced' and applicant.category::text = 'patient')
    or (selected_plan.audience = applicant.category::text
        and applicant.category::text in ('doctor', 'pharmacy', 'lab', 'radiology', 'clinic'))
    or (selected_plan.audience = 'professional_advertising' and applicant.category::text in ('lab', 'pharmacy'));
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
revoke all on function public.submit_manual_payment(text, uuid, text) from public, anon, authenticated;
grant execute on function public.submit_manual_payment(text, uuid, text) to service_role;

-- 7. In-site notifications for clinic billing events.
create or replace function public.notify_clinic_billing_event(
  p_user_id text,
  p_event_key text,
  p_title text,
  p_message text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  clinic_id uuid;
begin
  select f.id into clinic_id from public.healthcare_facilities f
  where f.owner_id = p_user_id and f.facility_type = 'clinic';
  if clinic_id is null then return; end if;
  insert into public.facility_notifications (recipient_id, facility_id, title, message, event_key)
  values (p_user_id, clinic_id, p_title, p_message, p_event_key)
  on conflict (recipient_id, event_key) do nothing;
end;
$$;
revoke all on function public.notify_clinic_billing_event(text, text, text, text)
  from public, anon, authenticated;

create or replace function public.notify_clinic_subscription_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.source = 'trial' then
    perform public.notify_clinic_billing_event(new.user_id, 'trial-started:' || new.id,
      'بدأت التجربة المجانية',
      'تم تفعيل تجربة مجانية لمدة شهر حتى ' || to_char(new.ends_at, 'YYYY-MM-DD') || '.');
  elsif new.source = 'paid' then
    perform public.notify_clinic_billing_event(new.user_id, 'subscription-active:' || new.id,
      'تم تفعيل الاشتراك',
      'اشتراكك ساري حتى ' || to_char(new.ends_at, 'YYYY-MM-DD') || '.');
  end if;
  return new;
end;
$$;
revoke all on function public.notify_clinic_subscription_created() from public, anon, authenticated;
drop trigger if exists subscriptions_notify_clinic on public.subscriptions;
create trigger subscriptions_notify_clinic after insert on public.subscriptions
  for each row execute function public.notify_clinic_subscription_created();

create or replace function public.notify_clinic_payment_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform public.notify_clinic_billing_event(new.user_id, 'payment-received:' || new.id,
      'تم استلام إثبات الدفع', 'طلبك قيد المراجعة من الإدارة. سيصلك إشعار بالنتيجة.');
  elsif new.status = 'rejected' and old.status = 'pending' then
    perform public.notify_clinic_billing_event(new.user_id, 'payment-rejected:' || new.id,
      'تم رفض إثبات الدفع',
      'السبب: ' || left(coalesce(new.review_reason, 'غير محدد'), 200) || '. يمكنك إرسال إثبات جديد.');
  elsif new.status = 'approved' and old.status = 'pending' then
    perform public.notify_clinic_billing_event(new.user_id, 'payment-approved:' || new.id,
      'تم قبول الدفع', 'تمت الموافقة على إثبات الدفع وتفعيل الاشتراك.');
  end if;
  return new;
end;
$$;
revoke all on function public.notify_clinic_payment_event() from public, anon, authenticated;
drop trigger if exists manual_payments_notify_clinic_insert on public.manual_payment_submissions;
create trigger manual_payments_notify_clinic_insert after insert on public.manual_payment_submissions
  for each row execute function public.notify_clinic_payment_event();
drop trigger if exists manual_payments_notify_clinic_update on public.manual_payment_submissions;
create trigger manual_payments_notify_clinic_update after update of status on public.manual_payment_submissions
  for each row execute function public.notify_clinic_payment_event();

-- Deadline reminders (ending in <= 7 days / expired). Idempotent through event_key.
create or replace function public.notify_clinic_subscription_deadlines()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  item record;
  total integer := 0;
begin
  if auth.role() is distinct from 'service_role' and current_user <> 'postgres' then
    raise exception using errcode = '42501', message = 'Deadline notifications require a trusted database role';
  end if;
  for item in
    select s.id, s.user_id, s.source, s.status, s.ends_at
    from public.subscriptions s
    join public.profiles p on p.user_id = s.user_id and p.category::text = 'clinic'
    where (s.status = 'active' and s.ends_at <= now() + interval '7 days' and s.ends_at > now())
       or (s.status = 'expired')
  loop
    if item.status = 'expired' then
      perform public.notify_clinic_billing_event(item.user_id, 'expired:' || item.id,
        case when item.source = 'trial' then 'انتهت التجربة المجانية' else 'انتهى الاشتراك' end,
        'تم تقييد الميزات المدفوعة. بياناتك محفوظة ويمكنك التجديد في أي وقت.');
    else
      perform public.notify_clinic_billing_event(item.user_id, 'ending-soon:' || item.id,
        case when item.source = 'trial' then 'التجربة المجانية تنتهي قريباً' else 'اشتراكك ينتهي قريباً' end,
        'ينتهي في ' || to_char(item.ends_at, 'YYYY-MM-DD') || '. جدّد لتفادي توقف الميزات.');
    end if;
    total := total + 1;
  end loop;
  return total;
end;
$$;
revoke all on function public.notify_clinic_subscription_deadlines() from public, anon, authenticated;
grant execute on function public.notify_clinic_subscription_deadlines() to service_role;

select cron.schedule(
  'doctor-dz-clinic-subscription-deadlines',
  '37 2 * * *',
  $cron$select public.notify_clinic_subscription_deadlines();$cron$
);

-- 8. Derived billing status for the clinic portal and admin.
create or replace function public.get_facility_billing(p_owner_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_profile public.profiles%rowtype;
  facility public.healthcare_facilities%rowtype;
  current_sub record;
  last_sub record;
  pending_pay record;
  last_rejected record;
  billing_state text;
  plans jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Billing status requires the service role';
  end if;
  select * into owner_profile from public.profiles where user_id = p_owner_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Account not found';
  end if;
  if owner_profile.category::text <> 'clinic' then
    return jsonb_build_object('billing_applicable', false, 'category', owner_profile.category::text);
  end if;

  select * into facility from public.healthcare_facilities
  where owner_id = p_owner_id and facility_type = 'clinic';

  select s.source, s.status, s.starts_at, s.ends_at into current_sub
  from public.subscriptions s
  where s.user_id = p_owner_id and s.status = 'active' and s.starts_at <= now() and s.ends_at > now()
  order by s.ends_at desc limit 1;
  select s.source, s.ends_at into last_sub
  from public.subscriptions s where s.user_id = p_owner_id
  order by s.ends_at desc limit 1;
  select m.submitted_at into pending_pay
  from public.manual_payment_submissions m where m.user_id = p_owner_id and m.status = 'pending'
  limit 1;
  select m.review_reason, m.reviewed_at into last_rejected
  from public.manual_payment_submissions m
  where m.user_id = p_owner_id and m.status = 'rejected'
  order by m.reviewed_at desc limit 1;

  billing_state := case
    when facility.id is null or facility.verification_status <> 'APPROVED' then 'NOT_STARTED'
    when current_sub.source = 'trial' then 'TRIAL_ACTIVE'
    when current_sub.source is not null then 'ACTIVE'
    when pending_pay.submitted_at is not null then 'PAYMENT_PENDING'
    when last_sub.source = 'trial' then 'TRIAL_EXPIRED'
    when last_sub.source is not null then 'SUBSCRIPTION_EXPIRED'
    else 'NOT_STARTED'
  end;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', sp.id, 'plan_key', sp.plan_key, 'name', sp.name, 'description', sp.description,
    'duration_months', sp.duration_months, 'price_dzd', sp.price_dzd, 'promo_price_dzd', sp.promo_price_dzd
  ) order by sp.duration_months), '[]'::jsonb) into plans
  from public.subscription_plans sp where sp.audience = 'clinic' and sp.enabled;

  return jsonb_build_object(
    'billing_applicable', true,
    'state', billing_state,
    'ends_at', current_sub.ends_at,
    'days_left', case when current_sub.ends_at is null then null
      else greatest(0, ceil(extract(epoch from (current_sub.ends_at - now())) / 86400.0))::int end,
    'payment_pending_since', pending_pay.submitted_at,
    'last_rejection', case when last_rejected.reviewed_at is null then null
      else jsonb_build_object('reason', last_rejected.review_reason, 'at', last_rejected.reviewed_at) end,
    'plans', plans
  );
end;
$$;
revoke all on function public.get_facility_billing(text) from public, anon, authenticated;
grant execute on function public.get_facility_billing(text) to service_role;
