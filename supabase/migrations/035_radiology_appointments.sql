alter table public.doctor_radiology_orders
  add column if not exists scheduled_duration_minutes integer;

alter table public.doctor_radiology_orders
  drop constraint if exists doctor_radiology_orders_scheduled_duration_check;
alter table public.doctor_radiology_orders
  add constraint doctor_radiology_orders_scheduled_duration_check
  check (
    scheduled_duration_minutes is null
    or scheduled_duration_minutes in (15, 30, 45, 60, 90)
  );

alter table public.doctor_radiology_order_events
  drop constraint if exists doctor_radiology_order_events_action_check;
alter table public.doctor_radiology_order_events
  add constraint doctor_radiology_order_events_action_check
  check (
    action in (
      'requested', 'accepted', 'scheduled', 'rescheduled', 'in_progress',
      'completed', 'rejected', 'canceled', 'reviewed'
    )
  );

create index if not exists doctor_radiology_orders_center_scheduled_idx
  on public.doctor_radiology_orders (center_id, scheduled_at)
  where status = 'scheduled';

create or replace function public.get_radiology_center_orders()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'radiology'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_center and p.category = 'radiology' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'طلبات الأشعة متاحة للمركز الموثّق فقط';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', o.id, 'patient_name', patient.full_name, 'patient_code', patient.patient_code,
      'doctor_name', doctor.full_name, 'modality', o.modality, 'body_region', o.body_region,
      'indication', o.indication, 'priority', o.priority, 'status', o.status,
      'scheduled_at', o.scheduled_at,
      'scheduled_duration_minutes', o.scheduled_duration_minutes,
      'report', o.report, 'created_at', o.created_at
    ) order by o.created_at desc)
    from public.doctor_radiology_orders o
    join public.profiles patient on patient.user_id = o.patient_id
    join public.profiles doctor on doctor.user_id = o.doctor_id
    join public.doctor_patient_consents c on c.id = o.consent_id
    where o.center_id = requesting_center
      and c.revoked_at is null and c.expires_at > now()
  ), '[]'::jsonb);
end;
$$;

create or replace function public.get_radiology_center_appointments(
  p_start_at timestamptz,
  p_end_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'radiology'
    or p_start_at is null or p_end_at is null
    or p_end_at <= p_start_at
    or p_end_at - p_start_at > interval '31 days'
    or p_start_at < now() - interval '366 days'
    or p_start_at > now() + interval '366 days'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_center and p.category = 'radiology' and p.status = 'ready'
    ) then
    raise exception using errcode = '22023', message = 'نطاق عرض مواعيد الأشعة غير صالح';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', o.id,
      'patient_name', patient.full_name,
      'patient_code', patient.patient_code,
      'doctor_name', doctor.full_name,
      'modality', o.modality,
      'body_region', o.body_region,
      'priority', o.priority,
      'status', o.status,
      'scheduled_at', o.scheduled_at,
      'scheduled_duration_minutes', o.scheduled_duration_minutes,
      'created_at', o.created_at
    ) order by o.scheduled_at asc)
    from public.doctor_radiology_orders o
    join public.profiles patient on patient.user_id = o.patient_id
    join public.profiles doctor on doctor.user_id = o.doctor_id
    join public.doctor_patient_consents c on c.id = o.consent_id
    where o.center_id = requesting_center
      and o.status = 'scheduled'
      and o.scheduled_at is not null
      and o.scheduled_at >= p_start_at
      and o.scheduled_at < p_end_at
      and c.revoked_at is null
      and c.expires_at > now()
  ), '[]'::jsonb);
end;
$$;

