-- Phase 10b: account codes for every category, facility -> registered-account notices,
-- and facility review decisions in the global admin audit log.

-- 1. Account codes. Patients keep DZ-..., doctor/lab/pharmacy keep DZL-...; the rest get their own prefix.
create or replace function public.assign_profile_codes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.category = 'patient' and new.patient_code is null then
    new.patient_code := 'DZ-' || upper(substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 12));
  end if;
  if new.professional_code is null then
    new.professional_code := case new.category::text
      when 'doctor' then 'DZL-' when 'lab' then 'DZL-' when 'pharmacy' then 'DZL-'
      when 'radiology' then 'DZR-' when 'clinic' then 'DZC-' when 'hospital' then 'DZH-'
      else null end;
    if new.professional_code is not null then
      new.professional_code := new.professional_code || upper(substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 12));
    end if;
  end if;
  return new;
end;
$$;

update public.profiles
set professional_code = case category::text when 'radiology' then 'DZR-' when 'clinic' then 'DZC-' else 'DZH-' end
    || upper(substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 12))
where category::text in ('radiology', 'clinic', 'hospital') and professional_code is null;

-- 2. Notices from a facility to a registered account.
create table public.account_notices (
  id uuid primary key default gen_random_uuid(),
  recipient_id text not null references public.profiles(user_id) on delete cascade,
  sender_facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  sender_name text not null check (length(sender_name) between 1 and 200),
  title text not null check (length(title) between 3 and 120),
  message text not null check (length(message) between 3 and 500),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index account_notices_recipient_idx on public.account_notices (recipient_id, created_at desc);
create index account_notices_sender_day_idx on public.account_notices (sender_facility_id, created_at desc);
alter table public.account_notices enable row level security;
revoke all on public.account_notices from public, anon, authenticated;
grant all on public.account_notices to service_role;

-- 'notice.send' joins the permission matrix.
create or replace function public.facility_role_permissions(p_role text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case p_role
    when 'general_director' then array['portal.view', 'profile.edit', 'services.edit', 'staff.manage', 'billing.view', 'notice.send']
    when 'administrator' then array['portal.view', 'profile.edit', 'services.edit', 'staff.manage', 'notice.send']
    when 'technical_director' then array['portal.view', 'profile.edit', 'services.edit', 'notice.send']
    when 'department_head' then array['portal.view', 'services.edit']
    when 'medical_secretary' then array['portal.view', 'profile.edit', 'notice.send']
    when 'accountant' then array['portal.view', 'billing.view']
    else array['portal.view']
  end;
$$;

create or replace function public.facility_resolve_actor(p_user_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  owned public.healthcare_facilities%rowtype;
  member record;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Facility access requires the service role';
  end if;
  select * into owned from public.healthcare_facilities where owner_id = p_user_id;
  if found then
    return jsonb_build_object(
      'is_owner', true, 'owner_id', owned.owner_id, 'facility_id', owned.id,
      'facility_type', owned.facility_type, 'role', 'institution_owner',
      'permissions', to_jsonb(array['portal.view', 'profile.edit', 'services.edit', 'staff.manage', 'billing.view', 'notice.send'])
    );
  end if;
  select m.role, f.id, f.owner_id, f.facility_type, f.verification_status, f.access_status into member
  from public.facility_members m
  join public.healthcare_facilities f on f.id = m.facility_id
  join public.profiles p on p.user_id = m.user_id
  where m.user_id = p_user_id and m.status = 'active' and p.status <> 'blocked'
  order by m.created_at limit 1;
  if not found or member.verification_status <> 'APPROVED' or member.access_status <> 'ACTIVE' then
    return null;
  end if;
  return jsonb_build_object(
    'is_owner', false, 'owner_id', member.owner_id, 'facility_id', member.id,
    'facility_type', member.facility_type, 'role', member.role,
    'permissions', to_jsonb(public.facility_role_permissions(member.role))
  );
end;
$$;

create or replace function public.facility_send_notice(p_actor_id text, p_recipient_code text, p_title text, p_message text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor jsonb := public.facility_resolve_actor(p_actor_id);
  code text := upper(trim(coalesce(p_recipient_code, '')));
  recipient public.profiles%rowtype;
  sender public.healthcare_facilities%rowtype;
  sent_today integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Facility access requires the service role';
  end if;
  if actor is null or not (actor->'permissions') ? 'notice.send' then
    raise exception using errcode = '42501', message = 'Sending notices is not permitted';
  end if;
  if length(trim(coalesce(p_title, ''))) not between 3 and 120 or length(trim(coalesce(p_message, ''))) not between 3 and 500
     or code !~ '^(DZ|DZL|DZR|DZC|DZH)-[A-F0-9]{12}$' then
    raise exception using errcode = '22023', message = 'Invalid notice';
  end if;
  select * into sender from public.healthcare_facilities where id = (actor->>'facility_id')::uuid;
  select count(*) into sent_today from public.account_notices
  where sender_facility_id = sender.id and created_at > now() - interval '24 hours';
  if sent_today >= 20 then
    raise exception using errcode = '54000', message = 'Daily notice limit reached';
  end if;
  -- The recipient must be a registered, active account that is not the sender itself.
  select * into recipient from public.profiles
  where (patient_code = code or professional_code = code) and status = 'ready'
    and user_id <> sender.owner_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Recipient is not registered';
  end if;
  insert into public.account_notices (recipient_id, sender_facility_id, sender_name, title, message)
  values (recipient.user_id, sender.id,
          coalesce(nullif(sender.commercial_name, ''), sender.official_name), trim(p_title), trim(p_message));
  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values (sender.id, p_actor_id, 'notice.sent', left(code, 20));
  return jsonb_build_object('ok', true, 'recipient_category', recipient.category::text);
end;
$$;

create or replace function public.get_my_account_notices()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'unread', (select count(*) from public.account_notices where recipient_id = auth.jwt() ->> 'sub' and read_at is null),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object('id', n.id, 'sender', n.sender_name, 'title', n.title,
        'message', n.message, 'created_at', n.created_at, 'read', n.read_at is not null) order by n.created_at desc)
      from (select * from public.account_notices where recipient_id = auth.jwt() ->> 'sub'
            order by created_at desc limit 30) n
    ), '[]'::jsonb)
  );
