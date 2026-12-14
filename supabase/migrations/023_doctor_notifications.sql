create table public.doctor_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id text not null references public.profiles(user_id) on delete cascade,
  title text not null check (length(title) between 1 and 120),
  message text not null check (length(message) between 1 and 240),
  resource_path text not null check (resource_path like '/doctor/%'),
  source_kind text not null check (source_kind in ('appointment', 'lab', 'referral', 'message', 'radiology', 'staff')),
  source_id text not null,
  event_key text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (recipient_id, source_kind, source_id, event_key)
);

create index doctor_notifications_recipient_created_idx
  on public.doctor_notifications (recipient_id, created_at desc);
create index doctor_notifications_unread_idx
  on public.doctor_notifications (recipient_id, created_at desc)
  where read_at is null;

alter table public.doctor_notifications enable row level security;
revoke all on public.doctor_notifications from public, anon, authenticated;
grant select on public.doctor_notifications to authenticated;

create policy "Doctors can read their own notifications"
  on public.doctor_notifications for select to authenticated
  using (
    recipient_id = (auth.jwt() ->> 'sub')
    and auth.jwt() ->> 'app_role' = 'doctor'
    and exists (
      select 1 from public.profiles p
      where p.user_id = recipient_id and p.category = 'doctor' and p.status = 'ready'
    )
  );

create or replace function public.add_doctor_notification(
  p_recipient_id text,
  p_title text,
  p_message text,
  p_resource_path text,
  p_source_kind text,
  p_source_id text,
  p_event_key text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_recipient_id is null
    or p_title is null or length(p_title) not between 1 and 120
    or p_message is null or length(p_message) not between 1 and 240
    or p_resource_path is null or p_resource_path not like '/doctor/%'
    or p_source_kind not in ('appointment', 'lab', 'referral', 'message', 'radiology', 'staff')
    or p_source_id is null or length(p_source_id) not between 1 and 128
    or p_event_key is null or length(p_event_key) not between 1 and 100 then
    raise exception using errcode = '22023', message = 'بيانات الإشعار غير صالحة';
  end if;
  insert into public.doctor_notifications (
    recipient_id, title, message, resource_path, source_kind, source_id, event_key
  )
  select p_recipient_id, p_title, p_message, p_resource_path, p_source_kind, p_source_id, p_event_key
  where exists (
    select 1 from public.profiles p
    where p.user_id = p_recipient_id and p.category = 'doctor' and p.status = 'ready'
  )
  on conflict (recipient_id, source_kind, source_id, event_key) do nothing;
end;
$$;

create or replace function public.notify_doctor_appointment_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if auth.jwt() ->> 'sub' is distinct from new.doctor_id then
      perform public.add_doctor_notification(
        new.doctor_id, 'طلب موعد جديد', 'لديك تحديث جديد بخصوص المواعيد.',
        '/doctor/share', 'appointment', new.id::text, 'created'
      );
    end if;
  elsif old.status is distinct from new.status and auth.jwt() ->> 'sub' is distinct from new.doctor_id then
    perform public.add_doctor_notification(
      new.doctor_id, 'تحديث موعد', 'تم تحديث حالة أحد المواعيد.',
      '/doctor/share', 'appointment', new.id::text, new.status
    );
  end if;
  return new;
end;
$$;

create trigger doctor_appointments_notify_doctor
after insert or update of status on public.doctor_appointments
for each row execute function public.notify_doctor_appointment_event();

create or replace function public.notify_doctor_lab_result_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'received' and old.status is distinct from new.status then
    perform public.add_doctor_notification(
      new.doctor_id, 'نتيجة تحليل متاحة', 'وصل تحديث جديد لطلب تحليل.',
      '/doctor/share', 'lab', new.id::text, 'received'
    );
  end if;
  return new;
end;
$$;

create trigger doctor_lab_requests_notify_result
after update of status on public.doctor_lab_requests
for each row execute function public.notify_doctor_lab_result_event();

create or replace function public.notify_doctor_referral_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform public.add_doctor_notification(
      new.receiving_doctor_id, 'إحالة جديدة', 'لديك تحديث جديد في الإحالات.',
      '/doctor/share', 'referral', new.id::text, 'created'
    );
  elsif old.status is distinct from new.status then
    perform public.add_doctor_notification(
      new.referring_doctor_id, 'تحديث إحالة', 'تم تحديث حالة إحالة.',
      '/doctor/share', 'referral', new.id::text, new.status
    );
  end if;
  return new;
end;
$$;

create trigger doctor_referrals_notify_doctors
after insert or update of status on public.doctor_referrals
for each row execute function public.notify_doctor_referral_event();

create or replace function public.notify_doctor_incoming_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  conversation public.doctor_patient_conversations%rowtype;
begin
  select c.* into conversation
  from public.doctor_patient_conversations c
  where c.id = new.conversation_id;
  if conversation.id is not null and new.sender_id <> conversation.doctor_id then
    perform public.add_doctor_notification(
      conversation.doctor_id, 'رسالة جديدة', 'لديك رسالة جديدة في مساحة الرسائل.',
      '/doctor/share', 'message', new.id::text, 'created'
    );
  end if;
  return new;
end;
$$;

create trigger doctor_messages_notify_doctor
after insert on public.doctor_patient_messages
for each row execute function public.notify_doctor_incoming_message();

create or replace function public.notify_doctor_radiology_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    return new;
  end if;
  if old.status is distinct from new.status then
    perform public.add_doctor_notification(
      new.doctor_id, 'تحديث طلب أشعة', 'تم تحديث حالة طلب الأشعة.',
      '/doctor/share', 'radiology', new.id::text, new.status
    );
  end if;
  return new;
end;
$$;

create trigger doctor_radiology_orders_notify_doctor
after insert or update of status on public.doctor_radiology_orders
for each row execute function public.notify_doctor_radiology_event();

create or replace function public.notify_doctor_staff_accepted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if old.status = 'active' or new.status <> 'active' then
      return new;
    end if;
  end if;
  perform public.add_doctor_notification(
    new.doctor_id, 'تم تفعيل عضوية موظف', 'تم تفعيل عضوية جديدة في العيادة.',
    '/doctor/share', 'staff', new.id::text, 'created'
  );
  return new;
end;
$$;

create trigger doctor_staff_membership_notify_owner
after insert or update of status on public.doctor_cabinet_staff_memberships
for each row execute function public.notify_doctor_staff_accepted();

create or replace function public.get_doctor_notifications()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'الإشعارات متاحة للطبيب الموثّق فقط';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', n.id, 'title', n.title, 'message', n.message,
      'resource_path', n.resource_path, 'created_at', n.created_at, 'read_at', n.read_at
    ) order by n.created_at desc)
    from (
      select id, title, message, resource_path, created_at, read_at
      from public.doctor_notifications
      where recipient_id = requesting_doctor
      order by created_at desc
      limit 100
    ) n
  ), '[]'::jsonb);
