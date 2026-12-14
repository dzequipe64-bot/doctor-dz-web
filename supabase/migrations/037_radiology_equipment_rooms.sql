create table public.radiology_rooms (
  id uuid primary key default gen_random_uuid(),
  center_id text not null references public.profiles(user_id) on delete cascade,
  name text not null check (length(trim(name)) between 2 and 120),
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (center_id, id)
);

create table public.radiology_equipment (
  id uuid primary key default gen_random_uuid(),
  center_id text not null references public.profiles(user_id) on delete cascade,
  room_id uuid,
  name text not null check (length(trim(name)) between 2 and 160),
  modality text not null check (modality in ('radiography', 'ultrasound', 'ct', 'mri', 'mammography', 'other')),
  serial_number text check (serial_number is null or length(trim(serial_number)) between 1 and 160),
  status text not null default 'active' check (status in ('active', 'maintenance', 'inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (center_id, id),
  foreign key (room_id, center_id)
    references public.radiology_rooms(id, center_id)
    on delete set null
);

create index radiology_rooms_center_status_idx
  on public.radiology_rooms (center_id, status, name);
create index radiology_equipment_center_status_idx
  on public.radiology_equipment (center_id, status, modality);
create index radiology_equipment_room_idx
  on public.radiology_equipment (room_id, status);

alter table public.radiology_rooms enable row level security;
alter table public.radiology_equipment enable row level security;

revoke all on public.radiology_rooms, public.radiology_equipment
  from public, anon, authenticated;
grant all on public.radiology_rooms, public.radiology_equipment
  to service_role;

alter table public.doctor_radiology_orders
  add column if not exists room_id uuid,
  add column if not exists equipment_id uuid;

alter table public.doctor_radiology_orders
  drop constraint if exists doctor_radiology_orders_room_center_fk,
  drop constraint if exists doctor_radiology_orders_equipment_center_fk;

alter table public.doctor_radiology_orders
  add constraint doctor_radiology_orders_room_center_fk
    foreign key (room_id, center_id)
    references public.radiology_rooms(id, center_id)
    on delete set null,
  add constraint doctor_radiology_orders_equipment_center_fk
    foreign key (equipment_id, center_id)
    references public.radiology_equipment(id, center_id)
    on delete set null;

create or replace function public.verify_radiology_resource_center()
returns void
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
      where p.user_id = requesting_center
        and p.category = 'radiology'
        and p.status = 'ready'
    ) then
    raise exception using errcode = '42501',
      message = 'إدارة غرف وأجهزة الأشعة متاحة للمركز الموثّق فقط';
  end if;
end;
$$;

revoke all on function public.verify_radiology_resource_center()
  from public, anon, authenticated;

create or replace function public.create_radiology_room(p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
  normalized_name text := trim(coalesce(p_name, ''));
  room_id uuid;
begin
  perform public.verify_radiology_resource_center();
  if length(normalized_name) not between 2 and 120 then
    raise exception using errcode = '22023', message = 'اسم الغرفة يجب أن يكون بين حرفين و120 حرفاً';
  end if;
  insert into public.radiology_rooms (center_id, name)
  values (requesting_center, normalized_name)
  returning id into room_id;
  return room_id;
end;
$$;

create or replace function public.update_radiology_room(
  p_room_id uuid,
  p_name text,
  p_status text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
  normalized_name text := trim(coalesce(p_name, ''));
begin
  perform public.verify_radiology_resource_center();
  if p_room_id is null
    or length(normalized_name) not between 2 and 120
    or p_status not in ('active', 'inactive') then
    raise exception using errcode = '22023', message = 'بيانات الغرفة غير صالحة';
  end if;
  update public.radiology_rooms
  set name = normalized_name, status = p_status, updated_at = now()
  where id = p_room_id and center_id = requesting_center;
  if not found then
    raise exception using errcode = 'P0002', message = 'الغرفة غير موجودة أو غير مرتبطة بهذا المركز';
  end if;
end;
$$;

create or replace function public.get_radiology_rooms()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
begin
  perform public.verify_radiology_resource_center();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id,
      'name', r.name,
      'status', r.status,
      'created_at', r.created_at,
      'updated_at', r.updated_at
    ) order by r.created_at desc)
    from public.radiology_rooms r
    where r.center_id = requesting_center
  ), '[]'::jsonb);
end;
$$;

