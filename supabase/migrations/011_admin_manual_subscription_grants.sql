alter table public.subscriptions
  alter column payment_attempt_id drop not null,
  add column source text not null default 'paid',
  add column granted_by text,
  add column grant_reason text,
  add constraint subscriptions_source_check
    check (source in ('paid', 'manual_grant')),
  add constraint subscriptions_source_details_check
    check (
      (source = 'paid' and payment_attempt_id is not null and granted_by is null and grant_reason is null)
      or
      (source = 'manual_grant' and payment_attempt_id is null and granted_by is not null
        and grant_reason is not null and length(trim(grant_reason)) between 3 and 500)
    );

alter table public.admin_audit_log drop constraint admin_audit_log_action_check;
alter table public.admin_audit_log add constraint admin_audit_log_action_check check (action in (
  'verification.approved', 'verification.rejected', 'user.blocked', 'user.unblocked',
  'admin.role.granted', 'admin.role.revoked',
  'plan.created', 'plan.updated', 'subscription.canceled', 'subscription.manually_granted',
  'refund.recorded',
  'content.created', 'content.updated', 'content.deleted', 'directory.updated',
  'manual-payment.approved', 'manual-payment.rejected'
));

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

  select * into target from public.profiles
  where user_id = p_user_id
  for update;
  if not found or target.category not in ('doctor', 'lab', 'pharmacy') or target.status <> 'ready' then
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
    p_actor_id,
    'subscription.manually_granted',
    p_user_id,
    jsonb_build_object(
      'subscription_id', subscription_id,
      'plan_id', selected_plan.id,
      'duration_months', selected_plan.duration_months,
      'starts_at', starts,
      'ends_at', ends,
      'reason', trim(p_reason)
    )
  );

  return jsonb_build_object(
    'subscription_id', subscription_id,
    'starts_at', starts,
    'ends_at', ends,
    'extended', starts > now()
  );
end;
$$;

revoke all on function public.admin_grant_subscription(text, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.admin_grant_subscription(text, uuid, text, text)
  to service_role;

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
  where source = 'paid' and status = 'active' and starts_at <= now() and ends_at > now();
  select count(*) into churned from public.subscriptions
  where source = 'paid'
    and ((status = 'canceled' and canceled_at >= p_start and canceled_at < p_end)
      or (status = 'expired' and expired_at >= p_start and expired_at < p_end));
  select count(*) into churn_denominator from public.subscriptions
  where source = 'paid'
    and ((starts_at < p_start and ends_at > p_start
      and (status = 'active' or (status = 'canceled' and canceled_at >= p_start)
        or (status = 'expired' and expired_at >= p_start)))
      or (starts_at >= p_start and starts_at < p_end));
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
      'definition', 'الإلغاءات والانتهاء خلال الفترة ÷ الاشتراكات المدفوعة النشطة عند بدايتها مضافاً إليها الاشتراكات المدفوعة الجديدة خلالها'),
    'free_to_paid', jsonb_build_object('conversions', paid_conversions, 'new_user_denominator', new_users, 'rate_percent', conversion_rate),
    'revenue_by_wilaya', revenue_by_wilaya
  );
end;
$$;

revoke all on function public.admin_get_reports(timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.admin_get_reports(timestamptz, timestamptz)
  to service_role;