end;
$$;

create or replace function public.mark_doctor_notifications_read(p_notification_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    )
    or coalesce(cardinality(p_notification_ids), 0) > 100 then
    raise exception using errcode = '42501', message = 'تعذر تحديث حالة الإشعارات';
  end if;
  update public.doctor_notifications
  set read_at = now()
  where recipient_id = requesting_doctor
    and id = any(coalesce(p_notification_ids, '{}'::uuid[]))
    and read_at is null;
end;
$$;

revoke all on function public.add_doctor_notification(text, text, text, text, text, text, text),
  public.notify_doctor_appointment_event(), public.notify_doctor_lab_result_event(),
  public.notify_doctor_referral_event(), public.notify_doctor_incoming_message(),
  public.notify_doctor_radiology_event(), public.notify_doctor_staff_accepted(),
  public.get_doctor_notifications(), public.mark_doctor_notifications_read(uuid[])
  from public, anon, authenticated;
grant execute on function public.get_doctor_notifications(),
  public.mark_doctor_notifications_read(uuid[]) to authenticated;
grant execute on function public.add_doctor_notification(text, text, text, text, text, text, text),
  public.notify_doctor_appointment_event(), public.notify_doctor_lab_result_event(),
  public.notify_doctor_referral_event(), public.notify_doctor_incoming_message(),
  public.notify_doctor_radiology_event(), public.notify_doctor_staff_accepted()
  to service_role;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'doctor_notifications'
    ) then
    alter publication supabase_realtime add table public.doctor_notifications;
  end if;
end;
$$;
