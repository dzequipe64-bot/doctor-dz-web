-- Phase 9b: lab and radiology requests from a clinic consultation to a registered provider.
-- The provider sees nothing until the patient approves that request. Results come back as a text report.

create table public.clinic_exam_requests (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  consultation_id uuid not null references public.clinic_consultations(id) on delete cascade,
  patient_id uuid not null references public.clinic_patients(id) on delete cascade,
  account_user_id text not null references public.profiles(user_id) on delete cascade,
  doctor_user_id text not null references public.profiles(user_id) on delete cascade,
  provider_user_id text not null references public.profiles(user_id) on delete cascade,
  kind text not null check (kind in ('lab', 'radiology')),
  items text not null check (length(items) between 2 and 1500),
  note text not null default '' check (length(note) <= 1000),
  priority text not null default 'normal' check (priority in ('normal', 'urgent')),
  status text not null default 'pending_patient'
    check (status in ('pending_patient', 'requested', 'accepted', 'completed', 'rejected', 'declined', 'canceled')),
  report text not null default '' check (length(report) <= 6000),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  completed_at timestamptz
);
create index clinic_exam_requests_consultation_idx on public.clinic_exam_requests (consultation_id, created_at desc);
create index clinic_exam_requests_provider_idx on public.clinic_exam_requests (provider_user_id, status, created_at desc);
create index clinic_exam_requests_account_idx on public.clinic_exam_requests (account_user_id, created_at desc);
alter table public.clinic_exam_requests enable row level security;
revoke all on public.clinic_exam_requests from public, anon, authenticated;
grant all on public.clinic_exam_requests to service_role;

