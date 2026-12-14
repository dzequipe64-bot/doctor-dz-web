create or replace function public.get_doctor_prescription_activity()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  today_count bigint;
  active_authorizations_count bigint;
  recent_prescriptions jsonb;
begin
  if auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or requesting_doctor is null
    or not exists (
      select 1
      from public.profiles p
      where p.user_id = requesting_doctor
        and p.category = 'doctor'
        and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'نشاط الوصفات متاح للطبيب الموثّق فقط';
  end if;

  select count(*)
  into today_count
  from public.patient_medications m
  where m.source = 'doctor'
    and m.prescribed_by = requesting_doctor
    and m.created_at >= date_trunc('day', now(), 'Africa/Algiers');

  select count(*)
  into active_authorizations_count
  from public.prescription_authorizations a
  where a.doctor_id = requesting_doctor
    and a.used_at is null
    and a.revoked_at is null
    and a.expires_at > now();

  select coalesce(
    jsonb_agg(row_to_json(recent_row) order by recent_row.created_at desc),
    '[]'::jsonb
  )
  into recent_prescriptions
  from (
    select
      m.id,
      m.name,
      m.dosage,
      m.instructions,
      m.frequency_per_day,
      m.start_date,
      m.end_date,
      m.created_at
    from public.patient_medications m
    where m.source = 'doctor'
      and m.prescribed_by = requesting_doctor
    order by m.created_at desc
    limit 8
  ) recent_row;

  return jsonb_build_object(
    'today_count', today_count,
    'active_authorizations_count', active_authorizations_count,
    'recent_prescriptions', recent_prescriptions
  );
end;
$$;

revoke all on function public.get_doctor_prescription_activity()
  from public, anon, authenticated;
grant execute on function public.get_doctor_prescription_activity()
  to authenticated;
