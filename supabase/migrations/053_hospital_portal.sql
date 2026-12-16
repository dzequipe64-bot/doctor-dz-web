-- Phase 9: hospital portal. Hospitals have no trial, subscription or payment: access depends
-- only on the administrative decision (verification and access status).

create or replace function public.hospital_update_operational_profile(p_owner_id text, p_data jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  hospital public.healthcare_facilities%rowtype;
  beds integer;
  rooms integer;
  buildings integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Hospital portal requires the service role';
  end if;
  select * into hospital from public.healthcare_facilities
  where owner_id = p_owner_id and facility_type in ('hospital_private', 'hospital_public') for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Hospital not found';
  end if;
  if hospital.verification_status <> 'APPROVED' or hospital.access_status <> 'ACTIVE' then
    raise exception using errcode = 'P0001', message = 'Hospital is not approved';
  end if;
  beds := nullif(p_data->>'bed_capacity', '')::integer;
  rooms := nullif(p_data->>'room_count', '')::integer;
  buildings := nullif(p_data->>'building_count', '')::integer;
  if coalesce(beds, 0) < 0 or coalesce(rooms, 0) < 0 or coalesce(buildings, 0) < 0
     or coalesce(beds, 0) > 100000 or coalesce(rooms, 0) > 100000 or coalesce(buildings, 0) > 10000 then
    raise exception using errcode = '22023', message = 'Invalid capacity values';
  end if;
  update public.healthcare_facilities set
    description = left(coalesce(p_data->>'description', description), 1500),
    phone = left(coalesce(p_data->>'phone', phone), 32),
    phone_secondary = left(coalesce(p_data->>'phone_secondary', phone_secondary), 32),
    contact_email = left(coalesce(p_data->>'contact_email', contact_email), 160),
    website = left(coalesce(p_data->>'website', website), 200),
    working_hours = left(coalesce(p_data->>'working_hours', working_hours), 500),
    other_services = left(coalesce(p_data->>'other_services', other_services), 500),
    bed_capacity = case when p_data ? 'bed_capacity' then beds else bed_capacity end,
    room_count = case when p_data ? 'room_count' then rooms else room_count end,
    building_count = case when p_data ? 'building_count' then buildings else building_count end,
    has_emergency = case when p_data ? 'has_emergency' then (p_data->>'has_emergency')::boolean else has_emergency end,
    has_operating_theatre = case when p_data ? 'has_operating_theatre' then (p_data->>'has_operating_theatre')::boolean else has_operating_theatre end,
    technical_platform = left(coalesce(p_data->>'technical_platform', technical_platform), 500),
    updated_at = now()
  where id = hospital.id;
  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values (hospital.id, p_owner_id, 'portal.profile_updated', null);
end;
$$;

create or replace function public.hospital_set_services(p_owner_id text, p_codes text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  hospital public.healthcare_facilities%rowtype;
  wanted text[] := coalesce(p_codes, '{}');
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Hospital portal requires the service role';
  end if;
  select * into hospital from public.healthcare_facilities
  where owner_id = p_owner_id and facility_type in ('hospital_private', 'hospital_public') for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Hospital not found';
  end if;
  if hospital.verification_status <> 'APPROVED' or hospital.access_status <> 'ACTIVE' then
    raise exception using errcode = 'P0001', message = 'Hospital is not approved';
  end if;
  if exists (
    select 1 from unnest(wanted) as requested(service_code)
    where not exists (
      select 1 from public.facility_service_catalog c
      where c.code = requested.service_code and c.enabled and hospital.facility_type = any (c.applies_to)
    )
  ) then
    raise exception using errcode = '22023', message = 'Unknown service';
  end if;
  delete from public.facility_services
  where facility_id = hospital.id and not (service_code = any (wanted));
  insert into public.facility_services (facility_id, service_code, status)
  select hospital.id, c.code, case when c.requires_authorization then 'pending_authorization' else 'declared' end
  from public.facility_service_catalog c
  where c.code = any (wanted) and c.enabled and hospital.facility_type = any (c.applies_to)
  on conflict (facility_id, service_code) do nothing;
  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values (hospital.id, p_owner_id, 'portal.services_updated', null);
end;
$$;
revoke all on function public.hospital_update_operational_profile(text, jsonb) from public, anon, authenticated;
revoke all on function public.hospital_set_services(text, text[]) from public, anon, authenticated;
grant execute on function public.hospital_update_operational_profile(text, jsonb) to service_role;
grant execute on function public.hospital_set_services(text, text[]) to service_role;
