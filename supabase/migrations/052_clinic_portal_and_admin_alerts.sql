-- Phase 8: clinic portal (post-approval self-service) and in-site alerts for administrators.

-- 1. Admin alerts: a row is created when a facility file is submitted for review.
create table public.facility_admin_alerts (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  event_key text not null unique,
  title text not null check (length(title) between 1 and 120),
  created_at timestamptz not null default now(),
  seen_at timestamptz,
  seen_by text
);
create index facility_admin_alerts_unseen_idx on public.facility_admin_alerts (created_at desc) where seen_at is null;
alter table public.facility_admin_alerts enable row level security;
revoke all on public.facility_admin_alerts from public, anon, authenticated;
grant all on public.facility_admin_alerts to service_role;

create or replace function public.alert_admin_on_facility_submission()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.facility_admin_alerts (facility_id, event_key, title)
  values (
    new.id,
    'submitted:' || new.id || ':' || extract(epoch from coalesce(new.submitted_at, now()))::bigint,
    case when new.facility_type = 'clinic_private' then 'ملف عيادة جديد بانتظار المراجعة'
         else 'ملف مستشفى جديد بانتظار المراجعة' end
  )
  on conflict (event_key) do nothing;
  return new;
end;
$$;
revoke all on function public.alert_admin_on_facility_submission() from public, anon, authenticated;
drop trigger if exists facilities_alert_admin on public.healthcare_facilities;
create trigger facilities_alert_admin
  after update of verification_status on public.healthcare_facilities
  for each row
  when (new.verification_status = 'PENDING_REVIEW' and old.verification_status is distinct from 'PENDING_REVIEW')
  execute function public.alert_admin_on_facility_submission();

create or replace function public.admin_facility_alerts()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Admin facility access requires the service role';
  end if;
  return jsonb_build_object(
    'unseen', (select count(*) from public.facility_admin_alerts where seen_at is null),
    'latest', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'facility_id', a.facility_id, 'title', a.title, 'created_at', a.created_at,
        'name', f.official_name, 'seen', a.seen_at is not null
      ) order by a.created_at desc)
      from (select * from public.facility_admin_alerts order by created_at desc limit 10) a
      join public.healthcare_facilities f on f.id = a.facility_id
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.admin_mark_facility_alerts_seen(p_actor_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Admin facility access requires the service role';
  end if;
  update public.facility_admin_alerts set seen_at = now(), seen_by = p_actor_id where seen_at is null;
end;
$$;
revoke all on function public.admin_facility_alerts() from public, anon, authenticated;
revoke all on function public.admin_mark_facility_alerts_seen(text) from public, anon, authenticated;
grant execute on function public.admin_facility_alerts() to service_role;
grant execute on function public.admin_mark_facility_alerts_seen(text) to service_role;

-- 2. Clinic self-service after approval. Paid feature: needs a running trial or subscription.
create or replace function public.clinic_has_active_access(p_owner_id text)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.subscriptions s
    where s.user_id = p_owner_id and s.status = 'active' and s.starts_at <= now() and s.ends_at > now()
  );
$$;
revoke all on function public.clinic_has_active_access(text) from public, anon, authenticated;
grant execute on function public.clinic_has_active_access(text) to service_role;

create or replace function public.clinic_update_operational_profile(p_owner_id text, p_data jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  clinic public.healthcare_facilities%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Clinic portal requires the service role';
  end if;
  select * into clinic from public.healthcare_facilities
  where owner_id = p_owner_id and facility_type = 'clinic_private' for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Clinic not found';
  end if;
  if clinic.verification_status <> 'APPROVED' then
    raise exception using errcode = 'P0001', message = 'Clinic is not approved';
  end if;
  if not public.clinic_has_active_access(p_owner_id) then
    raise exception using errcode = '42501', message = 'SUBSCRIPTION_REQUIRED';
  end if;
  update public.healthcare_facilities set
    description = left(coalesce(p_data->>'description', description), 1500),
    phone = left(coalesce(p_data->>'phone', phone), 32),
    phone_secondary = left(coalesce(p_data->>'phone_secondary', phone_secondary), 32),
    contact_email = left(coalesce(p_data->>'contact_email', contact_email), 160),
    website = left(coalesce(p_data->>'website', website), 200),
    working_hours = left(coalesce(p_data->>'working_hours', working_hours), 500),
    other_services = left(coalesce(p_data->>'other_services', other_services), 500),
    updated_at = now()
  where id = clinic.id;
  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values (clinic.id, p_owner_id, 'portal.profile_updated', null);
end;
$$;

create or replace function public.clinic_set_services(p_owner_id text, p_codes text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  clinic public.healthcare_facilities%rowtype;
  wanted text[] := coalesce(p_codes, '{}');
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Clinic portal requires the service role';
  end if;
  select * into clinic from public.healthcare_facilities
  where owner_id = p_owner_id and facility_type = 'clinic_private' for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Clinic not found';
  end if;
  if clinic.verification_status <> 'APPROVED' then
    raise exception using errcode = 'P0001', message = 'Clinic is not approved';
  end if;
  if not public.clinic_has_active_access(p_owner_id) then
    raise exception using errcode = '42501', message = 'SUBSCRIPTION_REQUIRED';
  end if;
  if exists (
    select 1 from unnest(wanted) as requested(service_code)
    where not exists (
      select 1 from public.facility_service_catalog c
      where c.code = requested.service_code and c.enabled and 'clinic_private' = any (c.applies_to)
    )
  ) then
    raise exception using errcode = '22023', message = 'Unknown service';
  end if;
  delete from public.facility_services
  where facility_id = clinic.id and not (service_code = any (wanted));
  -- A service that needs an authorization never becomes approved without an administrator.
  insert into public.facility_services (facility_id, service_code, status)
  select clinic.id, c.code, case when c.requires_authorization then 'pending_authorization' else 'declared' end
  from public.facility_service_catalog c
  where c.code = any (wanted) and c.enabled and 'clinic_private' = any (c.applies_to)
  on conflict (facility_id, service_code) do nothing;
  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values (clinic.id, p_owner_id, 'portal.services_updated', null);
end;
$$;
revoke all on function public.clinic_update_operational_profile(text, jsonb) from public, anon, authenticated;
revoke all on function public.clinic_set_services(text, text[]) from public, anon, authenticated;
grant execute on function public.clinic_update_operational_profile(text, jsonb) to service_role;
grant execute on function public.clinic_set_services(text, text[]) to service_role;
