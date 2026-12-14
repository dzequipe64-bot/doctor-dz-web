create or replace function public.get_doctor_professional_profile()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  doctor public.profiles%rowtype;
begin
  if auth.role() is distinct from 'authenticated'
     or requesting_doctor is null
     or length(trim(requesting_doctor)) = 0
     or auth.jwt() ->> 'app_role' is distinct from 'doctor' then
    raise exception using errcode = '42501', message = 'Doctor profile access requires an authenticated doctor';
  end if;

  select * into doctor
  from public.profiles
  where user_id = requesting_doctor
    and category = 'doctor'
    and app_role = 'doctor'
    and status = 'ready';

  if not found then
    raise exception using errcode = 'P0001', message = 'Ready doctor profile not found';
  end if;

  return jsonb_build_object(
    'full_name', doctor.full_name,
    'status', doctor.status,
    'category', doctor.category,
    'wilaya', doctor.wilaya,
    'specialty', doctor.specialty,
    'directory_visible', doctor.directory_visible
  );
end;
$$;

create or replace function public.update_doctor_professional_profile(
  p_wilaya text,
  p_specialty text,
  p_visible boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  doctor public.profiles%rowtype;
  next_wilaya text := nullif(trim(p_wilaya), '');
  next_specialty text := nullif(trim(p_specialty), '');
  changed_fields text[] := '{}';
begin
  if auth.role() is distinct from 'authenticated'
     or requesting_doctor is null
     or length(trim(requesting_doctor)) = 0
     or auth.jwt() ->> 'app_role' is distinct from 'doctor' then
    raise exception using errcode = '42501', message = 'Doctor profile changes require an authenticated doctor';
  end if;

  if p_visible is null then
    raise exception using errcode = '22023', message = 'Directory visibility is required';
  end if;

  if next_wilaya is not null
     and (length(next_wilaya) not between 2 and 80
          or not exists (select 1 from public.algerian_wilayas where name = next_wilaya)) then
    raise exception using errcode = '22023', message = 'Invalid Wilaya';
  end if;

  if next_specialty is not null
     and length(next_specialty) not between 2 and 120 then
    raise exception using errcode = '22023', message = 'Invalid specialty';
  end if;

  select * into doctor
  from public.profiles
  where user_id = requesting_doctor
    and category = 'doctor'
    and app_role = 'doctor'
    and status = 'ready'
  for update;

  if not found then
    raise exception using errcode = 'P0001', message = 'Ready doctor profile not found';
  end if;

  if p_visible and doctor.status is distinct from 'ready'::public.profile_status then
    raise exception using errcode = '42501', message = 'Only ready doctors may publish a directory profile';
  end if;

  if doctor.wilaya is distinct from next_wilaya then
    changed_fields := array_append(changed_fields, 'wilaya');
  end if;
  if doctor.specialty is distinct from next_specialty then
    changed_fields := array_append(changed_fields, 'specialty');
  end if;
  if doctor.directory_visible is distinct from p_visible then
    changed_fields := array_append(changed_fields, 'visibility');
  end if;

  update public.profiles
  set wilaya = next_wilaya,
      specialty = next_specialty,
      directory_visible = p_visible,
      updated_at = now()
  where user_id = requesting_doctor;

  if coalesce(array_length(changed_fields, 1), 0) > 0 then
    insert into public.admin_audit_log (
      actor_id, action, target_id, metadata
    ) values (
      requesting_doctor,
      'directory.updated',
      requesting_doctor,
      jsonb_build_object(
        'changed_fields', to_jsonb(changed_fields),
        'visibility_before', doctor.directory_visible,
        'visibility_after', p_visible
      )
    );
  end if;

  return jsonb_build_object(
    'full_name', doctor.full_name,
    'status', doctor.status,
    'category', doctor.category,
    'wilaya', next_wilaya,
    'specialty', next_specialty,
    'directory_visible', p_visible
  );
end;
$$;

revoke all on function public.get_doctor_professional_profile()
  from public, anon, authenticated;
grant execute on function public.get_doctor_professional_profile()
  to authenticated;

revoke all on function public.update_doctor_professional_profile(text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.update_doctor_professional_profile(text, text, boolean)
  to authenticated;

revoke insert, update, delete on table public.profiles
  from public, anon, authenticated;
