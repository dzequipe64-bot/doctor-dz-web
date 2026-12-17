-- Phase 10: public clinic page and appointment requests from registered patients.
-- A request is the patient's consent: accepting it links their account to their file in that clinic.

create table public.clinic_booking_requests (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  account_user_id text not null references public.profiles(user_id) on delete cascade,
  preferred_date date not null,
  period text not null default 'any' check (period in ('any', 'morning', 'afternoon')),
  department text not null default '' check (length(department) <= 100),
  phone text not null check (length(phone) between 8 and 32),
  reason text not null default '' check (length(reason) <= 300),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'canceled')),
  answer text not null default '' check (length(answer) <= 300),
  appointment_id uuid references public.clinic_appointments(id) on delete set null,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create unique index clinic_booking_requests_one_pending_idx
  on public.clinic_booking_requests (facility_id, account_user_id) where status = 'pending';
create index clinic_booking_requests_account_idx on public.clinic_booking_requests (account_user_id, created_at desc);
alter table public.clinic_booking_requests enable row level security;
revoke all on public.clinic_booking_requests from public, anon, authenticated;
grant all on public.clinic_booking_requests to service_role;

-- Active department names of a clinic that is currently published. No staff or patient data.
create or replace function public.get_public_clinic_departments(p_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(d.name order by d.name), '[]'::jsonb)
  from public.clinic_departments d
  join public.public_facility_directory f on f.id = d.facility_id and f.category = 'clinic'
  where d.facility_id = p_id and d.status = 'active';
$$;

create or replace function public.create_my_clinic_booking(p_facility_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  account text := auth.jwt() ->> 'sub';
  wanted date := nullif(p_data->>'date', '')::date;
  today date := (now() at time zone 'Africa/Algiers')::date;
  number text := trim(coalesce(p_data->>'phone', ''));
  request_id uuid;
begin
  perform 1 from public.profiles where user_id = account and category::text = 'patient' and status = 'ready' for update;
  if not found then
    raise exception using errcode = '42501', message = 'Only a patient account can request appointments';
  end if;
  if not exists (select 1 from public.public_facility_directory f where f.id = p_facility_id and f.category = 'clinic') then
    raise exception using errcode = 'P0002', message = 'Clinic not found';
  end if;
  if wanted is null or wanted < today or wanted > today + 90 or number !~ '^\+?[0-9 ]{8,30}$' then
    raise exception using errcode = '22023', message = 'Invalid request';
  end if;
  if (select count(*) from public.clinic_booking_requests where account_user_id = account and status = 'pending') >= 5
    or (select count(*) from public.clinic_booking_requests
        where account_user_id = account and created_at > now() - interval '24 hours') >= 10 then
    raise exception using errcode = '54000', message = 'Request limit reached';
  end if;
  insert into public.clinic_booking_requests (facility_id, account_user_id, preferred_date, period, department, phone, reason)
  values (p_facility_id, account, wanted, coalesce(p_data->>'period', 'any'),
    trim(coalesce(p_data->>'department', '')), number, trim(coalesce(p_data->>'reason', '')))
  returning id into request_id;
  insert into public.facility_notifications (recipient_id, facility_id, title, message, event_key)
  select staff.user_id, p_facility_id, 'طلب موعد جديد', 'راجع طلبات المواعيد في صفحة المواعيد.', 'booking:' || request_id
  from (
    select owner_id as user_id from public.healthcare_facilities where id = p_facility_id
    union
    select m.user_id from public.facility_members m
    where m.facility_id = p_facility_id and m.role = 'medical_secretary' and m.status = 'active'
  ) staff
  on conflict (recipient_id, event_key) do nothing;
  return request_id;
end;
$$;

create or replace function public.get_my_clinic_bookings()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(row_data order by created desc), '[]'::jsonb)
  from (
    select r.created_at as created, jsonb_build_object('id', r.id,
      'clinic', coalesce(nullif(f.commercial_name, ''), f.official_name), 'date', r.preferred_date,
      'period', r.period, 'status', r.status, 'answer', r.answer) as row_data
    from public.clinic_booking_requests r
    join public.healthcare_facilities f on f.id = r.facility_id
    where r.account_user_id = auth.jwt() ->> 'sub' and r.status <> 'canceled'
    order by r.created_at desc
    limit 20
  ) rows;
$$;

