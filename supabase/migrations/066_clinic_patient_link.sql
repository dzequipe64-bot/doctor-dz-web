-- Phase 9a: link a clinic patient file to the patient's own Doctor DZ account.
-- The clinic asks with the account code, the patient accepts or refuses, and may withdraw at any time.
-- Once active, the patient sees their appointments and is notified of changes. No medical data is shared.

create table public.clinic_patient_links (
  patient_id uuid primary key references public.clinic_patients(id) on delete cascade,
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  account_user_id text not null references public.profiles(user_id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'active', 'declined', 'revoked', 'removed')),
  requested_by text not null,
  requested_at timestamptz not null default now(),
  decided_at timestamptz
);
-- One live link per account and clinic.
create unique index clinic_patient_links_live_idx on public.clinic_patient_links (facility_id, account_user_id)
  where status in ('pending', 'active');
create index clinic_patient_links_account_idx on public.clinic_patient_links (account_user_id);
alter table public.clinic_patient_links enable row level security;
revoke all on public.clinic_patient_links from public, anon, authenticated;
grant all on public.clinic_patient_links to service_role;

-- Automatic notices must not consume the daily quota of notices written by staff.
alter table public.account_notices add column kind text not null default 'manual' check (kind in ('manual', 'system'));
do $$
declare
  definition text := pg_catalog.pg_get_functiondef('public.facility_send_notice(text,text,text,text)'::regprocedure);
  marker constant text := 'created_at > now() - interval ''24 hours''';
begin
  if position(marker in definition) = 0 then
    raise exception 'facility_send_notice no longer has the expected daily count';
  end if;
  execute replace(definition, marker, 'kind = ''manual'' and ' || marker);
end;
$$;

create or replace function public.clinic_patient_link(p_actor_id text, p_patient_id uuid, p_action text, p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.clinic_care_context(p_actor_id);
  clinic_id uuid := (context->>'facility_id')::uuid;
  code text := upper(trim(coalesce(p_code, '')));
  account_id text;
  clinic_name text;
  link public.clinic_patient_links%rowtype;
begin
  if not (context->>'front_desk')::boolean then
    raise exception using errcode = '42501', message = 'Only the front desk links patient accounts';
  end if;
  if not exists (select 1 from public.clinic_patients where id = p_patient_id and facility_id = clinic_id) then
    raise exception using errcode = 'P0002', message = 'Patient not found';
  end if;

  if p_action = 'request' then
    if not (context->>'has_access')::boolean then
      raise exception using errcode = 'P0001', message = 'Trial or subscription is not active';
    end if;
    if code !~ '^DZ-[A-F0-9]{12}$' then
      raise exception using errcode = '22023', message = 'Invalid account code';
    end if;
    select user_id into account_id from public.profiles
    where patient_code = code and category::text = 'patient' and status = 'ready';
    if not found then raise exception using errcode = 'CL006', message = 'No patient account has this code'; end if;
    perform 1 from public.healthcare_facilities where id = clinic_id for update;
    if exists (select 1 from public.clinic_patient_links l
      where l.patient_id = p_patient_id and l.status in ('pending', 'active')) then
      raise exception using errcode = '23505', message = 'This file is already linked';
    end if;
    -- A refusal or withdrawal is respected for a week.
    if exists (select 1 from public.clinic_patient_links l
      where l.facility_id = clinic_id and l.account_user_id = account_id
        and l.status in ('declined', 'revoked') and l.decided_at > now() - interval '7 days') then
      raise exception using errcode = 'CL005', message = 'The patient refused recently';
    end if;
    if (select count(*) from public.facility_audit_logs f
      where f.facility_id = clinic_id and f.action = 'patient.link_requested'
        and f.created_at > now() - interval '24 hours') >= 20 then
      raise exception using errcode = '54000', message = 'Daily link request limit reached';
    end if;
    insert into public.clinic_patient_links (patient_id, facility_id, account_user_id, requested_by)
    values (p_patient_id, clinic_id, account_id, p_actor_id)
    on conflict (patient_id) do update set account_user_id = excluded.account_user_id, status = 'pending',
      requested_by = excluded.requested_by, requested_at = now(), decided_at = null;
    select coalesce(nullif(commercial_name, ''), official_name) into clinic_name
    from public.healthcare_facilities where id = clinic_id;
    insert into public.account_notices (recipient_id, sender_facility_id, sender_name, title, message, kind)
    values (account_id, clinic_id, clinic_name, 'طلب ربط حسابك بعيادة',
      'تطلب العيادة ربط حسابك بملفك لديها لتصلك مواعيدك. وافق أو ارفض من صفحة «حسابي».', 'system');
    insert into public.facility_audit_logs (facility_id, actor_id, action, note)
    values (clinic_id, p_actor_id, 'patient.link_requested', p_patient_id::text);
  elsif p_action = 'remove' then
    update public.clinic_patient_links set status = 'removed', decided_at = now()
    where patient_id = p_patient_id and facility_id = clinic_id and status in ('pending', 'active');
    if found then
      insert into public.facility_audit_logs (facility_id, actor_id, action, note)
      values (clinic_id, p_actor_id, 'patient.link_removed', p_patient_id::text);
    end if;
  elsif p_action is distinct from 'status' then
    raise exception using errcode = '22023', message = 'Invalid action';
  end if;

  select * into link from public.clinic_patient_links where patient_id = p_patient_id and facility_id = clinic_id;
  return jsonb_build_object('status', coalesce(link.status, 'none'),
    'requested_at', link.requested_at, 'decided_at', link.decided_at);
end;
$$;

create or replace function public.get_my_clinic_links()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', l.patient_id, 'status', l.status, 'requested_at', l.requested_at,
    'clinic', coalesce(nullif(f.commercial_name, ''), f.official_name), 'wilaya', f.wilaya,
    'appointments', case when l.status = 'active' then coalesce((
      select jsonb_agg(jsonb_build_object('starts_at', a.starts_at, 'status', a.status, 'doctor', d.full_name)
        order by a.starts_at desc)
      from public.clinic_appointments a join public.profiles d on d.user_id = a.doctor_user_id
      where a.patient_id = l.patient_id and a.starts_at > now() - interval '90 days'
    ), '[]'::jsonb) else '[]'::jsonb end
  ) order by l.requested_at desc), '[]'::jsonb)
  from public.clinic_patient_links l
  join public.healthcare_facilities f on f.id = l.facility_id
  join public.profiles me on me.user_id = l.account_user_id and me.status = 'ready'
  where l.account_user_id = auth.jwt() ->> 'sub' and l.status in ('pending', 'active');
