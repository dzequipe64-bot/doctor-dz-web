alter table public.verification_submissions
  add column if not exists responsible_person_name text,
  add column if not exists contact_phone text,
  add column if not exists center_wilaya text,
  add column if not exists commune text,
  add column if not exists street_address text,
  add column if not exists equipment_summary text;

alter table public.verification_submissions
  add constraint verification_submissions_responsible_person_name_length
  check (responsible_person_name is null or length(trim(responsible_person_name)) between 2 and 160),
  add constraint verification_submissions_contact_phone_length
  check (contact_phone is null or length(trim(contact_phone)) between 6 and 32),
  add constraint verification_submissions_center_wilaya_length
  check (center_wilaya is null or length(trim(center_wilaya)) between 2 and 80),
  add constraint verification_submissions_commune_length
  check (commune is null or length(trim(commune)) between 2 and 120),
  add constraint verification_submissions_street_address_length
  check (street_address is null or length(trim(street_address)) between 5 and 300),
  add constraint verification_submissions_equipment_summary_length
  check (equipment_summary is null or length(trim(equipment_summary)) <= 500);

alter table public.verification_submissions
  add constraint verification_submissions_radiology_center_wilaya_fk
  foreign key (center_wilaya) references public.algerian_wilayas(name);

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
     or p_category not in ('patient', 'doctor', 'lab', 'pharmacy', 'radiology')
     or p_consent_version is null or length(trim(p_consent_version)) = 0
     or length(trim(p_full_name)) not between 1 and 160
     or (p_category = 'radiology' and (p_wilaya is null or length(trim(p_wilaya)) not between 2 and 80))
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