create or replace function public.cancel_my_clinic_booking(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.clinic_booking_requests set status = 'canceled', decided_at = now()
  where id = p_id and account_user_id = auth.jwt() ->> 'sub' and status = 'pending';
  if not found then raise exception using errcode = 'P0002', message = 'Request not found'; end if;
end;
$$;

-- Front desk: list pending requests, accept one into an appointment, or decline it.
create or replace function public.clinic_booking_action(p_actor_id text, p_action text, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.clinic_care_context(p_actor_id);
  clinic_id uuid := (context->>'facility_id')::uuid;
  item public.clinic_booking_requests%rowtype;
  file_id uuid;
  visit_id uuid;
  person text;
  clinic_name text;
begin
  if not (context->>'front_desk')::boolean then
    if p_action = 'list' then return jsonb_build_object('front_desk', false, 'requests', '[]'::jsonb, 'doctors', '[]'::jsonb); end if;
    raise exception using errcode = '42501', message = 'Only the front desk handles requests';
  end if;

  if p_action in ('accept', 'decline') then
    if not (context->>'has_access')::boolean then
      raise exception using errcode = 'P0001', message = 'Trial or subscription is not active';
    end if;
    perform 1 from public.healthcare_facilities where id = clinic_id for update;
    select * into item from public.clinic_booking_requests
    where id = (p_data->>'id')::uuid and facility_id = clinic_id and status = 'pending' for update;
    if not found then raise exception using errcode = 'P0002', message = 'Request not found'; end if;
    select coalesce(nullif(commercial_name, ''), official_name) into clinic_name
    from public.healthcare_facilities where id = clinic_id;
  end if;

  if p_action = 'accept' then
    select full_name into person from public.profiles where user_id = item.account_user_id and status = 'ready';
    if not found then raise exception using errcode = 'P0002', message = 'Account is not active'; end if;
    -- A file already linked (or awaiting the patient) wins over the one chosen by the front desk.
    select patient_id into file_id from public.clinic_patient_links
    where facility_id = clinic_id and account_user_id = item.account_user_id and status in ('pending', 'active');
    if file_id is null then
      file_id := nullif(p_data->>'patient_id', '')::uuid;
      if file_id is null then
        insert into public.clinic_patients (facility_id, file_number, full_name, phone)
        values (clinic_id,
          (select coalesce(max(file_number), 0) + 1 from public.clinic_patients where facility_id = clinic_id),
          case when length(trim(coalesce(person, ''))) >= 3 then left(trim(person), 120) else 'مريض ' || item.phone end,
          item.phone)
        returning id into file_id;
      elsif not exists (select 1 from public.clinic_patients where id = file_id and facility_id = clinic_id) then
        raise exception using errcode = 'P0002', message = 'Patient not found';
      elsif exists (select 1 from public.clinic_patient_links where patient_id = file_id and status in ('pending', 'active')) then
        raise exception using errcode = '23505', message = 'This file is linked to another account';
      end if;
    end if;
    insert into public.clinic_patient_links (patient_id, facility_id, account_user_id, status, requested_by, decided_at)
    values (file_id, clinic_id, item.account_user_id, 'active', p_actor_id, now())
    on conflict (patient_id) do update set account_user_id = excluded.account_user_id, status = 'active', decided_at = now();
    -- Applies the working-hours and overlap rules, and notifies the now linked patient.
    visit_id := public.clinic_save_appointment(p_actor_id, null, file_id, (p_data->>'member_id')::uuid,
      (p_data->>'date')::date, (p_data->>'time')::time, item.reason);
    update public.clinic_booking_requests set status = 'accepted', appointment_id = visit_id, decided_at = now()
    where id = item.id;
  elsif p_action = 'decline' then
    update public.clinic_booking_requests set status = 'declined', answer = trim(coalesce(p_data->>'answer', '')), decided_at = now()
    where id = item.id;
    insert into public.account_notices (recipient_id, sender_facility_id, sender_name, title, message, kind)
    values (item.account_user_id, clinic_id, clinic_name, 'تعذر تلبية طلب موعدك',
      case when length(trim(coalesce(p_data->>'answer', ''))) >= 3 then trim(p_data->>'answer')
        else 'يمكنك إرسال طلب بتاريخ آخر.' end, 'system');
  elsif p_action is distinct from 'list' then
    raise exception using errcode = '22023', message = 'Invalid action';
  end if;

  if p_action <> 'list' then
    insert into public.facility_audit_logs (facility_id, actor_id, action, note)
    values (clinic_id, p_actor_id, 'booking.' || p_action, item.id::text);
  end if;

  return jsonb_build_object(
    'front_desk', true,
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'name', p.full_name, 'phone', r.phone, 'date', r.preferred_date,
        'period', r.period, 'department', r.department, 'reason', r.reason,
        'matches', coalesce((
          select jsonb_agg(jsonb_build_object('id', c.id, 'label', c.file_number || ' · ' || c.full_name))
          from public.clinic_patients c
          where c.facility_id = clinic_id and regexp_replace(c.phone, '\D', '', 'g') = regexp_replace(r.phone, '\D', '', 'g')
        ), '[]'::jsonb)) order by r.preferred_date, r.created_at)
      from public.clinic_booking_requests r
      join public.profiles p on p.user_id = r.account_user_id and p.status = 'ready'
      where r.facility_id = clinic_id and r.status = 'pending'
    ), '[]'::jsonb),
    'doctors', coalesce((
      select jsonb_agg(jsonb_build_object('member_id', m.id, 'name', d.full_name) order by d.full_name)
      from public.facility_members m join public.profiles d on d.user_id = m.user_id
      where m.facility_id = clinic_id and m.role = 'doctor' and m.status = 'active'
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_public_clinic_departments(uuid), public.create_my_clinic_booking(uuid, jsonb),
  public.get_my_clinic_bookings(), public.cancel_my_clinic_booking(uuid), public.clinic_booking_action(text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.get_public_clinic_departments(uuid) to anon, authenticated;
grant execute on function public.create_my_clinic_booking(uuid, jsonb), public.get_my_clinic_bookings(),
  public.cancel_my_clinic_booking(uuid) to authenticated;
grant execute on function public.clinic_booking_action(text, text, jsonb) to service_role;
