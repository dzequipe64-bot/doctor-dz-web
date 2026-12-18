-- Optional link between a doctor's own patient file and the patient's account (Phase 2).
-- The doctor asks with the patient's DZ- code; nothing is shared until the patient accepts,
-- and the patient only ever sees appointment times, never the file or the visit reason.

alter table public.account_notices alter column sender_facility_id drop not null;
alter table public.account_notices add column sender_doctor_id text references public.profiles(user_id) on delete cascade;
alter table public.account_notices add constraint account_notices_sender_check
  check (sender_facility_id is not null or sender_doctor_id is not null);

alter table public.doctor_own_patients
  add column link_account_id text references public.profiles(user_id) on delete set null,
  add column link_status text not null default 'none'
    check (link_status in ('none', 'pending', 'active', 'declined', 'revoked')),
  add column link_requested_at timestamptz,
  add column link_decided_at timestamptz;
create unique index doctor_own_patients_live_link_idx on public.doctor_own_patients (doctor_id, link_account_id)
  where link_status in ('pending', 'active');
create index doctor_own_patients_link_account_idx on public.doctor_own_patients (link_account_id)
  where link_status in ('pending', 'active');

create or replace function public.my_own_patient_link(p_patient_id uuid, p_action text, p_code text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor text := public.doctor_own_actor();
  code text := upper(trim(coalesce(p_code, '')));
  account_id text;
  file public.doctor_own_patients%rowtype;
  doctor_name text;
begin
  select * into file from public.doctor_own_patients where id = p_patient_id and doctor_id = actor for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'الملف غير موجود';
  end if;

  if p_action = 'request' then
    if code !~ '^DZ-[A-F0-9]{12}$' then
      raise exception using errcode = '22023', message = 'كود الحساب غير صالح';
    end if;
    select user_id into account_id from public.profiles
    where patient_code = code and category::text = 'patient' and status = 'ready';
    if not found then
      raise exception using errcode = 'CL006', message = 'لا يوجد حساب مريض بهذا الكود';
    end if;
    if file.link_status in ('pending', 'active') then
      raise exception using errcode = '23505', message = 'هذا الملف مرتبط أو بانتظار الموافقة';
    end if;
    if exists (select 1 from public.doctor_own_patients o
      where o.doctor_id = actor and o.link_account_id = account_id and o.link_status in ('pending', 'active')) then
      raise exception using errcode = '23505', message = 'هذا الحساب مرتبط بملف آخر لديك';
    end if;
    -- A refusal or withdrawal is respected for a week.
    if file.link_account_id = account_id and file.link_status in ('declined', 'revoked')
      and file.link_decided_at > now() - interval '7 days' then
      raise exception using errcode = 'CL005', message = 'رفض المريض الطلب مؤخراً';
    end if;
    if (select count(*) from public.doctor_own_patients o
      where o.doctor_id = actor and o.link_requested_at > now() - interval '24 hours') >= 20 then
      raise exception using errcode = '54000', message = 'تجاوزت الحد اليومي لطلبات الربط';
    end if;
    update public.doctor_own_patients set link_account_id = account_id, link_status = 'pending',
      link_requested_at = now(), link_decided_at = null where id = p_patient_id;
    select full_name into doctor_name from public.profiles where user_id = actor;
    insert into public.account_notices (recipient_id, sender_doctor_id, sender_name, title, message, kind)
    values (account_id, actor, 'د. ' || coalesce(doctor_name, ''), 'طلب ربط حسابك بطبيب',
      'يطلب الطبيب ربط حسابك بملفه لديه لتصلك إشعارات مواعيدك. وافق أو ارفض من صفحة «حسابي».', 'system');
  elsif p_action = 'remove' then
    update public.doctor_own_patients set link_account_id = null, link_status = 'none', link_decided_at = now()
    where id = p_patient_id;
  elsif p_action is distinct from 'status' then
    raise exception using errcode = '22023', message = 'إجراء غير صالح';
  end if;

  select * into file from public.doctor_own_patients where id = p_patient_id;
  return jsonb_build_object('status', file.link_status, 'requested_at', file.link_requested_at, 'decided_at', file.link_decided_at);
end;
$$;

-- Patient side: who asked to link, and the appointment times of accepted links.
create or replace function public.get_my_doctor_links()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id, 'status', o.link_status, 'requested_at', o.link_requested_at,
    'doctor', d.full_name,
    'appointments', case when o.link_status = 'active' then coalesce((
      select jsonb_agg(jsonb_build_object('starts_at', a.starts_at, 'status', a.status) order by a.starts_at desc)
      from public.doctor_own_appointments a
      where a.patient_id = o.id and a.starts_at > now() - interval '90 days'
    ), '[]'::jsonb) else '[]'::jsonb end
  ) order by o.link_requested_at desc), '[]'::jsonb)
  from public.doctor_own_patients o
  join public.profiles d on d.user_id = o.doctor_id
  join public.profiles me on me.user_id = o.link_account_id and me.status = 'ready'
  where o.link_account_id = auth.jwt() ->> 'sub' and o.link_status in ('pending', 'active');
