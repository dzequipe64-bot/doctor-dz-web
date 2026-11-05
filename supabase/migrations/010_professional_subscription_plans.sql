alter table public.subscription_plans
  drop constraint if exists subscription_plans_audience_check,
  drop constraint if exists subscription_plans_duration_months_check;
alter table public.subscription_plans
  add constraint subscription_plans_audience_check
    check (audience in ('patient_advanced', 'professional_advertising', 'doctor', 'pharmacy', 'lab')),
  add constraint subscription_plans_duration_months_check
    check (duration_months in (1, 6, 12));

alter table public.payment_attempts
  drop constraint if exists payment_attempts_audience_check,
  drop constraint if exists payment_attempts_duration_months_check;
alter table public.payment_attempts
  add constraint payment_attempts_audience_check
    check (audience in ('patient_advanced', 'professional_advertising', 'doctor', 'pharmacy', 'lab')),
  add constraint payment_attempts_duration_months_check
    check (duration_months in (1, 6, 12));

update public.subscription_plans
set name = case plan_key
      when 'patient-advanced-monthly' then 'المريض المتقدم — شهري'
      when 'patient-advanced-yearly' then 'المريض المتقدم — سنوي'
      when 'professional-ad-monthly' then 'الخطة المهنية السابقة — شهري'
      when 'professional-ad-yearly' then 'الخطة المهنية السابقة — سنوي'
    end,
    description = case plan_key
      when 'patient-advanced-monthly' then 'خطة مريض سابقة؛ غير متاحة للاشتراك الجديد.'
      when 'patient-advanced-yearly' then 'خطة مريض سابقة؛ غير متاحة للاشتراك الجديد.'
      when 'professional-ad-monthly' then 'خطة مهنية سابقة؛ غير متاحة للاشتراك الجديد.'
      when 'professional-ad-yearly' then 'خطة مهنية سابقة؛ غير متاحة للاشتراك الجديد.'
    end,
    enabled = false,
    updated_at = now()
where plan_key in (
  'patient-advanced-monthly',
  'patient-advanced-yearly',
  'professional-ad-monthly',
  'professional-ad-yearly'
);

insert into public.subscription_plans
  (plan_key, name, description, audience, duration_months, price_dzd, promo_price_dzd, enabled)
values
  ('doctor-professional-monthly', 'اشتراك الطبيب — شهري', 'مساهمة مهنية شهرية لاستمرارية المنصة؛ مزايا الحساب الطبي تخضع للتوثيق والموافقات اللازمة.', 'doctor', 1, 1500, null, true),
  ('doctor-professional-six-months', 'اشتراك الطبيب — ٦ أشهر', 'مساهمة مهنية لمدة ستة أشهر لاستمرارية المنصة؛ مزايا الحساب الطبي تخضع للتوثيق والموافقات اللازمة.', 'doctor', 6, 6000, null, true),
  ('doctor-professional-yearly', 'اشتراك الطبيب — سنوي', 'مساهمة مهنية سنوية لاستمرارية المنصة؛ مزايا الحساب الطبي تخضع للتوثيق والموافقات اللازمة.', 'doctor', 12, 9990, null, true),
  ('pharmacy-professional-monthly', 'اشتراك الصيدلية — شهري', 'مساهمة مهنية شهرية لاستمرارية المنصة؛ مزايا حساب الصيدلية تخضع للتوثيق والموافقات اللازمة.', 'pharmacy', 1, 1500, null, true),
  ('pharmacy-professional-six-months', 'اشتراك الصيدلية — ٦ أشهر', 'مساهمة مهنية لمدة ستة أشهر لاستمرارية المنصة؛ مزايا حساب الصيدلية تخضع للتوثيق والموافقات اللازمة.', 'pharmacy', 6, 6000, null, true),
  ('pharmacy-professional-yearly', 'اشتراك الصيدلية — سنوي', 'مساهمة مهنية سنوية لاستمرارية المنصة؛ مزايا حساب الصيدلية تخضع للتوثيق والموافقات اللازمة.', 'pharmacy', 12, 9990, null, true),
  ('lab-professional-monthly', 'اشتراك المخبر — شهري', 'مساهمة مهنية شهرية لاستمرارية المنصة؛ مزايا حساب المخبر تخضع للتوثيق والموافقات اللازمة.', 'lab', 1, 1500, null, true),
  ('lab-professional-six-months', 'اشتراك المخبر — ٦ أشهر', 'مساهمة مهنية لمدة ستة أشهر لاستمرارية المنصة؛ مزايا حساب المخبر تخضع للتوثيق والموافقات اللازمة.', 'lab', 6, 6000, null, true),
  ('lab-professional-yearly', 'اشتراك المخبر — سنوي', 'مساهمة مهنية سنوية لاستمرارية المنصة؛ مزايا حساب المخبر تخضع للتوثيق والموافقات اللازمة.', 'lab', 12, 9990, null, true)
on conflict (plan_key) do update
set name = excluded.name,
    description = excluded.description,
    audience = excluded.audience,
    duration_months = excluded.duration_months,
    price_dzd = excluded.price_dzd,
    promo_price_dzd = excluded.promo_price_dzd,
    enabled = excluded.enabled,
    updated_at = now();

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
     or p_audience not in ('patient_advanced', 'professional_advertising', 'doctor', 'pharmacy', 'lab')
     or p_duration_months not in (1, 6, 12) or p_price_dzd not between 1 and 100000000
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
  eligible := (selected_plan.audience = 'patient_advanced' and applicant.category = 'patient')
    or (selected_plan.audience = 'doctor' and applicant.category = 'doctor')
    or (selected_plan.audience = 'lab' and applicant.category = 'lab')
    or (selected_plan.audience = 'pharmacy' and applicant.category = 'pharmacy')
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