create or replace function public.schedule_radiology_appointment(
  p_order_id uuid,
  p_scheduled_at timestamptz,
  p_duration_minutes integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
  selected_center_id text;
  current_status text;
  new_end timestamptz;
  conflict_id uuid;
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'radiology'
    or p_order_id is null
    or p_scheduled_at is null
    or p_scheduled_at <= now()
    or p_scheduled_at > now() + interval '365 days'
    or p_duration_minutes is null
    or p_duration_minutes not in (15, 30, 45, 60, 90)
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_center and p.category = 'radiology' and p.status = 'ready'
    ) then
    raise exception using errcode = '22023', message = 'بيانات موعد الأشعة غير صالحة';
  end if;

  select o.center_id, o.status
  into selected_center_id, current_status
  from public.doctor_radiology_orders o
  where o.id = p_order_id
    and o.center_id = requesting_center
    and exists (
      select 1 from public.doctor_patient_consents c
      where c.id = o.consent_id
        and c.revoked_at is null
        and c.expires_at > now()
    )
  for update;

  if selected_center_id is null then
    raise exception using errcode = '42501', message = 'طلب الأشعة غير موجود أو غير متاح لهذا المركز';
  end if;
  if current_status not in ('accepted', 'scheduled') then
    raise exception using errcode = '22023', message = 'لا يمكن جدولة هذا الطلب أو إعادة جدولته';
  end if;

  perform pg_advisory_xact_lock(hashtext('radiology-center:' || selected_center_id));
  new_end := p_scheduled_at + make_interval(mins => p_duration_minutes);

  select o.id
  into conflict_id
  from public.doctor_radiology_orders o
  where o.center_id = selected_center_id
    and o.status = 'scheduled'
    and o.id <> p_order_id
    and o.scheduled_at is not null
    and (
      (
        o.scheduled_duration_minutes is null
        and o.scheduled_at = p_scheduled_at
      )
      or (
        o.scheduled_duration_minutes is not null
        and p_scheduled_at < o.scheduled_at + make_interval(mins => o.scheduled_duration_minutes)
        and new_end > o.scheduled_at
      )
    )
  limit 1;

  if conflict_id is not null then
    raise exception using errcode = 'P0004', message = 'يتعارض هذا الموعد مع موعد آخر في المركز';
  end if;

  update public.doctor_radiology_orders
  set status = 'scheduled',
      scheduled_at = p_scheduled_at,
      scheduled_duration_minutes = p_duration_minutes,
      updated_at = now()
  where id = p_order_id;

  insert into public.doctor_radiology_order_events (order_id, actor_id, action)
  values (
    p_order_id,
    requesting_center,
    case when current_status = 'scheduled' then 'rescheduled' else 'scheduled' end
  );
end;
$$;

create or replace function public.update_radiology_order(
  p_order_id uuid,
  p_status text,
  p_scheduled_at timestamptz,
  p_report text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
  current_status text;
  allowed_transition boolean := false;
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'radiology'
    or p_status is null
    or p_status not in ('accepted', 'in_progress', 'completed', 'rejected', 'canceled')
    or coalesce(length(p_report), 0) > 6000
    or (p_status = 'completed' and coalesce(length(trim(p_report)), 0) < 2)
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_center and p.category = 'radiology' and p.status = 'ready'
    ) then
    raise exception using errcode = '22023', message = 'بيانات تحديث طلب الأشعة غير صالحة';
  end if;
  select o.status into current_status
  from public.doctor_radiology_orders o
  where o.id = p_order_id
    and o.center_id = requesting_center
    and exists (
      select 1 from public.doctor_patient_consents c
      where c.id = o.consent_id and c.revoked_at is null and c.expires_at > now()
    )
  for update;
  if current_status is null then
    raise exception using errcode = '42501', message = 'طلب الأشعة غير موجود أو غير متاح لهذا المركز';
  end if;
  allowed_transition :=
    (current_status = 'requested' and p_status in ('accepted', 'rejected'))
    or (current_status = 'accepted' and p_status = 'in_progress')
    or (current_status = 'scheduled' and p_status in ('in_progress', 'canceled'))
    or (current_status = 'in_progress' and p_status = 'completed');
  if not allowed_transition then
    raise exception using errcode = '22023', message = 'انتقال حالة طلب الأشعة غير مسموح';
  end if;
  update public.doctor_radiology_orders
  set status = p_status,
      scheduled_at = case when p_status = 'canceled' then null else scheduled_at end,
      scheduled_duration_minutes = case when p_status = 'canceled' then null else scheduled_duration_minutes end,
      report = case when p_status = 'completed' then trim(p_report) else report end,
      updated_at = now()
  where id = p_order_id;
  insert into public.doctor_radiology_order_events (order_id, actor_id, action)
  values (p_order_id, requesting_center, p_status);
end;
$$;

revoke all on function public.get_radiology_center_orders(),
  public.get_radiology_center_appointments(timestamptz, timestamptz),
  public.schedule_radiology_appointment(uuid, timestamptz, integer),
  public.update_radiology_order(uuid, text, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.get_radiology_center_orders(),
  public.get_radiology_center_appointments(timestamptz, timestamptz),
  public.schedule_radiology_appointment(uuid, timestamptz, integer),
  public.update_radiology_order(uuid, text, timestamptz, text)
  to authenticated;
