create table public.doctor_cabinet_staff_invites (
  id uuid primary key default gen_random_uuid(),
  doctor_id text not null references public.profiles(user_id) on delete cascade,
  invited_email text not null check (invited_email = lower(trim(invited_email)) and length(invited_email) between 5 and 254),
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  permissions text[] not null default '{appointments}'
    check (permissions <@ array['appointments']::text[] and cardinality(permissions) = 1),
  expires_at timestamptz not null,
  redeemed_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (expires_at > created_at),
  check (not (redeemed_at is not null and revoked_at is not null))
);

create index doctor_cabinet_staff_invites_doctor_idx
  on public.doctor_cabinet_staff_invites (doctor_id, created_at desc);
create unique index doctor_cabinet_staff_invites_one_pending_idx
  on public.doctor_cabinet_staff_invites (doctor_id, invited_email)
  where redeemed_at is null and revoked_at is null;

create table public.doctor_cabinet_staff_memberships (
  id uuid primary key default gen_random_uuid(),
  doctor_id text not null references public.profiles(user_id) on delete cascade,
  staff_id text not null references public.profiles(user_id) on delete cascade,
  permissions text[] not null default '{appointments}'
    check (permissions <@ array['appointments']::text[] and cardinality(permissions) = 1),
  status text not null default 'active' check (status in ('active', 'revoked')),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (doctor_id, staff_id),
  check ((status = 'active' and revoked_at is null) or (status = 'revoked' and revoked_at is not null))
);

create index doctor_cabinet_staff_member_idx
  on public.doctor_cabinet_staff_memberships (staff_id, status);

create table public.doctor_cabinet_staff_events (
  id uuid primary key default gen_random_uuid(),
  doctor_id text not null references public.profiles(user_id) on delete cascade,
  staff_id text references public.profiles(user_id) on delete set null,
  actor_id text not null references public.profiles(user_id) on delete restrict,
  action text not null check (action in ('invited', 'redeemed', 'revoked')),
  created_at timestamptz not null default now()
);

alter table public.doctor_cabinet_staff_invites enable row level security;
alter table public.doctor_cabinet_staff_memberships enable row level security;
alter table public.doctor_cabinet_staff_events enable row level security;
revoke all on public.doctor_cabinet_staff_invites, public.doctor_cabinet_staff_memberships
  from public, anon, authenticated;
revoke all on public.doctor_cabinet_staff_events from public, anon, authenticated;
grant all on public.doctor_cabinet_staff_invites, public.doctor_cabinet_staff_memberships
  to service_role;
grant all on public.doctor_cabinet_staff_events to service_role;

create or replace function public.create_doctor_staff_invitation(p_email text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  normalized_email text := lower(trim(coalesce(p_email, '')));
  invitation_token text := encode(extensions.gen_random_bytes(32), 'hex');
  invitation_expires_at timestamptz := now() + interval '48 hours';
  invitation_id uuid;
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'دعوة موظفي العيادة متاحة للطبيب الموثّق فقط';
  end if;
  if normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or length(normalized_email) > 254 then
    raise exception using errcode = '22023', message = 'أدخل بريداً إلكترونياً صالحاً للموظف';
  end if;
  if exists (
    select 1
    from public.doctor_cabinet_staff_memberships m
    join public.profiles staff on staff.user_id = m.staff_id
    where m.doctor_id = requesting_doctor and m.status = 'active'
      and lower(staff.email) = normalized_email
  ) then
    raise exception using errcode = '23505', message = 'هذا الموظف لديه عضوية نشطة بالفعل';
  end if;
  update public.doctor_cabinet_staff_invites
  set revoked_at = now()
  where doctor_id = requesting_doctor and invited_email = normalized_email
    and redeemed_at is null and revoked_at is null;
  insert into public.doctor_cabinet_staff_invites
    (doctor_id, invited_email, token_hash, expires_at)
  values (
    requesting_doctor,
    normalized_email,
    encode(extensions.digest(invitation_token, 'sha256'), 'hex'),
    invitation_expires_at
  )
  returning id into invitation_id;
  insert into public.doctor_cabinet_staff_events (doctor_id, actor_id, action)
  values (requesting_doctor, requesting_doctor, 'invited');
  return jsonb_build_object(
    'id', invitation_id,
    'email', normalized_email,
    'token', invitation_token,
    'expires_at', invitation_expires_at
  );
end;
$$;

create or replace function public.get_doctor_staff_members()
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
    raise exception using errcode = '42501', message = 'إدارة الموظفين متاحة للطبيب الموثّق فقط';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', m.id,
      'staff_id', m.staff_id,
      'full_name', p.full_name,
      'email', p.email,
      'permissions', to_jsonb(m.permissions),
      'status', m.status,
      'created_at', m.created_at,
      'revoked_at', m.revoked_at
    ) order by m.created_at desc)
    from public.doctor_cabinet_staff_memberships m
    join public.profiles p on p.user_id = m.staff_id
    where m.doctor_id = requesting_doctor
  ), '[]'::jsonb);
