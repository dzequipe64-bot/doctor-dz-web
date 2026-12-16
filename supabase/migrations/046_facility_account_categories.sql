-- Phase 2: facility account categories (private clinic / hospital).
-- This migration only adds the two new account categories. Facility records,
-- documents, verification and subscriptions are created by later migrations.
-- Hospitals never receive trials, subscriptions or payments (enforced later).

alter type public.account_category add value if not exists 'clinic';
alter type public.account_category add value if not exists 'hospital';

alter table public.profiles
  drop constraint if exists profiles_app_role_check;

alter table public.profiles
  add constraint profiles_app_role_check
  check (app_role in (
    'patient', 'doctor', 'lab', 'pharmacy', 'doctor_staff', 'radiology',
    'radiology_staff', 'clinic', 'hospital'
  ));

create or replace function public.provision_profile(
  p_user_id text,
  p_email text,
  p_phone text,
  p_full_name text,
  p_category public.account_category,
  p_consent_version text,
  p_wilaya text
)
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  inserted_profile public.profiles;
  profile_status public.profile_status;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Profile provisioning requires the service role';
  end if;
  if p_user_id is null or length(trim(p_user_id)) = 0
     or p_category::text not in ('patient', 'doctor', 'lab', 'pharmacy', 'radiology', 'clinic', 'hospital')
     or p_consent_version is null or length(trim(p_consent_version)) = 0
     or length(trim(p_full_name)) not between 1 and 160
     or (p_category::text in ('radiology', 'clinic', 'hospital')
         and (p_wilaya is null or length(trim(p_wilaya)) not between 2 and 80))
     or (p_wilaya is not null and length(trim(p_wilaya)) not between 2 and 80)
     or (p_wilaya is not null and not exists (
       select 1 from public.algerian_wilayas where name = trim(p_wilaya)
     )) then
    raise exception using errcode = '22023', message = 'Invalid profile details';
  end if;
  profile_status := case when p_category = 'patient' then 'ready'::public.profile_status
                         else 'pending'::public.profile_status end;
  insert into public.profiles (
    user_id, email, phone, full_name, category, app_role, status, consent_at, consent_version, wilaya
  ) values (
    p_user_id, p_email, p_phone, trim(p_full_name), p_category, p_category::text,
    profile_status, now(), trim(p_consent_version), nullif(trim(p_wilaya), '')
  ) returning * into inserted_profile;
  return inserted_profile;
end;
$$;

revoke all on function public.provision_profile(text, text, text, text, public.account_category, text, text)
  from public, anon, authenticated;
grant execute on function public.provision_profile(text, text, text, text, public.account_category, text, text)
  to service_role;
