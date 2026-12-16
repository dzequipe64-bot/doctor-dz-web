-- Phase 10a: facility staff and role-based access control.
-- Staff join through a single-use invitation link that the facility owner shares by hand (no email).

alter type public.account_category add value if not exists 'facility_staff';

alter table public.profiles drop constraint if exists profiles_app_role_check;
alter table public.profiles
  add constraint profiles_app_role_check
  check (app_role in (
    'patient', 'doctor', 'lab', 'pharmacy', 'doctor_staff', 'radiology',
    'radiology_staff', 'clinic', 'hospital', 'facility_staff'
  ));

create table public.facility_staff_invites (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  invited_email text not null check (invited_email = lower(trim(invited_email)) and length(invited_email) between 5 and 254),
  role text not null check (role in (
    'general_director', 'technical_director', 'administrator', 'department_head',
    'doctor', 'nurse', 'technician', 'medical_secretary', 'accountant', 'stock_manager', 'it_manager'
  )),
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  invited_by text not null,
  expires_at timestamptz not null,
  redeemed_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (not (redeemed_at is not null and revoked_at is not null))
);
create unique index facility_staff_invites_one_pending_idx
  on public.facility_staff_invites (facility_id, invited_email)
  where redeemed_at is null and revoked_at is null;
alter table public.facility_staff_invites enable row level security;
revoke all on public.facility_staff_invites from public, anon, authenticated;
grant all on public.facility_staff_invites to service_role;