-- Clinic side: list (whoever may read the consultation), create and cancel (its doctor only).
create or replace function public.clinic_exam_requests_action(p_actor_id text, p_consultation_id uuid, p_action text, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  context jsonb := public.clinic_care_context(p_actor_id);
  clinic_id uuid := (context->>'facility_id')::uuid;
  consultation public.clinic_consultations%rowtype;
  account_id text;
  clinic_name text;
  wanted_kind text := p_data->>'kind';
  provider text := p_data->>'provider';
  request_id uuid;
begin
  -- Raises unless the actor may read this consultation.
  perform public.clinic_get_consultation(p_actor_id, p_consultation_id);
  select * into consultation from public.clinic_consultations where id = p_consultation_id and facility_id = clinic_id;
  select l.account_user_id into account_id from public.clinic_patient_links l
  join public.profiles p on p.user_id = l.account_user_id and p.status = 'ready'
  where l.patient_id = consultation.patient_id and l.facility_id = clinic_id and l.status = 'active';

  if p_action in ('create', 'cancel') then
    if consultation.doctor_user_id <> p_actor_id or context->>'own_member' is null then
      raise exception using errcode = '42501', message = 'Only the treating doctor sends requests';
    end if;
    if not (context->>'has_access')::boolean then
      raise exception using errcode = 'P0001', message = 'Trial or subscription is not active';
    end if;
  end if;

  if p_action = 'create' then
    if account_id is null then
      raise exception using errcode = 'CL007', message = 'The patient account is not linked';
    end if;
    if wanted_kind is null or wanted_kind not in ('lab', 'radiology') or not exists (
      select 1 from public.profiles p where p.user_id = provider and p.category::text = wanted_kind
        and p.status = 'ready' and p.directory_visible) then
      raise exception using errcode = '22023', message = 'Unknown provider';
    end if;
    perform 1 from public.healthcare_facilities where id = clinic_id for update;
    if (select count(*) from public.clinic_exam_requests r
      where r.facility_id = clinic_id and r.created_at > now() - interval '24 hours') >= 50 then
      raise exception using errcode = '54000', message = 'Daily request limit reached';
    end if;
    insert into public.clinic_exam_requests (facility_id, consultation_id, patient_id, account_user_id,
      doctor_user_id, provider_user_id, kind, items, note, priority)
    values (clinic_id, consultation.id, consultation.patient_id, account_id, p_actor_id, provider, wanted_kind,
      trim(coalesce(p_data->>'items', '')), trim(coalesce(p_data->>'note', '')), coalesce(p_data->>'priority', 'normal'))
    returning id into request_id;
    select coalesce(nullif(commercial_name, ''), official_name) into clinic_name
    from public.healthcare_facilities where id = clinic_id;
    insert into public.account_notices (recipient_id, sender_facility_id, sender_name, title, message, kind)
    values (account_id, clinic_id, clinic_name, 'طلب فحص بانتظار موافقتك',
      'أعدّ طبيبك طلب فحص. راجعه في صفحة «حسابي» ووافق على إرساله أو ارفض.', 'system');
    insert into public.facility_audit_logs (facility_id, actor_id, action, note)
    values (clinic_id, p_actor_id, 'exam.requested', request_id::text);
  elsif p_action = 'cancel' then
    update public.clinic_exam_requests set status = 'canceled', decided_at = now()
    where id = (p_data->>'id')::uuid and consultation_id = consultation.id and status in ('pending_patient', 'requested');
    if not found then raise exception using errcode = 'P0002', message = 'Request not found'; end if;
    insert into public.facility_audit_logs (facility_id, actor_id, action, note)
    values (clinic_id, p_actor_id, 'exam.canceled', p_data->>'id');
  elsif p_action is distinct from 'list' then
    raise exception using errcode = '22023', message = 'Invalid action';
  end if;

  return jsonb_build_object(
    'linked', account_id is not null,
    'can_send', consultation.doctor_user_id = p_actor_id and context->>'own_member' is not null
      and (context->>'has_access')::boolean,
    'providers', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.user_id, 'kind', p.category::text, 'name', p.full_name, 'wilaya', p.wilaya)
        order by p.wilaya, p.full_name)
      from public.profiles p
      where p.category::text in ('lab', 'radiology') and p.status = 'ready' and p.directory_visible
    ), '[]'::jsonb),
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'items', r.items, 'priority', r.priority,
        'status', r.status, 'report', r.report, 'provider', p.full_name, 'created_at', r.created_at)
        order by r.created_at desc)
      from public.clinic_exam_requests r join public.profiles p on p.user_id = r.provider_user_id
      where r.consultation_id = consultation.id
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.get_my_clinic_exam_requests()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(row_data order by created desc), '[]'::jsonb)
  from (
    select r.created_at as created, jsonb_build_object('id', r.id, 'kind', r.kind, 'items', r.items,
      'status', r.status, 'report', case when r.status = 'completed' then r.report else '' end,
      'clinic', coalesce(nullif(f.commercial_name, ''), f.official_name),
      'doctor', d.full_name, 'provider', p.full_name, 'created_at', r.created_at) as row_data
    from public.clinic_exam_requests r
    join public.healthcare_facilities f on f.id = r.facility_id
    join public.profiles d on d.user_id = r.doctor_user_id
    join public.profiles p on p.user_id = r.provider_user_id
    join public.profiles me on me.user_id = r.account_user_id and me.status = 'ready'
    where r.account_user_id = auth.jwt() ->> 'sub' and r.status <> 'canceled'
    order by r.created_at desc
    limit 30
  ) rows;
$$;

