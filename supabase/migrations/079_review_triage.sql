-- Review triage: marks pending verification and manual-payment requests with the reasons an
-- administrator should look at first. It never approves or rejects anything: every decision
-- stays with a human reviewer. Flags are stored apart from the requests themselves.

create table public.review_triage_flags (
  kind text not null check (kind in ('verification', 'manual_payment')),
  target_id uuid not null,
  severity text not null check (severity in ('ok', 'warn', 'block')),
  reasons text[] not null default '{}',
  checked_at timestamptz not null default now(),
  primary key (kind, target_id)
);
alter table public.review_triage_flags enable row level security;
revoke all on public.review_triage_flags from public, anon, authenticated;
grant all on public.review_triage_flags to service_role;

create or replace function public.run_review_triage()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  touched integer := 0;
  step integer;
begin
  if auth.role() is distinct from 'service_role' and current_user <> 'postgres' then
    raise exception using errcode = '42501', message = 'Review triage requires a trusted database role';
  end if;

  -- Drop flags of requests that were already decided.
  delete from public.review_triage_flags f
  where (f.kind = 'verification' and not exists (
          select 1 from public.verification_submissions v where v.id = f.target_id and v.status = 'pending'))
     or (f.kind = 'manual_payment' and not exists (
          select 1 from public.manual_payment_submissions m where m.id = f.target_id and m.status = 'pending'));

  -- Professional verification requests.
  insert into public.review_triage_flags (kind, target_id, severity, reasons, checked_at)
  select 'verification', v.id,
         case when cardinality(b.blockers) > 0 then 'block'
              when cardinality(w.warnings) > 0 then 'warn'
              else 'ok' end,
         b.blockers || w.warnings,
         now()
  from public.verification_submissions v
  join public.profiles p on p.user_id = v.user_id
  cross join lateral (
    select regexp_replace(upper(v.license_number), '[^A-Z0-9]', '', 'g') as normalized
  ) n
  cross join lateral (
    select array_remove(array[
      case when p.status::text = 'blocked' then 'الحساب محظور'::text end,
      case when exists (
        select 1 from public.verification_submissions o
        where o.id <> v.id and o.user_id <> v.user_id and o.category = v.category
          and o.status in ('pending', 'approved')
          and regexp_replace(upper(o.license_number), '[^A-Z0-9]', '', 'g') = n.normalized
      ) then 'رقم الترخيص مستخدم في حساب آخر'::text end
    ], null) as blockers
  ) b
  cross join lateral (
    select array_remove(array[
      case when length(n.normalized) < 4 then 'رقم الترخيص قصير جداً'::text end,
      case when length(n.normalized) >= 4 and n.normalized ~ '^(.)\1+$' then 'رقم الترخيص رمز واحد مكرر'::text end,
      case when (
        select count(*) from public.verification_submissions o
        where o.user_id = v.user_id and o.status = 'rejected'
      ) >= 2 then 'رُفض هذا الحساب مرتين أو أكثر سابقاً'::text end,
      case when v.submitted_at < now() - interval '48 hours' then 'ينتظر المراجعة أكثر من يومين'::text end
    ], null) as warnings
  ) w
  where v.status = 'pending'
  on conflict (kind, target_id) do update
    set severity = excluded.severity, reasons = excluded.reasons, checked_at = excluded.checked_at;
  get diagnostics step = row_count;
  touched := touched + step;

  -- Manual payment proofs.
  insert into public.review_triage_flags (kind, target_id, severity, reasons, checked_at)
  select 'manual_payment', m.id,
         case when cardinality(b.blockers) > 0 then 'block'
              when cardinality(w.warnings) > 0 then 'warn'
              else 'ok' end,
         b.blockers || w.warnings,
         now()
  from public.manual_payment_submissions m
  join public.payment_attempts a on a.id = m.payment_attempt_id
  join public.profiles p on p.user_id = m.user_id
  cross join lateral (
    select array_remove(array[
      case when a.status <> 'processing' then 'حالة محاولة الدفع غير متسقة'::text end,
      case when p.status::text <> 'ready' then 'الحساب غير نشط'::text end
    ], null) as blockers
  ) b
  cross join lateral (
    select array_remove(array[
      case when (
        select count(*) from public.manual_payment_submissions o
        where o.user_id = m.user_id and o.status = 'rejected' and o.reviewed_at > now() - interval '30 days'
      ) >= 2 then 'رُفض لهذا الحساب أكثر من إثبات خلال 30 يوماً'::text end,
      case when exists (
        select 1 from public.subscriptions s
        where s.user_id = m.user_id and s.status = 'active' and s.ends_at > now() + interval '30 days'
      ) then 'لديه اشتراك ساري لأكثر من 30 يوماً'::text end,
      case when m.submitted_at < now() - interval '48 hours' then 'ينتظر المراجعة أكثر من يومين'::text end
    ], null) as warnings
  ) w
  where m.status = 'pending'
  on conflict (kind, target_id) do update
    set severity = excluded.severity, reasons = excluded.reasons, checked_at = excluded.checked_at;
  get diagnostics step = row_count;
  touched := touched + step;

  return touched;
end;
$$;
revoke all on function public.run_review_triage() from public, anon, authenticated;
grant execute on function public.run_review_triage() to service_role;
