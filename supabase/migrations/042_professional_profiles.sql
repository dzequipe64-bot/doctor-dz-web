-- Public professional profiles: photo, logo, location, contacts, services and field experience.
-- Patients never get a public profile. Image uploads go through the professional-profile Edge Function.

create table public.professional_profiles (
  user_id text primary key references public.profiles(user_id) on delete cascade,
  headline text not null default '' check (length(headline) <= 160),
  bio text not null default '' check (length(bio) <= 1500),
  phone text not null default '' check (length(phone) <= 32),
  website text not null default '' check (website = '' or (length(website) <= 500 and website ~* '^https://[^[:space:]<>"]+$')),
  address text not null default '' check (length(address) <= 300),
  latitude double precision check (latitude between -90 and 90),
  longitude double precision check (longitude between -180 and 180),
  services text[] not null default '{}' check (cardinality(services) <= 20),
  experiences jsonb not null default '[]'::jsonb check (jsonb_typeof(experiences) = 'array'),
  photo_path text,
  logo_path text,
  updated_at timestamptz not null default now(),
  check ((latitude is null) = (longitude is null))
);

alter table public.professional_profiles enable row level security;
revoke all on table public.professional_profiles from public, anon, authenticated;
grant select, insert, update, delete on table public.professional_profiles to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('professional-media', 'professional-media', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = true,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.get_my_professional_profile()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requester text := auth.jwt() ->> 'sub';
  account public.profiles%rowtype;
  details public.professional_profiles%rowtype;
begin
  if auth.role() is distinct from 'authenticated' or requester is null then
    raise exception using errcode = '42501', message = 'يلزم تسجيل الدخول';
  end if;

  select * into account from public.profiles
  where user_id = requester
    and category in ('doctor', 'lab', 'pharmacy', 'radiology')
    and status = 'ready';
  if not found then
    raise exception using errcode = '42501', message = 'الملف المهني متاح للحسابات المهنية الموثّقة فقط';
  end if;

  select * into details from public.professional_profiles where user_id = requester;

  return jsonb_build_object(
    'category', account.category,
    'full_name', account.full_name,
    'directory_visible', account.directory_visible,
    'headline', coalesce(details.headline, ''),
    'bio', coalesce(details.bio, ''),
    'phone', coalesce(details.phone, ''),
    'website', coalesce(details.website, ''),
    'address', coalesce(details.address, ''),
    'latitude', details.latitude,
    'longitude', details.longitude,
    'services', to_jsonb(coalesce(details.services, '{}'::text[])),
    'experiences', coalesce(details.experiences, '[]'::jsonb),
    'photo_path', details.photo_path,
    'logo_path', details.logo_path
  );
end;
$$;

create or replace function public.save_my_professional_profile(
  p_headline text,
  p_bio text,
  p_phone text,
  p_website text,
  p_address text,
  p_latitude double precision,
  p_longitude double precision,
  p_services text[],
  p_experiences jsonb,
  p_visible boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requester text := auth.jwt() ->> 'sub';
  account public.profiles%rowtype;
  entry jsonb;
  next_services text[];
  next_experiences jsonb := '[]'::jsonb;
  next_website text := coalesce(trim(p_website), '');
begin
  if auth.role() is distinct from 'authenticated' or requester is null then
    raise exception using errcode = '42501', message = 'يلزم تسجيل الدخول';
  end if;

  select * into account from public.profiles
  where user_id = requester
    and category in ('doctor', 'lab', 'pharmacy', 'radiology')
    and status = 'ready'
  for update;
  if not found then
    raise exception using errcode = '42501', message = 'الملف المهني متاح للحسابات المهنية الموثّقة فقط';
  end if;

  if p_visible is null
    or length(coalesce(trim(p_headline), '')) > 160
    or length(coalesce(trim(p_bio), '')) > 1500
    or length(coalesce(trim(p_phone), '')) > 32
    or length(coalesce(trim(p_address), '')) > 300 then
    raise exception using errcode = '22023', message = 'تحقق من طول الحقول';
  end if;
  if next_website <> '' and (length(next_website) > 500 or next_website !~* '^https://[^[:space:]<>"]+$') then
    raise exception using errcode = '22023', message = 'رابط الموقع يجب أن يبدأ بـ https://';
  end if;
  if (p_latitude is null) <> (p_longitude is null)
    or p_latitude not between -90 and 90
    or p_longitude not between -180 and 180 then
    raise exception using errcode = '22023', message = 'إحداثيات الموقع غير صالحة';
  end if;

  select coalesce(array_agg(trim(item)), '{}'::text[]) into next_services
  from unnest(coalesce(p_services, '{}'::text[])) as item
  where trim(item) <> '';
  if cardinality(next_services) > 20
    or exists (select 1 from unnest(next_services) as item where length(item) > 120) then
    raise exception using errcode = '22023', message = 'يسمح بـ 20 خدمة كحد أقصى، وكل خدمة بطول 120 حرفاً';
  end if;

  if jsonb_typeof(coalesce(p_experiences, '[]'::jsonb)) <> 'array'
    or jsonb_array_length(coalesce(p_experiences, '[]'::jsonb)) > 20 then
    raise exception using errcode = '22023', message = 'يسمح بـ 20 تجربة كحد أقصى';
  end if;
  for entry in select value from jsonb_array_elements(coalesce(p_experiences, '[]'::jsonb))
  loop
    if jsonb_typeof(entry) <> 'object'
      or length(trim(coalesce(entry ->> 'title', ''))) not between 2 and 160
      or length(trim(coalesce(entry ->> 'description', ''))) > 600
      or coalesce(entry ->> 'year', '') !~ '^((19|20)[0-9]{2})?$' then
      raise exception using errcode = '22023', message = 'لكل تجربة عنوان من حرفين على الأقل، وسنة من أربعة أرقام أو فارغة';
    end if;
    next_experiences := next_experiences || jsonb_build_array(jsonb_build_object(
      'title', trim(entry ->> 'title'),
      'year', coalesce(entry ->> 'year', ''),
      'description', trim(coalesce(entry ->> 'description', ''))
    ));
  end loop;

  insert into public.professional_profiles (
    user_id, headline, bio, phone, website, address, latitude, longitude, services, experiences, updated_at
  ) values (
    requester, coalesce(trim(p_headline), ''), coalesce(trim(p_bio), ''), coalesce(trim(p_phone), ''),
    next_website, coalesce(trim(p_address), ''), p_latitude, p_longitude, next_services, next_experiences, now()
  )
  on conflict (user_id) do update set
    headline = excluded.headline,
    bio = excluded.bio,
    phone = excluded.phone,
    website = excluded.website,
    address = excluded.address,
    latitude = excluded.latitude,
    longitude = excluded.longitude,
    services = excluded.services,
    experiences = excluded.experiences,
    updated_at = now();

  if account.directory_visible is distinct from p_visible then
    update public.profiles set directory_visible = p_visible, updated_at = now() where user_id = requester;
    insert into public.admin_audit_log (actor_id, action, target_id, metadata)
    values (requester, 'directory.updated', requester, jsonb_build_object(
      'changed_fields', jsonb_build_array('visibility'),
      'visibility_before', account.directory_visible,
      'visibility_after', p_visible
    ));
  end if;

  return public.get_my_professional_profile();
end;
$$;

revoke all on function public.get_my_professional_profile() from public, anon, authenticated;
grant execute on function public.get_my_professional_profile() to authenticated;
revoke all on function public.save_my_professional_profile(
  text, text, text, text, text, double precision, double precision, text[], jsonb, boolean
) from public, anon, authenticated;
grant execute on function public.save_my_professional_profile(
  text, text, text, text, text, double precision, double precision, text[], jsonb, boolean
) to authenticated;

-- Existing columns keep their names and order; the new ones are appended.
create or replace view public.public_professional_directory
with (security_barrier = true)
as
  select profile.full_name as display_name, profile.category, profile.wilaya, profile.specialty,
         coalesce(nullif(details.address, ''), profile.pharmacy_address) as address,
         coalesce(details.latitude, profile.latitude) as latitude,
         coalesce(details.longitude, profile.longitude) as longitude,
         profile.municipality,
         profile.pharmacy_responsible_name as responsible_name,
         profile.pharmacy_working_hours as working_hours,
         profile.pharmacy_on_call_hours as on_call_hours,
         coalesce(details.logo_path, profile.pharmacy_logo_path) as logo_path,
         details.photo_path,
         details.headline,
         coalesce(nullif(details.bio, ''), profile.center_public_description) as bio,
         coalesce(nullif(details.phone, ''), profile.center_phone) as phone,
         coalesce(nullif(details.website, ''), profile.center_website) as website,
         details.services,
         details.experiences
  from public.profiles profile
  left join public.professional_profiles details on details.user_id = profile.user_id
  where profile.category in ('doctor', 'lab', 'pharmacy', 'radiology')
    and profile.status = 'ready'
    and profile.directory_visible
    and exists (
      select 1 from public.subscriptions subscription
      where subscription.user_id = profile.user_id
        and subscription.status = 'active'
        and subscription.starts_at <= now()
        and subscription.ends_at > now()
    );
