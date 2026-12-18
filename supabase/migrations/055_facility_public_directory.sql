-- Phase 11: public directory for clinics and hospitals, with owner-controlled visibility and GPS.
-- Nothing is public until the facility is approved AND its owner switches publication on.
-- Clinics additionally need a running trial or subscription; hospitals never do.

alter table public.healthcare_facilities
  add column if not exists directory_visible boolean not null default false,
  add column if not exists public_logo_path text
    check (public_logo_path is null or public_logo_path ~ '^[0-9a-f-]{36}/logo\.(png|jpg)$');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('facility-media', 'facility-media', true, 2097152, array['image/jpeg', 'image/png'])
on conflict (id) do update
  set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace view public.public_facility_directory
with (security_barrier = true)
as
  select f.id,
         case when f.facility_type = 'clinic_private' then 'clinic' else 'hospital' end as category,
         f.facility_type,
         coalesce(nullif(f.commercial_name, ''), f.official_name) as display_name,
         f.facility_kind, f.description, f.wilaya, f.commune, f.address,
         f.latitude, f.longitude, f.phone, f.website, f.working_hours,
         f.has_emergency, f.has_operating_theatre, f.bed_capacity,
         f.public_logo_path as logo_path,
         coalesce((
           select array_agg(c.label order by c.sort_order)
           from public.facility_services s
           join public.facility_service_catalog c on c.code = s.service_code
           where s.facility_id = f.id and s.status in ('declared', 'approved')
         ), '{}'::text[]) as services
  from public.healthcare_facilities f
  join public.profiles p on p.user_id = f.owner_id
  where f.verification_status = 'APPROVED' and f.access_status = 'ACTIVE'
    and f.directory_visible and p.status = 'ready'
    and f.official_name <> ''
    and (
      f.facility_type <> 'clinic_private'
      or exists (
        select 1 from public.subscriptions s
        where s.user_id = f.owner_id and s.status = 'active'
          and s.starts_at <= now() and s.ends_at > now()
      )
    );
revoke all on public.public_facility_directory from public;
grant select on public.public_facility_directory to anon, authenticated;

create or replace function public.facility_set_directory_visibility(p_owner_id text, p_visible boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target public.healthcare_facilities%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Facility portal requires the service role';
  end if;
  select * into target from public.healthcare_facilities where owner_id = p_owner_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'Facility not found'; end if;
  if target.verification_status <> 'APPROVED' or target.access_status <> 'ACTIVE' then
    raise exception using errcode = 'P0001', message = 'Facility is not approved';
  end if;
  update public.healthcare_facilities set directory_visible = coalesce(p_visible, false), updated_at = now()
  where id = target.id;
  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values (target.id, p_owner_id, case when p_visible then 'directory.published' else 'directory.hidden' end, null);
end;
$$;

create or replace function public.facility_set_location(p_owner_id text, p_latitude numeric, p_longitude numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target public.healthcare_facilities%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Facility portal requires the service role';
  end if;
  -- Algeria sits roughly between 18-38 N and -9 to 12 E; reject anything outside.
  if p_latitude is null or p_longitude is null
     or p_latitude not between 18 and 38 or p_longitude not between -9 and 12 then
    raise exception using errcode = '22023', message = 'Coordinates are outside Algeria';
  end if;
  select * into target from public.healthcare_facilities where owner_id = p_owner_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'Facility not found'; end if;
  if target.verification_status <> 'APPROVED' or target.access_status <> 'ACTIVE' then
    raise exception using errcode = 'P0001', message = 'Facility is not approved';
  end if;
  update public.healthcare_facilities
  set latitude = round(p_latitude, 6), longitude = round(p_longitude, 6), updated_at = now()
  where id = target.id;
  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values (target.id, p_owner_id, 'portal.location_updated', null);
end;
$$;

create or replace function public.facility_prepare_public_logo(p_owner_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  target public.healthcare_facilities%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Facility portal requires the service role';
  end if;
  select * into target from public.healthcare_facilities where owner_id = p_owner_id;
  if not found then raise exception using errcode = 'P0002', message = 'Facility not found'; end if;
  if target.verification_status <> 'APPROVED' or target.access_status <> 'ACTIVE' then
    raise exception using errcode = 'P0001', message = 'Facility is not approved';
  end if;
  if target.logo_path is null then raise exception using errcode = 'P0002', message = 'No logo uploaded'; end if;
  return jsonb_build_object('facility_id', target.id, 'logo_path', target.logo_path);
end;
$$;

create or replace function public.facility_set_public_logo(p_owner_id text, p_path text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Facility portal requires the service role';
  end if;
  update public.healthcare_facilities set public_logo_path = p_path, updated_at = now()
  where owner_id = p_owner_id and id::text = split_part(p_path, '/', 1);
  if not found then raise exception using errcode = 'P0002', message = 'Facility not found'; end if;
end;
$$;

revoke all on function public.facility_set_directory_visibility(text, boolean) from public, anon, authenticated;
revoke all on function public.facility_set_location(text, numeric, numeric) from public, anon, authenticated;
revoke all on function public.facility_prepare_public_logo(text) from public, anon, authenticated;
revoke all on function public.facility_set_public_logo(text, text) from public, anon, authenticated;
grant execute on function public.facility_set_directory_visibility(text, boolean) to service_role;
grant execute on function public.facility_set_location(text, numeric, numeric) to service_role;
grant execute on function public.facility_prepare_public_logo(text) to service_role;
grant execute on function public.facility_set_public_logo(text, text) to service_role;