$$;

create or replace function public.respond_my_doctor_link(p_link_id uuid, p_accept boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  link public.doctor_own_patients%rowtype;
begin
  select o.* into link from public.doctor_own_patients o
  join public.profiles me on me.user_id = o.link_account_id and me.status = 'ready'
  where o.id = p_link_id and o.link_account_id = auth.jwt() ->> 'sub' and o.link_status in ('pending', 'active')
  for update of o;
  if not found or p_accept is null or (p_accept and link.link_status <> 'pending') then
    raise exception using errcode = 'P0002', message = 'الطلب غير موجود';
  end if;
  update public.doctor_own_patients set link_decided_at = now(),
    link_status = case when p_accept then 'active' when link.link_status = 'pending' then 'declined' else 'revoked' end
  where id = p_link_id;
end;
$$;

-- One notice to the linked account when an upcoming appointment is booked, moved, confirmed or canceled.
create or replace function public.doctor_notify_linked_patient(p_patient_id uuid, p_title text, p_starts_at timestamptz)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.account_notices (recipient_id, sender_doctor_id, sender_name, title, message, kind)
  select o.link_account_id, o.doctor_id, 'د. ' || coalesce(d.full_name, ''), p_title,
    'الموعد: ' || to_char(p_starts_at at time zone 'Africa/Algiers', 'YYYY-MM-DD HH24:MI') || '.', 'system'
  from public.doctor_own_patients o
  join public.profiles d on d.user_id = o.doctor_id
  join public.profiles p on p.user_id = o.link_account_id and p.status = 'ready'
  where o.id = p_patient_id and o.link_status = 'active' and p_title is not null and p_starts_at > now();
$$;

create or replace function public.notify_doctor_own_appointment_patient()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform public.doctor_notify_linked_patient(new.patient_id, 'موعد جديد', new.starts_at);
  elsif new.patient_id <> old.patient_id then
    perform public.doctor_notify_linked_patient(old.patient_id, 'أُلغي موعدك', old.starts_at);
    perform public.doctor_notify_linked_patient(new.patient_id, 'موعد جديد', new.starts_at);
  else
    perform public.doctor_notify_linked_patient(new.patient_id, case
      when new.status = 'canceled' and old.status <> 'canceled' then 'أُلغي موعدك'
      when new.starts_at <> old.starts_at then 'تغيّر موعدك'
      when new.status = 'confirmed' and old.status <> 'confirmed' then 'تأكّد موعدك'
    end, new.starts_at);
  end if;
  return new;
end;
$$;
create trigger doctor_own_appointments_notify_patient after insert or update on public.doctor_own_appointments
  for each row execute function public.notify_doctor_own_appointment_patient();

-- The doctor's views now carry the link state.
create or replace function public.get_my_own_patient(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor text := public.doctor_own_actor();
  row public.doctor_own_patients%rowtype;
begin
  select * into row from public.doctor_own_patients where id = p_id and doctor_id = actor;
  if not found then
    raise exception using errcode = 'P0002', message = 'الملف غير موجود';
  end if;
  return jsonb_build_object(
    'id', row.id, 'file_number', row.file_number, 'full_name', row.full_name, 'birth_date', row.birth_date,
    'sex', row.sex, 'phone', row.phone, 'email', row.email, 'address', row.address,
    'allergies', row.allergies, 'chronic_conditions', row.chronic_conditions,
    'medical_history', row.medical_history, 'notes', row.notes, 'link_status', row.link_status,
    'visits', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'starts_at', a.starts_at, 'status', a.status, 'reason', a.reason)
        order by a.starts_at desc)
      from (select * from public.doctor_own_appointments
            where patient_id = row.id and doctor_id = actor order by starts_at desc limit 20) a
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.my_own_patient_link(uuid, text, text), public.get_my_doctor_links(),
  public.respond_my_doctor_link(uuid, boolean), public.doctor_notify_linked_patient(uuid, text, timestamptz),
  public.notify_doctor_own_appointment_patient(), public.get_my_own_patient(uuid)
  from public, anon, authenticated;
grant execute on function public.my_own_patient_link(uuid, text, text), public.get_my_doctor_links(),
  public.respond_my_doctor_link(uuid, boolean), public.get_my_own_patient(uuid) to authenticated;