-- The patient sends the request on, refuses it, or withdraws it before the provider accepts.
create or replace function public.respond_my_clinic_exam_request(p_id uuid, p_accept boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  item public.clinic_exam_requests%rowtype;
  clinic_name text;
begin
  select r.* into item from public.clinic_exam_requests r
  join public.profiles me on me.user_id = r.account_user_id and me.status = 'ready'
  where r.id = p_id and r.account_user_id = auth.jwt() ->> 'sub' and r.status in ('pending_patient', 'requested')
  for update of r;
  if not found or p_accept is null or (p_accept and item.status <> 'pending_patient') then
    raise exception using errcode = 'P0002', message = 'Request not found';
  end if;
  if p_accept and not exists (select 1 from public.clinic_patient_links l
    where l.patient_id = item.patient_id and l.account_user_id = item.account_user_id and l.status = 'active') then
    raise exception using errcode = 'P0002', message = 'The clinic link is no longer active';
  end if;
  update public.clinic_exam_requests set decided_at = now(),
    status = case when p_accept then 'requested' else 'declined' end
  where id = item.id;
  select coalesce(nullif(commercial_name, ''), official_name) into clinic_name
  from public.healthcare_facilities where id = item.facility_id;
  if p_accept then
    insert into public.account_notices (recipient_id, sender_facility_id, sender_name, title, message, kind)
    values (item.provider_user_id, item.facility_id, clinic_name, 'طلب فحص جديد من عيادة',
      'وافق المريض على إرسال طلب فحص إليكم. تجدونه في فضائكم المهني.', 'system');
  else
    insert into public.facility_notifications (recipient_id, facility_id, title, message, event_key)
    values (item.doctor_user_id, item.facility_id, 'رفض المريض طلب فحص', 'راجع الاستشارة لمعرفة التفاصيل.',
      'exam-declined:' || item.id)
    on conflict (recipient_id, event_key) do nothing;
  end if;
  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values (item.facility_id, item.account_user_id,
    case when p_accept then 'exam.approved_by_patient' else 'exam.declined_by_patient' end, item.id::text);
end;
$$;

-- Provider side: only requests the patient approved, addressed to this account.
create or replace function public.get_my_clinic_exam_orders()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(row_data order by created desc), '[]'::jsonb)
  from (
    select r.created_at as created, jsonb_build_object('id', r.id, 'items', r.items, 'note', r.note,
      'priority', r.priority, 'status', r.status, 'report', r.report, 'patient', p.full_name,
      'patient_code', p.patient_code, 'clinic', coalesce(nullif(f.commercial_name, ''), f.official_name),
      'doctor', d.full_name, 'created_at', r.created_at) as row_data
    from public.clinic_exam_requests r
    join public.healthcare_facilities f on f.id = r.facility_id
    join public.profiles p on p.user_id = r.account_user_id
    join public.profiles d on d.user_id = r.doctor_user_id
    join public.profiles me on me.user_id = r.provider_user_id and me.status = 'ready' and me.category::text = r.kind
    where r.provider_user_id = auth.jwt() ->> 'sub'
      and (r.status in ('requested', 'accepted')
        or (r.status = 'completed' and r.completed_at > now() - interval '30 days'))
    order by r.created_at desc
    limit 100
  ) rows;
$$;

create or replace function public.respond_my_clinic_exam_order(p_id uuid, p_action text, p_report text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  item public.clinic_exam_requests%rowtype;
  body text := trim(coalesce(p_report, ''));
  next_status text := case p_action when 'accept' then 'accepted' when 'reject' then 'rejected' when 'complete' then 'completed' end;
begin
  select r.* into item from public.clinic_exam_requests r
  join public.profiles me on me.user_id = r.provider_user_id and me.status = 'ready' and me.category::text = r.kind
  where r.id = p_id and r.provider_user_id = auth.jwt() ->> 'sub' and r.status in ('requested', 'accepted')
  for update of r;
  if not found then
    raise exception using errcode = 'P0002', message = 'Request not found';
  end if;
  if next_status is null or (next_status = 'accepted' and item.status <> 'requested')
    or (next_status = 'completed' and length(body) not between 2 and 6000) then
    raise exception using errcode = '22023', message = 'Invalid update';
  end if;
  update public.clinic_exam_requests set status = next_status,
    report = case when next_status = 'completed' then body else report end,
    completed_at = case when next_status = 'completed' then now() end
  where id = item.id;
  if next_status in ('completed', 'rejected') then
    insert into public.facility_notifications (recipient_id, facility_id, title, message, event_key)
    values (item.doctor_user_id, item.facility_id,
      case when next_status = 'completed' then 'وصلت نتيجة فحص' else 'تعذر تنفيذ طلب فحص' end,
      'راجع الاستشارة لمعرفة التفاصيل.', 'exam-' || next_status || ':' || item.id)
    on conflict (recipient_id, event_key) do nothing;
  end if;
  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values (item.facility_id, item.provider_user_id, 'exam.' || next_status, item.id::text);
end;
$$;

revoke all on function public.clinic_exam_requests_action(text, uuid, text, jsonb), public.get_my_clinic_exam_requests(),
  public.respond_my_clinic_exam_request(uuid, boolean), public.get_my_clinic_exam_orders(),
  public.respond_my_clinic_exam_order(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.clinic_exam_requests_action(text, uuid, text, jsonb) to service_role;
grant execute on function public.get_my_clinic_exam_requests(), public.respond_my_clinic_exam_request(uuid, boolean),
  public.get_my_clinic_exam_orders(), public.respond_my_clinic_exam_order(uuid, text, text) to authenticated;