create or replace function public.create_radiology_equipment(
  p_room_id uuid,
  p_name text,
  p_modality text,
  p_serial_number text,
  p_status text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
  normalized_name text := trim(coalesce(p_name, ''));
  normalized_serial text := nullif(trim(coalesce(p_serial_number, '')), '');
  equipment_id uuid;
begin
  perform public.verify_radiology_resource_center();
  if length(normalized_name) not between 2 and 160
    or p_modality not in ('radiography', 'ultrasound', 'ct', 'mri', 'mammography', 'other')
    or p_status not in ('active', 'maintenance', 'inactive')
    or (normalized_serial is not null and length(normalized_serial) > 160)
    or (p_room_id is not null and not exists (
      select 1 from public.radiology_rooms r
      where r.id = p_room_id
        and r.center_id = requesting_center
    )) then
    raise exception using errcode = '22023', message = 'بيانات الجهاز غير صالحة';
  end if;
  insert into public.radiology_equipment
    (center_id, room_id, name, modality, serial_number, status)
  values
    (requesting_center, p_room_id, normalized_name, p_modality, normalized_serial, p_status)
  returning id into equipment_id;
  return equipment_id;
end;
$$;

create or replace function public.update_radiology_equipment(
  p_equipment_id uuid,
  p_room_id uuid,
  p_name text,
  p_modality text,
  p_serial_number text,
  p_status text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
  normalized_name text := trim(coalesce(p_name, ''));
  normalized_serial text := nullif(trim(coalesce(p_serial_number, '')), '');
begin
  perform public.verify_radiology_resource_center();
  if p_equipment_id is null
    or length(normalized_name) not between 2 and 160
    or p_modality not in ('radiography', 'ultrasound', 'ct', 'mri', 'mammography', 'other')
    or p_status not in ('active', 'maintenance', 'inactive')
    or (normalized_serial is not null and length(normalized_serial) > 160)
    or (p_room_id is not null and not exists (
      select 1 from public.radiology_rooms r
      where r.id = p_room_id
        and r.center_id = requesting_center
    )) then
    raise exception using errcode = '22023', message = 'بيانات الجهاز غير صالحة';
  end if;
  update public.radiology_equipment
  set room_id = p_room_id,
      name = normalized_name,
      modality = p_modality,
      serial_number = normalized_serial,
      status = p_status,
      updated_at = now()
  where id = p_equipment_id and center_id = requesting_center;
  if not found then
    raise exception using errcode = 'P0002', message = 'الجهاز غير موجود أو غير مرتبط بهذا المركز';
  end if;
end;
$$;

create or replace function public.get_radiology_equipment()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
begin
  perform public.verify_radiology_resource_center();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', e.id,
      'room_id', e.room_id,
      'room_name', r.name,
      'name', e.name,
      'modality', e.modality,
      'serial_number', e.serial_number,
      'status', e.status,
      'created_at', e.created_at,
      'updated_at', e.updated_at
    ) order by e.created_at desc)
    from public.radiology_equipment e
    left join public.radiology_rooms r
      on r.id = e.room_id and r.center_id = e.center_id
    where e.center_id = requesting_center
  ), '[]'::jsonb);
end;
$$;