$$;

create or replace function public.mark_my_account_notices_read()
returns void
language sql
security definer
set search_path = ''
as $$
  update public.account_notices set read_at = now()
  where recipient_id = auth.jwt() ->> 'sub' and read_at is null;
$$;

revoke all on function public.facility_role_permissions(text) from public, anon, authenticated;
revoke all on function public.facility_resolve_actor(text) from public, anon, authenticated;
revoke all on function public.facility_send_notice(text, text, text, text) from public, anon, authenticated;
revoke all on function public.get_my_account_notices() from public, anon, authenticated;
revoke all on function public.mark_my_account_notices_read() from public, anon, authenticated;
grant execute on function public.facility_role_permissions(text) to service_role;
grant execute on function public.facility_resolve_actor(text) to service_role;
grant execute on function public.facility_send_notice(text, text, text, text) to service_role;
grant execute on function public.get_my_account_notices() to authenticated;
grant execute on function public.mark_my_account_notices_read() to authenticated;

-- 3. Facility review decisions in the global admin audit log.
-- 'account.erased' is written by erase_account_personal_data but was missing from the allowed list.
alter table public.admin_audit_log drop constraint admin_audit_log_action_check;
alter table public.admin_audit_log add constraint admin_audit_log_action_check check (action in (
  'verification.approved', 'verification.rejected', 'user.blocked', 'user.unblocked',
  'admin.role.granted', 'admin.role.revoked',
  'plan.created', 'plan.updated', 'subscription.canceled', 'subscription.manually_granted',
  'refund.recorded',
  'content.created', 'content.updated', 'content.deleted', 'directory.updated',
  'manual-payment.approved', 'manual-payment.rejected', 'account.erased',
  'facility.approve', 'facility.reject', 'facility.request_documents', 'facility.suspend', 'facility.reactivate', 'facility.reopen'
));

create or replace function public.mirror_facility_review_to_admin_log()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.action like 'review.%' and new.actor_id is not null then
    insert into public.admin_audit_log (actor_id, action, target_id, metadata)
    select new.actor_id, 'facility.' || substr(new.action, 8), f.owner_id,
           jsonb_build_object('facility_id', f.id, 'from', new.from_status, 'to', new.to_status)
    from public.healthcare_facilities f where f.id = new.facility_id;
  end if;
  return new;
end;
$$;
revoke all on function public.mirror_facility_review_to_admin_log() from public, anon, authenticated;
drop trigger if exists facility_audit_mirror_admin on public.facility_audit_logs;
create trigger facility_audit_mirror_admin after insert on public.facility_audit_logs
  for each row execute function public.mirror_facility_review_to_admin_log();