end;
$$;

create or replace function public.revoke_doctor_staff_membership(p_membership_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  revoked_staff_id text;
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'إدارة الموظفين متاحة للطبيب الموثّق فقط';
  end if;
  update public.doctor_cabinet_staff_memberships
  set status = 'revoked', revoked_at = now()
  where id = p_membership_id and doctor_id = requesting_doctor and status = 'active'
  returning staff_id into revoked_staff_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'عضوية الموظف غير موجودة أو أُوقفت مسبقاً';
  end if;
  update public.doctor_cabinet_staff_invites
  set revoked_at = now()
  where doctor_id = requesting_doctor
    and invited_email = (
      select lower(p.email) from public.profiles p where p.user_id = revoked_staff_id
    )
    and redeemed_at is null and revoked_at is null;
  insert into public.doctor_cabinet_staff_events (doctor_id, staff_id, actor_id, action)
  values (requesting_doctor, revoked_staff_id, requesting_doctor, 'revoked');
end;
$$;

create or replace function public.accept_doctor_staff_invitation(
  p_user_id text,
  p_email text,
  p_full_name text,
  p_invitation_token text,
  p_consent boolean,
  p_consent_version text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  invitation public.doctor_cabinet_staff_invites%rowtype;
  existing_profile public.profiles%rowtype;
  normalized_email text := lower(trim(coalesce(p_email, '')));
  new_membership_id uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'قبول الدعوة يتطلب خدمة موثوقة';
  end if;
  if p_user_id is null or length(trim(p_user_id)) not between 1 and 128
    or p_invitation_token is null or length(p_invitation_token) <> 64
    or p_consent is distinct from true
    or p_consent_version is null or length(trim(p_consent_version)) not between 1 and 80
    or p_full_name is null or length(trim(p_full_name)) not between 1 and 160 then
    raise exception using errcode = '22023', message = 'بيانات قبول الدعوة غير صالحة';
  end if;
  select i.* into invitation
  from public.doctor_cabinet_staff_invites i
  where i.token_hash = encode(extensions.digest(p_invitation_token, 'sha256'), 'hex')
    and i.invited_email = normalized_email
    and i.redeemed_at is null and i.revoked_at is null and i.expires_at > now()
    and exists (
      select 1 from public.profiles doctor
      where doctor.user_id = i.doctor_id and doctor.category = 'doctor' and doctor.status = 'ready'
    )
  for update;
  if invitation.id is null then
    raise exception using errcode = '42501', message = 'الدعوة غير صالحة أو منتهية أو لا تطابق البريد الإلكتروني';
  end if;
  select p.* into existing_profile
  from public.profiles p
  where p.user_id = p_user_id;
  if found and (
    existing_profile.category <> 'doctor_staff'
    or existing_profile.status <> 'ready'
    or lower(existing_profile.email) is distinct from normalized_email
  ) then
    raise exception using errcode = '23505', message = 'هذا الحساب مرتبط بفئة أخرى أو لا يطابق البريد المدعو';
  end if;
  if not found then
    insert into public.profiles (
      user_id, email, full_name, category, app_role, status, consent_at, consent_version
    ) values (
      p_user_id, normalized_email, trim(p_full_name), 'doctor_staff', 'doctor_staff',
      'ready', now(), trim(p_consent_version)
    );
  end if;
  insert into public.doctor_cabinet_staff_memberships (doctor_id, staff_id, permissions)
  values (invitation.doctor_id, p_user_id, invitation.permissions)
  on conflict (doctor_id, staff_id) do update set
    permissions = excluded.permissions,
    status = 'active',
    revoked_at = null,
    created_at = now()
  returning id into new_membership_id;
  insert into public.doctor_cabinet_staff_events (doctor_id, staff_id, actor_id, action)
  values (invitation.doctor_id, p_user_id, p_user_id, 'redeemed');
  update public.doctor_cabinet_staff_invites
  set redeemed_at = now()
  where id = invitation.id;
  return jsonb_build_object(
    'doctor_id', invitation.doctor_id,
    'membership_id', new_membership_id
  );
end;
$$;

create or replace function public.get_doctor_staff_appointments()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_staff text := auth.jwt() ->> 'sub';
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'doctor_staff'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_staff and p.category = 'doctor_staff' and p.status = 'ready'
    )
    or not exists (
      select 1 from public.doctor_cabinet_staff_memberships m
      where m.staff_id = requesting_staff and m.status = 'active' and m.permissions @> array['appointments']::text[]
    ) then
    raise exception using errcode = '42501', message = 'لا تملك صلاحية تنظيم مواعيد العيادة';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', a.id,
      'doctor_id', a.doctor_id,
      'patient_name', patient.full_name,
      'starts_at', a.starts_at,
      'duration_minutes', a.duration_minutes,
      'status', a.status
    ) order by a.starts_at)
    from (
      select appointments.*
      from public.doctor_appointments appointments
      join public.doctor_cabinet_staff_memberships m
        on m.doctor_id = appointments.doctor_id and m.staff_id = requesting_staff
        and m.status = 'active' and m.permissions @> array['appointments']::text[]
      join public.profiles doctor
        on doctor.user_id = appointments.doctor_id and doctor.category = 'doctor' and doctor.status = 'ready'
      where appointments.starts_at >= now() - interval '7 days'
        and appointments.starts_at < now() + interval '60 days'
        and appointments.status in ('pending', 'confirmed', 'changed')
      order by appointments.starts_at
      limit 100
    ) a
    left join public.profiles patient on patient.user_id = a.patient_id
  ), '[]'::jsonb);