create or replace function public.assign_radiology_resources(
  p_order_id uuid,
  p_room_id uuid,
  p_equipment_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
  order_center text;
  order_status text;
  order_modality text;
  order_start timestamptz;
  order_duration integer;
  resource_conflict_id uuid;
begin
  perform public.verify_radiology_resource_center();
  if p_order_id is null then
    raise exception using errcode = '22023', message = 'طلب الأشعة غير صالح';
  end if;
  select o.center_id, o.status, o.modality, o.scheduled_at, o.scheduled_duration_minutes
  into order_center, order_status, order_modality, order_start, order_duration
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
  if order_center is null then
    raise exception using errcode = '42501', message = 'طلب الأشعة غير موجود أو الموافقة غير سارية';
  end if;
  if order_status not in ('scheduled', 'in_progress') then
    raise exception using errcode = '22023', message = 'تعيين الموارد متاح للمواعيد المجدولة أو قيد التنفيذ فقط';
  end if;
  if p_room_id is not null and not exists (
    select 1 from public.radiology_rooms r
    where r.id = p_room_id
      and r.center_id = requesting_center
      and r.status = 'active'
  ) then
    raise exception using errcode = '22023', message = 'الغرفة غير متاحة لهذا المركز';
  end if;
  if p_equipment_id is not null and not exists (
    select 1 from public.radiology_equipment e
    where e.id = p_equipment_id
      and e.center_id = requesting_center
      and e.status = 'active'
      and e.modality = order_modality
      and (
        e.room_id is null
        or exists (
          select 1 from public.radiology_rooms r
          where r.id = e.room_id
            and r.center_id = requesting_center
            and r.status = 'active'
        )
      )
  ) then
    raise exception using errcode = '22023', message = 'الجهاز غير نشط أو غير مطابق لنوع الفحص';
  end if;
  perform pg_advisory_xact_lock(hashtext('radiology-center:' || requesting_center));
  if order_start is not null and p_room_id is not null then
    select o.id into resource_conflict_id
    from public.doctor_radiology_orders o
    where o.id <> p_order_id
      and o.center_id = requesting_center
      and o.status in ('scheduled', 'in_progress')
      and o.room_id = p_room_id
      and o.scheduled_at is not null
      and (
        (
          order_duration is null
          and (o.scheduled_at at time zone 'Africa/Algiers')::date =
              (order_start at time zone 'Africa/Algiers')::date
        )
        or (
          order_duration is not null
          and o.scheduled_duration_minutes is not null
          and order_start < o.scheduled_at + make_interval(mins => o.scheduled_duration_minutes)
          and order_start + make_interval(mins => order_duration) > o.scheduled_at
        )
        or (
          order_duration is not null
          and o.scheduled_duration_minutes is null
          and (o.scheduled_at at time zone 'Africa/Algiers')::date =
              (order_start at time zone 'Africa/Algiers')::date
        )
      )
    limit 1;
    if resource_conflict_id is not null then
      raise exception using errcode = 'P0004', message = 'الغرفة متعارضة مع موعد آخر';
    end if;
  end if;
  if order_start is not null and p_equipment_id is not null then
    select o.id into resource_conflict_id
    from public.doctor_radiology_orders o
    where o.id <> p_order_id
      and o.center_id = requesting_center
      and o.status in ('scheduled', 'in_progress')
      and o.equipment_id = p_equipment_id
      and o.scheduled_at is not null
      and (
        (
          order_duration is null
          and (o.scheduled_at at time zone 'Africa/Algiers')::date =
              (order_start at time zone 'Africa/Algiers')::date
        )
        or (
          order_duration is not null
          and o.scheduled_duration_minutes is not null
          and order_start < o.scheduled_at + make_interval(mins => o.scheduled_duration_minutes)
          and order_start + make_interval(mins => order_duration) > o.scheduled_at
        )
        or (
          order_duration is not null
          and o.scheduled_duration_minutes is null
          and (o.scheduled_at at time zone 'Africa/Algiers')::date =
              (order_start at time zone 'Africa/Algiers')::date
        )
      )
    limit 1;
    if resource_conflict_id is not null then
      raise exception using errcode = 'P0004', message = 'الجهاز متعارض مع موعد آخر';
    end if;
  end if;
  update public.doctor_radiology_orders
  set room_id = p_room_id,
      equipment_id = p_equipment_id,
      updated_at = now()
  where id = p_order_id;
end;
$$;

create or replace function public.schedule_radiology_appointment_with_resources(
  p_order_id uuid,
  p_scheduled_at timestamptz,
  p_duration_minutes integer,
  p_room_id uuid,
  p_equipment_id uuid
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
  order_modality text;
  new_end timestamptz;
  conflict_id uuid;
begin
  perform public.verify_radiology_resource_center();
  if p_order_id is null
    or p_scheduled_at is null
    or p_scheduled_at <= now()
    or p_scheduled_at > now() + interval '365 days'
    or p_duration_minutes is null
    or p_duration_minutes not in (15, 30, 45, 60, 90) then
    raise exception using errcode = '22023', message = 'بيانات موعد الأشعة غير صالحة';
  end if;

  select o.center_id, o.status, o.modality
  into selected_center_id, current_status, order_modality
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
  if p_room_id is not null and not exists (
    select 1 from public.radiology_rooms r
    where r.id = p_room_id and r.center_id = selected_center_id and r.status = 'active'
  ) then
    raise exception using errcode = '22023', message = 'الغرفة غير متاحة لهذا المركز';
  end if;
  if p_equipment_id is not null and not exists (
    select 1 from public.radiology_equipment e
    where e.id = p_equipment_id
      and e.center_id = selected_center_id
      and e.status = 'active'
      and e.modality = order_modality
      and (
        e.room_id is null
        or exists (
          select 1 from public.radiology_rooms r
          where r.id = e.room_id
            and r.center_id = selected_center_id
            and r.status = 'active'
        )
      )
  ) then
    raise exception using errcode = '22023', message = 'الجهاز غير نشط أو غير مطابق لنوع الفحص';
  end if;
  if p_room_id is not null then
    select o.id into conflict_id
    from public.doctor_radiology_orders o
    where o.id <> p_order_id
      and o.center_id = selected_center_id
      and o.status in ('scheduled', 'in_progress')
      and o.room_id = p_room_id
      and o.scheduled_at is not null
      and (
        o.scheduled_duration_minutes is null
        and (o.scheduled_at at time zone 'Africa/Algiers')::date =
            (p_scheduled_at at time zone 'Africa/Algiers')::date
        or o.scheduled_duration_minutes is not null
        and p_scheduled_at < o.scheduled_at + make_interval(mins => o.scheduled_duration_minutes)
        and new_end > o.scheduled_at
      )
    limit 1;
    if conflict_id is not null then
      raise exception using errcode = 'P0004', message = 'الغرفة متعارضة مع موعد آخر';
    end if;
  end if;
  if p_equipment_id is not null then
    select o.id into conflict_id
    from public.doctor_radiology_orders o
    where o.id <> p_order_id
      and o.center_id = selected_center_id
      and o.status in ('scheduled', 'in_progress')
      and o.equipment_id = p_equipment_id
      and o.scheduled_at is not null
      and (
        o.scheduled_duration_minutes is null
        and (o.scheduled_at at time zone 'Africa/Algiers')::date =
            (p_scheduled_at at time zone 'Africa/Algiers')::date
        or o.scheduled_duration_minutes is not null
        and p_scheduled_at < o.scheduled_at + make_interval(mins => o.scheduled_duration_minutes)
        and new_end > o.scheduled_at
      )
    limit 1;
    if conflict_id is not null then
      raise exception using errcode = 'P0004', message = 'الجهاز متعارض مع موعد آخر';
    end if;
  end if;

  update public.doctor_radiology_orders
  set status = 'scheduled',
      scheduled_at = p_scheduled_at,
      scheduled_duration_minutes = p_duration_minutes,
      room_id = p_room_id,
      equipment_id = p_equipment_id,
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

create or replace function public.enforce_radiology_order_resource_modality()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.equipment_id is not null
    and not exists (
      select 1
      from public.radiology_equipment e
      where e.id = new.equipment_id
        and e.center_id = new.center_id
        and e.modality = new.modality
    ) then
    raise exception using errcode = '22023',
      message = 'نمط الجهاز يجب أن يطابق نمط طلب الأشعة';
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_radiology_order_resource_modality
  on public.doctor_radiology_orders;
create trigger enforce_radiology_order_resource_modality
  before insert or update of equipment_id, modality, center_id
  on public.doctor_radiology_orders
  for each row execute function public.enforce_radiology_order_resource_modality();

create or replace function public.enforce_radiology_equipment_modality_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.modality is distinct from old.modality
    and exists (
      select 1
      from public.doctor_radiology_orders o
      where o.equipment_id = new.id
        and o.center_id = new.center_id
        and o.modality is distinct from new.modality
    ) then
    raise exception using errcode = '22023',
      message = 'لا يمكن تغيير نمط جهاز مرتبط بطلبات الأشعة';
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_radiology_equipment_modality_change
  on public.radiology_equipment;
create trigger enforce_radiology_equipment_modality_change
  before update of modality
  on public.radiology_equipment
  for each row execute function public.enforce_radiology_equipment_modality_change();

revoke all on function public.enforce_radiology_order_resource_modality(),
  public.enforce_radiology_equipment_modality_change()
  from public, anon, authenticated;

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
  perform public.verify_radiology_resource_center();
  if p_start_at is null or p_end_at is null
    or p_end_at <= p_start_at
    or p_end_at - p_start_at > interval '31 days'
    or p_start_at < now() - interval '366 days'
    or p_start_at > now() + interval '366 days' then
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
      'room_id', o.room_id,
      'room_name', room.name,
      'equipment_id', o.equipment_id,
      'equipment_name', equipment.name,
      'created_at', o.created_at
    ) order by o.scheduled_at asc)
    from public.doctor_radiology_orders o
    join public.profiles patient on patient.user_id = o.patient_id
    join public.profiles doctor on doctor.user_id = o.doctor_id
    join public.doctor_patient_consents c on c.id = o.consent_id
    left join public.radiology_rooms room
      on room.id = o.room_id and room.center_id = o.center_id
    left join public.radiology_equipment equipment
      on equipment.id = o.equipment_id and equipment.center_id = o.center_id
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

revoke all on function public.schedule_radiology_appointment(uuid, timestamptz, integer)
  from public, anon, authenticated;

revoke all on function public.create_radiology_room(text),
  public.update_radiology_room(uuid, text, text),
  public.get_radiology_rooms(),
  public.create_radiology_equipment(uuid, text, text, text, text),
  public.update_radiology_equipment(uuid, uuid, text, text, text, text),
  public.get_radiology_equipment(),
  public.assign_radiology_resources(uuid, uuid, uuid),
  public.schedule_radiology_appointment_with_resources(uuid, timestamptz, integer, uuid, uuid),
  public.get_radiology_center_appointments(timestamptz, timestamptz)
  from public, anon, authenticated;

grant execute on function public.create_radiology_room(text),
  public.update_radiology_room(uuid, text, text),
  public.get_radiology_rooms(),
  public.create_radiology_equipment(uuid, text, text, text, text),
  public.update_radiology_equipment(uuid, uuid, text, text, text, text),
  public.get_radiology_equipment(),
  public.assign_radiology_resources(uuid, uuid, uuid),
  public.schedule_radiology_appointment_with_resources(uuid, timestamptz, integer, uuid, uuid),
  public.get_radiology_center_appointments(timestamptz, timestamptz)
  to authenticated;
