alter table public.profiles
  add column if not exists pharmacy_address text,
  add column if not exists latitude double precision,
  add column if not exists longitude double precision,
  add column if not exists location_updated_at timestamptz;

alter table public.profiles
  add constraint profiles_pharmacy_coordinates
  check (
    category <> 'pharmacy'
    or (
      (latitude is null and longitude is null)
      or (
        latitude between -90 and 90
        and longitude between -180 and 180
      )
    )
  );

create or replace view public.public_professional_directory
with (security_barrier = true)
as
  select full_name as display_name, category, wilaya, specialty,
         pharmacy_address as address, latitude, longitude
  from public.profiles
  where category in ('doctor', 'lab', 'pharmacy', 'radiology')
    and status = 'ready'
    and directory_visible;

create or replace function public.update_pharmacy_location(
  p_address text,
  p_latitude double precision,
  p_longitude double precision
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_pharmacy text := auth.jwt() ->> 'sub';
  next_address text := nullif(trim(p_address), '');
begin
  if auth.jwt() ->> 'app_role' is distinct from 'pharmacy'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_pharmacy
        and p.category = 'pharmacy'
        and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'تحديث موقع الصيدلية يتطلب حساب صيدلية موثّق';
  end if;
  if next_address is null or length(next_address) > 500 then
    raise exception using errcode = '22023', message = 'عنوان الصيدلية غير صالح';
  end if;
  if p_latitude is null or p_longitude is null
    or p_latitude not between -90 and 90
    or p_longitude not between -180 and 180 then
    raise exception using errcode = '22023', message = 'إحداثيات الصيدلية غير صالحة';
  end if;
  update public.profiles
  set pharmacy_address = next_address,
      latitude = p_latitude,
      longitude = p_longitude,
      location_updated_at = now(),
      updated_at = now()
  where user_id = requesting_pharmacy;
  return jsonb_build_object(
    'address', next_address,
    'latitude', p_latitude,
    'longitude', p_longitude
  );
end;
$$;

revoke all on function public.update_pharmacy_location(text, double precision, double precision)
  from public, anon, authenticated;
grant execute on function public.update_pharmacy_location(text, double precision, double precision)
  to authenticated;

create or replace function public.get_doctor_workspace_pharmacies()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
begin
  if auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'اختيار الصيدليات يتطلب حساب طبيب موثّق';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.user_id,
      'name', p.full_name,
      'wilaya', p.wilaya,
      'specialty', p.specialty,
      'address', p.pharmacy_address,
      'latitude', p.latitude,
      'longitude', p.longitude
    ) order by p.full_name)
    from public.profiles p
    where p.category = 'pharmacy'
      and p.status = 'ready'
      and p.directory_visible
  ), '[]'::jsonb);
end;
$$;