-- Permission matrix. The owner account always holds every permission.
create or replace function public.facility_role_permissions(p_role text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case p_role
    when 'general_director' then array['portal.view', 'profile.edit', 'services.edit', 'staff.manage', 'billing.view']
    when 'administrator' then array['portal.view', 'profile.edit', 'services.edit', 'staff.manage']
    when 'technical_director' then array['portal.view', 'profile.edit', 'services.edit']
    when 'department_head' then array['portal.view', 'services.edit']
    when 'medical_secretary' then array['portal.view', 'profile.edit']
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
      'permissions', to_jsonb(array['portal.view', 'profile.edit', 'services.edit', 'staff.manage', 'billing.view'])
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

create or replace function public.facility_create_staff_invite(p_actor_id text, p_email text, p_role text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor jsonb := public.facility_resolve_actor(p_actor_id);
  normalized_email text := lower(trim(coalesce(p_email, '')));
  invitation_token text := encode(extensions.gen_random_bytes(32), 'hex');
  expires timestamptz := now() + interval '48 hours';
  invitation_id uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Facility access requires the service role';
  end if;
  if actor is null or not (actor->'permissions') ? 'staff.manage' then
    raise exception using errcode = '42501', message = 'Staff management is not permitted';
  end if;
  if normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or length(normalized_email) > 254
     or p_role not in ('general_director', 'technical_director', 'administrator', 'department_head', 'doctor', 'nurse',
                       'technician', 'medical_secretary', 'accountant', 'stock_manager', 'it_manager') then
    raise exception using errcode = '22023', message = 'Invalid invitation';
  end if;
  -- Only the owner can hand out roles that can manage staff.
  if not (actor->>'is_owner')::boolean and 'staff.manage' = any (public.facility_role_permissions(p_role)) then
    raise exception using errcode = '42501', message = 'Only the owner can assign management roles';
  end if;
  if exists (
    select 1 from public.facility_members m join public.profiles p on p.user_id = m.user_id
    where m.facility_id = (actor->>'facility_id')::uuid and m.status = 'active' and lower(p.email) = normalized_email
  ) then
    raise exception using errcode = '23505', message = 'Member already active';
  end if;
  update public.facility_staff_invites set revoked_at = now()
  where facility_id = (actor->>'facility_id')::uuid and invited_email = normalized_email
    and redeemed_at is null and revoked_at is null;
  insert into public.facility_staff_invites (facility_id, invited_email, role, token_hash, invited_by, expires_at)
  values ((actor->>'facility_id')::uuid, normalized_email, p_role,
          encode(extensions.digest(invitation_token, 'sha256'), 'hex'), p_actor_id, expires)
  returning id into invitation_id;
  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values ((actor->>'facility_id')::uuid, p_actor_id, 'staff.invited', p_role);
  return jsonb_build_object('id', invitation_id, 'email', normalized_email, 'role', p_role,
    'token', invitation_token, 'expires_at', expires);
end;
$$;

create or replace function public.facility_list_staff(p_actor_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor jsonb := public.facility_resolve_actor(p_actor_id);
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Facility access requires the service role';
  end if;
  if actor is null or not (actor->'permissions') ? 'staff.manage' then
    raise exception using errcode = '42501', message = 'Staff management is not permitted';
  end if;
  return jsonb_build_object(
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'role', m.role, 'status', m.status,
        'name', p.full_name, 'email', p.email, 'created_at', m.created_at) order by m.created_at)
      from public.facility_members m join public.profiles p on p.user_id = m.user_id
      where m.facility_id = (actor->>'facility_id')::uuid
    ), '[]'::jsonb),
    'invites', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'email', i.invited_email, 'role', i.role,
        'expires_at', i.expires_at) order by i.created_at desc)
      from public.facility_staff_invites i
      where i.facility_id = (actor->>'facility_id')::uuid
        and i.redeemed_at is null and i.revoked_at is null and i.expires_at > now()
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.facility_revoke_staff(p_actor_id text, p_member_id uuid, p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor jsonb := public.facility_resolve_actor(p_actor_id);
  target_role text;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Facility access requires the service role';
  end if;
  if actor is null or not (actor->'permissions') ? 'staff.manage' then
    raise exception using errcode = '42501', message = 'Staff management is not permitted';
  end if;
  if p_invite_id is not null then
    update public.facility_staff_invites set revoked_at = now()
    where id = p_invite_id and facility_id = (actor->>'facility_id')::uuid
      and redeemed_at is null and revoked_at is null;
    if not found then raise exception using errcode = 'P0002', message = 'Invitation not found'; end if;
    return;
  end if;
  select role into target_role from public.facility_members
  where id = p_member_id and facility_id = (actor->>'facility_id')::uuid and status = 'active';
  if not found then raise exception using errcode = 'P0002', message = 'Member not found'; end if;
  if not (actor->>'is_owner')::boolean and 'staff.manage' = any (public.facility_role_permissions(target_role)) then
    raise exception using errcode = '42501', message = 'Only the owner can remove management roles';
  end if;
  update public.facility_members set status = 'disabled' where id = p_member_id;
  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values ((actor->>'facility_id')::uuid, p_actor_id, 'staff.removed', target_role);
end;
$$;

create or replace function public.accept_facility_staff_invitation(
  p_user_id text, p_email text, p_full_name text, p_invitation_token text,
  p_consent boolean, p_consent_version text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  invitation public.facility_staff_invites%rowtype;
  existing_profile public.profiles%rowtype;
  normalized_email text := lower(trim(coalesce(p_email, '')));
  member_id uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Invitation acceptance requires the service role';
  end if;
  if p_user_id is null or length(trim(p_user_id)) not between 1 and 128
     or p_invitation_token is null or length(p_invitation_token) <> 64 or p_consent is distinct from true
     or p_consent_version is null or length(trim(p_consent_version)) not between 1 and 80
     or p_full_name is null or length(trim(p_full_name)) not between 1 and 160 then
    raise exception using errcode = '22023', message = 'Invalid invitation details';
  end if;
  select i.* into invitation from public.facility_staff_invites i
  where i.token_hash = encode(extensions.digest(p_invitation_token, 'sha256'), 'hex')
    and i.invited_email = normalized_email
    and i.redeemed_at is null and i.revoked_at is null and i.expires_at > now()
    and exists (
      select 1 from public.healthcare_facilities f
      where f.id = i.facility_id and f.verification_status = 'APPROVED' and f.access_status = 'ACTIVE'
    )
  for update;
  if invitation.id is null then
    raise exception using errcode = '42501', message = 'Invitation is invalid, expired or for another email';
  end if;
  select * into existing_profile from public.profiles where user_id = p_user_id;
  -- A staff member keeps no second professional identity, except doctors who may join a facility.
  if found and not (
    (existing_profile.category::text = 'facility_staff'
      or (existing_profile.category::text = 'doctor' and invitation.role = 'doctor'))
    and existing_profile.status = 'ready'
    and lower(existing_profile.email) is not distinct from normalized_email
  ) then
    raise exception using errcode = '23505', message = 'Account belongs to another category';
  end if;
  if exists (select 1 from public.facility_members where user_id = p_user_id and status = 'active') then
    raise exception using errcode = '23505', message = 'Account already linked to a facility';
  end if;
  if not found then
    insert into public.profiles (user_id, email, full_name, category, app_role, status, consent_at, consent_version)
    values (p_user_id, normalized_email, trim(p_full_name), 'facility_staff', 'facility_staff',
            'ready', now(), trim(p_consent_version));
  end if;
  insert into public.facility_members (facility_id, user_id, role)
  values (invitation.facility_id, p_user_id, invitation.role)
  on conflict (facility_id, user_id) do update set role = excluded.role, status = 'active'
  returning id into member_id;
  update public.facility_staff_invites set redeemed_at = now() where id = invitation.id;
  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values (invitation.facility_id, p_user_id, 'staff.joined', invitation.role);
  return jsonb_build_object('facility_id', invitation.facility_id, 'member_id', member_id,
    'role', invitation.role, 'facility_type', (select f.facility_type from public.healthcare_facilities f where f.id = invitation.facility_id), 'keeps_category', coalesce(existing_profile.category::text, 'facility_staff'));
end;
$$;

revoke all on function public.facility_role_permissions(text) from public, anon, authenticated;
revoke all on function public.facility_resolve_actor(text) from public, anon, authenticated;
revoke all on function public.facility_create_staff_invite(text, text, text) from public, anon, authenticated;
revoke all on function public.facility_list_staff(text) from public, anon, authenticated;
revoke all on function public.facility_revoke_staff(text, uuid, uuid) from public, anon, authenticated;
revoke all on function public.accept_facility_staff_invitation(text, text, text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.facility_role_permissions(text) to service_role;
grant execute on function public.facility_resolve_actor(text) to service_role;
grant execute on function public.facility_create_staff_invite(text, text, text) to service_role;
grant execute on function public.facility_list_staff(text) to service_role;
grant execute on function public.facility_revoke_staff(text, uuid, uuid) to service_role;
grant execute on function public.accept_facility_staff_invitation(text, text, text, text, boolean, text) to service_role;
