create table public.doctor_patient_conversations (
  id uuid primary key default gen_random_uuid(),
  patient_id text not null references public.profiles(user_id) on delete cascade,
  doctor_id text not null references public.profiles(user_id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (patient_id <> doctor_id)
);

create unique index doctor_patient_conversations_one_active_idx
  on public.doctor_patient_conversations (patient_id, doctor_id)
  where status = 'active';
create index doctor_patient_conversations_doctor_updated_idx
  on public.doctor_patient_conversations (doctor_id, updated_at desc);
create index doctor_patient_conversations_patient_updated_idx
  on public.doctor_patient_conversations (patient_id, updated_at desc);

create table public.doctor_patient_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.doctor_patient_conversations(id) on delete cascade,
  sender_id text not null references public.profiles(user_id) on delete cascade,
  body text not null check (length(trim(body)) between 1 and 4000),
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index doctor_patient_messages_conversation_created_idx
  on public.doctor_patient_messages (conversation_id, created_at);

alter table public.doctor_patient_conversations enable row level security;
alter table public.doctor_patient_messages enable row level security;
revoke all on table public.doctor_patient_conversations, public.doctor_patient_messages
  from public, anon, authenticated;

create or replace function public.start_doctor_conversation(p_doctor_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_patient text := auth.jwt() ->> 'sub';
  target_doctor text;
  conversation_id uuid;
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'patient'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_patient and p.category = 'patient' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'بدء محادثة يتطلب حساب مريض موثّق';
  end if;
  if p_doctor_code is null or length(trim(p_doctor_code)) not between 4 and 40 then
    raise exception using errcode = '22023', message = 'رمز الطبيب المهني غير صالح';
  end if;
  select p.user_id into target_doctor
  from public.profiles p
  where p.professional_code = upper(trim(p_doctor_code))
    and p.category = 'doctor' and p.status = 'ready';
  if target_doctor is null then
    raise exception using errcode = 'P0001', message = 'لم يُعثر على طبيب موثّق بهذا الرمز';
  end if;
  insert into public.doctor_patient_conversations (patient_id, doctor_id)
  values (requesting_patient, target_doctor)
  on conflict (patient_id, doctor_id) where status = 'active'
  do update set updated_at = now()
  returning id into conversation_id;
  return conversation_id;
end;
$$;

create or replace function public.get_patient_doctor_conversations()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_patient text := auth.jwt() ->> 'sub';
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'patient'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_patient and p.category = 'patient' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'عرض المحادثات متاح للمريض الموثّق فقط';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id,
      'doctor_name', doctor.full_name,
      'status', c.status,
      'last_message', (
        select m.body from public.doctor_patient_messages m
        where m.conversation_id = c.id order by m.created_at desc limit 1
      ),
      'unread_count', (
        select count(*) from public.doctor_patient_messages m
        where m.conversation_id = c.id and m.sender_id = c.doctor_id and m.read_at is null
      ),
      'updated_at', c.updated_at
    ) order by c.updated_at desc)
    from public.doctor_patient_conversations c
    join public.profiles doctor on doctor.user_id = c.doctor_id
    where c.patient_id = requesting_patient
  ), '[]'::jsonb);
end;
$$;

create or replace function public.get_doctor_patient_conversations()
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
    raise exception using errcode = '42501', message = 'عرض المحادثات متاح للطبيب الموثّق فقط';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id,
      'patient_name', patient.full_name,
      'patient_code', patient.patient_code,
      'status', c.status,
      'last_message', (
        select m.body from public.doctor_patient_messages m
        where m.conversation_id = c.id order by m.created_at desc limit 1
      ),
      'unread_count', (
        select count(*) from public.doctor_patient_messages m
        where m.conversation_id = c.id and m.sender_id = c.patient_id and m.read_at is null
      ),
      'updated_at', c.updated_at
    ) order by c.updated_at desc)
    from public.doctor_patient_conversations c
    join public.profiles patient on patient.user_id = c.patient_id
    where c.doctor_id = requesting_doctor
  ), '[]'::jsonb);
end;
$$;

