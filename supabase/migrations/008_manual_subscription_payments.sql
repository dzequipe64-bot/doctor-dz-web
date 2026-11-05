alter table public.payment_attempts
  drop constraint if exists payment_attempts_provider_check;
update public.payment_attempts
set provider = 'legacy_chargily'
where provider = 'chargily';
alter table public.payment_attempts
  add constraint payment_attempts_provider_check
  check (provider in ('legacy_chargily', 'manual_transfer'));
alter table public.payment_attempts
  alter column provider set default 'manual_transfer';

create table public.manual_payment_submissions (
  id uuid primary key default gen_random_uuid(),
  payment_attempt_id uuid not null unique references public.payment_attempts(id) on delete restrict,
  user_id text not null references public.profiles(user_id) on delete restrict,
  proof_path text not null unique,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  review_reason text check (review_reason is null or length(review_reason) <= 500),
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by text,
  check ((status = 'pending' and reviewed_at is null and reviewed_by is null)
      or (status <> 'pending' and reviewed_at is not null and reviewed_by is not null))
);

create index manual_payment_submissions_queue_idx
  on public.manual_payment_submissions (submitted_at asc)
  where status = 'pending';
create index manual_payment_submissions_user_idx
  on public.manual_payment_submissions (user_id, submitted_at desc);
create unique index manual_payment_one_pending_per_user
  on public.manual_payment_submissions (user_id)
  where status = 'pending';

alter table public.manual_payment_submissions enable row level security;
revoke all on public.manual_payment_submissions from public, anon, authenticated;
grant all on public.manual_payment_submissions to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'manual-payment-proofs',
  'manual-payment-proofs',
  false,
  5242880,
  array['application/pdf', 'image/jpeg', 'image/png']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

alter table public.admin_audit_log drop constraint admin_audit_log_action_check;
alter table public.admin_audit_log add constraint admin_audit_log_action_check check (action in (
  'verification.approved', 'verification.rejected', 'user.blocked', 'user.unblocked',
  'admin.role.granted', 'admin.role.revoked',
  'plan.created', 'plan.updated', 'subscription.canceled', 'refund.recorded',
  'content.created', 'content.updated', 'content.deleted', 'directory.updated',
  'manual-payment.approved', 'manual-payment.rejected'
));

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

create or replace function public.review_manual_payment(
  p_submission_id uuid,
  p_actor_id text,
  p_decision text,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  submission public.manual_payment_submissions%rowtype;
  attempt public.payment_attempts%rowtype;
  starts timestamptz := now();
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Manual payment review requires the service role';
  end if;
  if p_actor_id is null or p_decision not in ('approved', 'rejected')
     or (p_reason is not null and length(trim(p_reason)) > 500)
     or (p_decision = 'rejected' and length(trim(coalesce(p_reason, ''))) < 3) then
    raise exception using errcode = '22023', message = 'بيانات مراجعة إثبات الدفع غير صالحة';
  end if;

  select * into submission from public.manual_payment_submissions
  where id = p_submission_id and status = 'pending' for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'طلب الدفع غير موجود أو تمت مراجعته';
  end if;
  select * into attempt from public.payment_attempts
  where id = submission.payment_attempt_id and user_id = submission.user_id
    and provider = 'manual_transfer' and status = 'processing'
  for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'حالة محاولة الدفع لا تسمح بالمراجعة';
  end if;

  update public.manual_payment_submissions
  set status = p_decision,
      review_reason = nullif(trim(p_reason), ''),
      reviewed_at = now(),
      reviewed_by = p_actor_id
  where id = submission.id;

  if p_decision = 'approved' then
    update public.payment_attempts
    set status = 'paid', provider_status = 'manually_verified', paid_at = now(), updated_at = now()
    where id = attempt.id and status = 'processing';
    if not found then
      raise exception using errcode = 'P0001', message = 'تعذر تحديث حالة الدفع';
    end if;
    insert into public.subscriptions (
      user_id, plan_id, payment_attempt_id, status, starts_at, ends_at
    ) values (
      attempt.user_id, attempt.plan_id, attempt.id, 'active', starts,
      starts + make_interval(months => attempt.duration_months)
    );
  else
    update public.payment_attempts
    set status = 'failed', provider_status = 'manual_transfer_rejected', updated_at = now()
    where id = attempt.id and status = 'processing';
    if not found then
      raise exception using errcode = 'P0001', message = 'تعذر تحديث حالة الدفع';
    end if;
  end if;

  insert into public.admin_audit_log (actor_id, action, target_id, metadata)
  values (
    p_actor_id,
    'manual-payment.' || p_decision,
    submission.user_id,
    jsonb_build_object('submission_id', submission.id, 'payment_attempt_id', attempt.id)
  );
end;
$$;

revoke all on function public.submit_manual_payment(text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.submit_manual_payment(text, uuid, text)
  to service_role;
revoke all on function public.review_manual_payment(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.review_manual_payment(uuid, text, text, text)
  to service_role;

drop function public.apply_verified_chargily_event(text, text, text, text, integer, text, uuid, jsonb);