end;
$$;

create or replace function public.update_doctor_staff_appointment(
  p_appointment_id uuid,
  p_status text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_staff text := auth.jwt() ->> 'sub';
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'doctor_staff'
    or p_status is null or p_status not in ('confirmed', 'canceled') then
    raise exception using errcode = '42501', message = 'بيانات تحديث الموعد أو صلاحية الموظف غير صالحة';
  end if;
  update public.doctor_appointments a
  set status = p_status, updated_at = now()
  where a.id = p_appointment_id
    and a.status in ('pending', 'confirmed')
    and exists (
      select 1 from public.profiles staff
      where staff.user_id = requesting_staff and staff.category = 'doctor_staff' and staff.status = 'ready'
    )
    and exists (
      select 1 from public.doctor_cabinet_staff_memberships m
      where m.staff_id = requesting_staff and m.doctor_id = a.doctor_id
        and m.status = 'active' and m.permissions @> array['appointments']::text[]
        and exists (
          select 1 from public.profiles doctor
          where doctor.user_id = m.doctor_id and doctor.category = 'doctor' and doctor.status = 'ready'
        )
    );
  if not found then
    raise exception using errcode = '42501', message = 'الموعد غير موجود أو لا تملك صلاحية تعديله';
  end if;
end;
$$;

revoke all on function public.create_doctor_staff_invitation(text),
  public.get_doctor_staff_members(), public.revoke_doctor_staff_membership(uuid),
  public.accept_doctor_staff_invitation(text, text, text, text, boolean, text),
  public.get_doctor_staff_appointments(),
  public.update_doctor_staff_appointment(uuid, text)
  from public, anon, authenticated;
grant execute on function public.create_doctor_staff_invitation(text),
  public.get_doctor_staff_members(), public.revoke_doctor_staff_membership(uuid),
  public.get_doctor_staff_appointments(), public.update_doctor_staff_appointment(uuid, text)
  to authenticated;
grant execute on function public.accept_doctor_staff_invitation(text, text, text, text, boolean, text)
  to service_role;