create or replace function public.get_doctor_patient_messages(p_conversation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_account text := auth.jwt() ->> 'sub';
  requesting_role text := auth.jwt() ->> 'app_role';
  conversation_row public.doctor_patient_conversations%rowtype;
begin
  if auth.role() is distinct from 'authenticated'
    or requesting_role not in ('patient', 'doctor')
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_account
        and p.category = requesting_role and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'عرض الرسائل يتطلب حساب مريض أو طبيب موثّق';
  end if;
  select c.* into conversation_row
  from public.doctor_patient_conversations c
  where c.id = p_conversation_id
    and ((requesting_role = 'patient' and c.patient_id = requesting_account)
      or (requesting_role = 'doctor' and c.doctor_id = requesting_account));
  if conversation_row.id is null then
    raise exception using errcode = '42501', message = 'المحادثة غير موجودة أو غير متاحة لهذا الحساب';
  end if;
  update public.doctor_patient_messages
  set read_at = now()
  where conversation_id = p_conversation_id and sender_id <> requesting_account and read_at is null;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', m.id,
      'sender_id', m.sender_id,
      'body', m.body,
      'read_at', m.read_at,
      'created_at', m.created_at
    ) order by m.created_at)
    from public.doctor_patient_messages m
    where m.conversation_id = p_conversation_id
  ), '[]'::jsonb);
end;
$$;

create or replace function public.send_doctor_patient_message(
  p_conversation_id uuid,
  p_body text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_account text := auth.jwt() ->> 'sub';
  requesting_role text := auth.jwt() ->> 'app_role';
  conversation_row public.doctor_patient_conversations%rowtype;
  new_message_id uuid;
begin
  if auth.role() is distinct from 'authenticated'
    or requesting_role not in ('patient', 'doctor')
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_account
        and p.category = requesting_role and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'إرسال الرسائل يتطلب حساب مريض أو طبيب موثّق';
  end if;
  if p_body is null or length(trim(p_body)) not between 1 and 4000 then
    raise exception using errcode = '22023', message = 'يجب أن تحتوي الرسالة على 1 إلى 4000 حرف';
  end if;
  select c.* into conversation_row
  from public.doctor_patient_conversations c
  where c.id = p_conversation_id
    and c.status = 'active'
    and ((requesting_role = 'patient' and c.patient_id = requesting_account)
      or (requesting_role = 'doctor' and c.doctor_id = requesting_account))
  for update;
  if conversation_row.id is null then
    raise exception using errcode = '42501', message = 'المحادثة غير موجودة أو مغلقة أو غير متاحة لهذا الحساب';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_conversation_id::text || ':' || requesting_account));
  if (
    select count(*) from public.doctor_patient_messages m
    where m.conversation_id = p_conversation_id
      and m.sender_id = requesting_account
      and m.created_at > now() - interval '5 minutes'
  ) >= 30 then
    raise exception using errcode = '22023', message = 'وصلت إلى حد الرسائل المؤقت؛ حاول بعد دقائق';
  end if;
  insert into public.doctor_patient_messages (conversation_id, sender_id, body)
  values (p_conversation_id, requesting_account, trim(p_body))
  returning id into new_message_id;
  update public.doctor_patient_conversations set updated_at = now()
  where id = p_conversation_id;
  return new_message_id;
end;
$$;

create or replace function public.close_doctor_patient_conversation(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_account text := auth.jwt() ->> 'sub';
  requesting_role text := auth.jwt() ->> 'app_role';
begin
  if auth.role() is distinct from 'authenticated'
    or requesting_role not in ('patient', 'doctor')
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_account
        and p.category = requesting_role and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'إغلاق المحادثة يتطلب حساباً موثّقاً';
  end if;
  update public.doctor_patient_conversations
  set status = 'closed', updated_at = now()
  where id = p_conversation_id and status = 'active'
    and ((requesting_role = 'patient' and patient_id = requesting_account)
      or (requesting_role = 'doctor' and doctor_id = requesting_account));
  if not found then
    raise exception using errcode = 'P0001', message = 'المحادثة غير نشطة أو غير متاحة لهذا الحساب';
  end if;
end;
$$;

revoke all on function public.start_doctor_conversation(text),
  public.get_patient_doctor_conversations(),
  public.get_doctor_patient_conversations(),
  public.get_doctor_patient_messages(uuid),
  public.send_doctor_patient_message(uuid, text),
  public.close_doctor_patient_conversation(uuid)
  from public, anon, authenticated;
grant execute on function public.start_doctor_conversation(text),
  public.get_patient_doctor_conversations(),
  public.get_doctor_patient_conversations(),
  public.get_doctor_patient_messages(uuid),
  public.send_doctor_patient_message(uuid, text),
  public.close_doctor_patient_conversation(uuid)
  to authenticated;
