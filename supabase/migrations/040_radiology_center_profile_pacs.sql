alter table public.profiles
  add column if not exists center_phone text,
  add column if not exists center_public_description text,
  add column if not exists center_website text;

alter table public.profiles
  drop constraint if exists profiles_center_phone_length,
  drop constraint if exists profiles_center_public_description_length,
  drop constraint if exists profiles_center_website_https;

alter table public.profiles
  add constraint profiles_center_phone_length
    check (center_phone is null or length(trim(center_phone)) between 6 and 32),
  add constraint profiles_center_public_description_length
    check (center_public_description is null or length(trim(center_public_description)) <= 500),
  add constraint profiles_center_website_https
    check (
      center_website is null
      or (
        length(trim(center_website)) <= 500
        and center_website ~* '^https://[^[:space:]<>]+$'
      )
    );

create or replace function public.get_radiology_center_profile()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
  center_profile public.profiles%rowtype;
  verification_details record;
begin
  if auth.role() is distinct from 'authenticated'
    or requesting_center is null
    or length(trim(requesting_center)) = 0
    or auth.jwt() ->> 'app_role' is distinct from 'radiology' then
    raise exception using errcode = '42501',
      message = 'Radiology center profile access requires an authenticated center';
  end if;

  select * into center_profile
  from public.profiles
  where user_id = requesting_center
    and category = 'radiology'
    and app_role = 'radiology'
    and status = 'ready';

  if not found then
    raise exception using errcode = 'P0001',
      message = 'Ready radiology center profile not found';
  end if;

  select vs.center_wilaya, vs.commune, vs.street_address
  into verification_details
  from public.verification_submissions vs
  where vs.user_id = requesting_center
    and vs.category = 'radiology'
    and vs.status = 'approved'
  order by vs.submitted_at desc
  limit 1;

  return jsonb_build_object(
    'full_name', center_profile.full_name,
    'status', center_profile.status,
    'category', center_profile.category,
    'professional_code', center_profile.professional_code,
    'wilaya', coalesce(verification_details.center_wilaya, center_profile.wilaya),
    'commune', verification_details.commune,
    'street_address', verification_details.street_address,
    'center_phone', center_profile.center_phone,
    'center_public_description', center_profile.center_public_description,
    'center_website', center_profile.center_website
  );
end;
$$;

create or replace function public.update_radiology_center_profile(
  p_center_phone text,
  p_center_public_description text,
  p_center_website text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
  center_profile public.profiles%rowtype;
  next_phone text := nullif(trim(coalesce(p_center_phone, '')), '');
  next_description text := nullif(trim(coalesce(p_center_public_description, '')), '');
  next_website text := nullif(trim(coalesce(p_center_website, '')), '');
begin
  if auth.role() is distinct from 'authenticated'
    or requesting_center is null
    or length(trim(requesting_center)) = 0
    or auth.jwt() ->> 'app_role' is distinct from 'radiology' then
    raise exception using errcode = '42501',
      message = 'Radiology center profile changes require an authenticated center';
  end if;

  if next_phone is not null and length(next_phone) not between 6 and 32 then
    raise exception using errcode = '22023',
      message = 'Invalid center phone';
  end if;
  if next_description is not null and length(next_description) > 500 then
    raise exception using errcode = '22023',
      message = 'Center description is too long';
  end if;
  if next_website is not null
    and (length(next_website) > 500 or next_website !~* '^https://[^[:space:]<>]+$') then
    raise exception using errcode = '22023',
      message = 'Center website must use HTTPS';
  end if;

  select * into center_profile
  from public.profiles
  where user_id = requesting_center
    and category = 'radiology'
    and app_role = 'radiology'
    and status = 'ready'
  for update;

  if not found then
    raise exception using errcode = 'P0001',
      message = 'Ready radiology center profile not found';
  end if;

  update public.profiles
  set center_phone = next_phone,
      center_public_description = next_description,
      center_website = next_website,
      updated_at = now()
  where user_id = requesting_center;

  return jsonb_build_object(
    'full_name', center_profile.full_name,
    'status', center_profile.status,
    'category', center_profile.category,
    'professional_code', center_profile.professional_code,
    'wilaya', center_profile.wilaya,
    'center_phone', next_phone,
    'center_public_description', next_description,
    'center_website', next_website
  );
end;
$$;

revoke all on function public.get_radiology_center_profile()
  from public, anon, authenticated;
grant execute on function public.get_radiology_center_profile()
  to authenticated;

revoke all on function public.update_radiology_center_profile(text, text, text)
  from public, anon, authenticated;
grant execute on function public.update_radiology_center_profile(text, text, text)
  to authenticated;

revoke insert, update, delete on table public.profiles
  from public, anon, authenticated;