$$;

-- Accept a pending request, or refuse / withdraw it.
create or replace function public.respond_my_clinic_link(p_link_id uuid, p_accept boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  link public.clinic_patient_links%rowtype;
begin
  select l.* into link from public.clinic_patient_links l
  join public.profiles me on me.user_id = l.account_user_id and me.status = 'ready'
  where l.patient_id = p_link_id and l.account_user_id = auth.jwt() ->> 'sub' and l.status in ('pending', 'active')
  for update of l;
  if not found or p_accept is null or (p_accept and link.status <> 'pending') then
    raise exception using errcode = 'P0002', message = 'Request not found';
  end if;
  update public.clinic_patient_links set decided_at = now(),
    status = case when p_accept then 'active' when link.status = 'pending' then 'declined' else 'revoked' end
  where patient_id = p_link_id;
  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values (link.facility_id, link.account_user_id,
    case when p_accept then 'patient.link_accepted' else 'patient.link_refused' end, p_link_id::text);
end;
$$;

-- One notice to the linked account when an upcoming appointment is booked, moved, confirmed or canceled.
create or replace function public.clinic_notify_linked_patient(p_patient_id uuid, p_title text, p_starts_at timestamptz)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.account_notices (recipient_id, sender_facility_id, sender_name, title, message, kind)
  select l.account_user_id, f.id, coalesce(nullif(f.commercial_name, ''), f.official_name), p_title,
    'الموعد: ' || to_char(p_starts_at at time zone 'Africa/Algiers', 'YYYY-MM-DD HH24:MI') || '.', 'system'
  from public.clinic_patient_links l
  join public.healthcare_facilities f on f.id = l.facility_id
  join public.profiles p on p.user_id = l.account_user_id and p.status = 'ready'
  where l.patient_id = p_patient_id and l.status = 'active' and p_title is not null and p_starts_at > now();
$$;

create or replace function public.notify_clinic_appointment_patient()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform public.clinic_notify_linked_patient(new.patient_id, 'موعد جديد', new.starts_at);
  elsif new.patient_id <> old.patient_id then
    perform public.clinic_notify_linked_patient(old.patient_id, 'أُلغي موعدك', old.starts_at);
    perform public.clinic_notify_linked_patient(new.patient_id, 'موعد جديد', new.starts_at);
  else
    perform public.clinic_notify_linked_patient(new.patient_id, case
      when new.status = 'canceled' and old.status <> 'canceled' then 'أُلغي موعدك'
      when new.starts_at <> old.starts_at or new.member_id <> old.member_id then 'تغيّر موعدك'
      when new.status = 'confirmed' and old.status <> 'confirmed' then 'تأكّد موعدك'
    end, new.starts_at);
  end if;
  return new;
end;
$$;
drop trigger if exists clinic_appointments_notify_patient on public.clinic_appointments;
create trigger clinic_appointments_notify_patient after insert or update on public.clinic_appointments
  for each row execute function public.notify_clinic_appointment_patient();

revoke all on function public.clinic_patient_link(text, uuid, text, text), public.get_my_clinic_links(),
  public.respond_my_clinic_link(uuid, boolean), public.notify_clinic_appointment_patient(),
  public.clinic_notify_linked_patient(uuid, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.clinic_patient_link(text, uuid, text, text) to service_role;
grant execute on function public.get_my_clinic_links(), public.respond_my_clinic_link(uuid, boolean) to authenticated;
