-- Fix: billing functions compared healthcare_facilities.facility_type with 'clinic', but the stored
-- value is 'clinic_private'. Approved clinics never received their trial and could not pay.

-- 1. Patch every function that still holds the wrong comparison (grants and triggers are kept).
do $$
declare
  target record;
begin
  for target in
    select p.oid from pg_catalog.pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
      and p.prosrc like '%facility_type = ''clinic''%'
  loop
    execute replace(pg_catalog.pg_get_functiondef(target.oid),
      'facility_type = ''clinic''', 'facility_type = ''clinic_private''');
  end loop;
end;
$$;

-- 2. Approved clinics that never had any subscription get the one-month trial, starting now.
insert into public.subscriptions (user_id, plan_id, payment_attempt_id, status, starts_at, ends_at, source)
select f.owner_id, sp.id, null, 'active', now(), now() + interval '1 month', 'trial'
from public.healthcare_facilities f
join public.profiles p on p.user_id = f.owner_id and p.status = 'ready' and p.category::text = 'clinic'
join public.subscription_plans sp on sp.plan_key = 'clinic-professional-monthly' and sp.enabled
where f.facility_type = 'clinic_private' and f.verification_status = 'APPROVED'
  and not exists (select 1 from public.subscriptions s where s.user_id = f.owner_id)
on conflict (user_id) where source = 'trial' do nothing;
