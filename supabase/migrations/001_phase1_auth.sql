create extension if not exists pgcrypto;

create type public.account_category as enum ('patient', 'doctor', 'lab', 'pharmacy');
create type public.profile_status as enum ('ready', 'pending', 'blocked');

create table public.profiles (
  user_id text primary key,
  email text,
  phone text,
  full_name text not null,
  category public.account_category not null,
  app_role text not null check (app_role in ('patient', 'doctor', 'lab', 'pharmacy')),
  status public.profile_status not null,
  consent_at timestamptz not null,
  consent_version text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "Users can read their own profile"
  on public.profiles for select
  to authenticated
  using (user_id = (auth.jwt() ->> 'sub'));

revoke all on table public.profiles from public, anon, authenticated;
grant select on table public.profiles to authenticated;
grant select, delete on table public.profiles to service_role;
grant usage on schema public to service_role;

create or replace function public.provision_profile(
  p_user_id text,
  p_email text,
  p_phone text,
  p_full_name text,
  p_category public.account_category,
  p_consent_version text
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
    raise exception using
      errcode = '42501',
      message = 'Profile provisioning requires the service role';
  end if;

  if p_user_id is null or length(trim(p_user_id)) = 0 then
    raise exception using errcode = '22023', message = 'Firebase user ID is required';
  end if;

  if p_category not in ('patient', 'doctor', 'lab', 'pharmacy') then
    raise exception using errcode = '22023', message = 'Invalid public account category';
  end if;

  if p_consent_version is null or length(trim(p_consent_version)) = 0 then
    raise exception using errcode = '22023', message = 'Consent version is required';
  end if;

  profile_status := case when p_category = 'patient' then 'ready'::public.profile_status
                         else 'pending'::public.profile_status end;

  insert into public.profiles (
    user_id, email, phone, full_name, category, app_role, status, consent_at, consent_version
  )
  values (
    p_user_id, p_email, p_phone, trim(p_full_name), p_category, p_category::text,
    profile_status, now(), trim(p_consent_version)
  )
  returning * into inserted_profile;

  return inserted_profile;
end;
$$;

revoke all on function public.provision_profile(text, text, text, text, public.account_category, text)
  from public, anon, authenticated;
grant execute on function public.provision_profile(text, text, text, text, public.account_category, text)
  to service_role;
