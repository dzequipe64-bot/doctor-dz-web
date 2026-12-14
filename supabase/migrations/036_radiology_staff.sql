alter type public.account_category add value if not exists 'radiology_staff';

alter table public.profiles
  drop constraint if exists profiles_app_role_check;

alter table public.profiles
  add constraint profiles_app_role_check
  check (app_role in ('patient', 'doctor', 'lab', 'pharmacy', 'doctor_staff', 'radiology', 'radiology_staff'));

create table public.radiology_staff_invites (
  id uuid primary key default gen_random_uuid(),
  center_id text not null references public.profiles(user_id) on delete cascade,
  invited_email text not null check (invited_email = lower(trim(invited_email)) and length(invited_email) between 5 and 254),
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  permissions text[] not null default '{orders}'
    check (permissions <@ array['appointments', 'orders']::text[] and cardinality(permissions) between 1 and 2),
  expires_at timestamptz not null,
  redeemed_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (expires_at > created_at),
  check (not (redeemed_at is not null and revoked_at is not null))
);

create index radiology_staff_invites_center_idx
  on public.radiology_staff_invites (center_id, created_at desc);
create unique index radiology_staff_invites_one_pending_idx
  on public.radiology_staff_invites (center_id, invited_email)
  where redeemed_at is null and revoked_at is null;

create table public.radiology_staff_memberships (
  id uuid primary key default gen_random_uuid(),
  center_id text not null references public.profiles(user_id) on delete cascade,
  staff_id text not null references public.profiles(user_id) on delete cascade,
  permissions text[] not null default '{orders}'
    check (permissions <@ array['appointments', 'orders']::text[] and cardinality(permissions) between 1 and 2),
  status text not null default 'active' check (status in ('active', 'revoked')),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (center_id, staff_id),
  check ((status = 'active' and revoked_at is null) or (status = 'revoked' and revoked_at is not null))
);

create index radiology_staff_memberships_staff_idx
  on public.radiology_staff_memberships (staff_id, status);

create table public.radiology_staff_events (
  id uuid primary key default gen_random_uuid(),
  center_id text not null references public.profiles(user_id) on delete cascade,
  staff_id text references public.profiles(user_id) on delete set null,
  actor_id text not null references public.profiles(user_id) on delete restrict,
  action text not null check (action in (
    'invited', 'redeemed', 'revoked',
    'order_started', 'order_completed', 'order_canceled'
  )),
  created_at timestamptz not null default now()
);

alter table public.radiology_staff_invites enable row level security;
alter table public.radiology_staff_memberships enable row level security;
alter table public.radiology_staff_events enable row level security;

revoke all on public.radiology_staff_invites,
  public.radiology_staff_memberships, public.radiology_staff_events
  from public, anon, authenticated;
grant all on public.radiology_staff_invites,
  public.radiology_staff_memberships, public.radiology_staff_events
  to service_role;

create or replace function public.create_radiology_staff_invitation(
  p_email text,
  p_permissions text[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
  normalized_email text := lower(trim(coalesce(p_email, '')));
  normalized_permissions text[] := coalesce(p_permissions, array[]::text[]);
  invitation_token text := encode(extensions.gen_random_bytes(32), 'hex');
  invitation_expires_at timestamptz := now() + interval '48 hours';
  invitation_id uuid;
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'radiology'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_center and p.category = 'radiology' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'دعوة موظفي الأشعة متاحة للمركز الموثّق فقط';
  end if;
  if normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or length(normalized_email) > 254 then
    raise exception using errcode = '22023', message = 'أدخل بريداً إلكترونياً صالحاً لموظف الأشعة';
  end if;
  if cardinality(normalized_permissions) not between 1 and 2
    or exists (
      select 1 from unnest(normalized_permissions) permission
      where permission not in ('appointments', 'orders')
    )
    or cardinality(normalized_permissions) <> (
      select count(distinct permission) from unnest(normalized_permissions) permission
    ) then
    raise exception using errcode = '22023', message = 'صلاحيات الموظف يجب أن تكون من فئات المواعيد والطلبات فقط';
  end if;
  if exists (
    select 1
    from public.radiology_staff_memberships m
    join public.profiles staff on staff.user_id = m.staff_id
    where m.center_id = requesting_center and m.status = 'active'
      and lower(staff.email) = normalized_email
  ) then
    raise exception using errcode = '23505', message = 'هذا الموظف لديه عضوية نشطة بالفعل';
  end if;
  update public.radiology_staff_invites
  set revoked_at = now()
  where center_id = requesting_center and invited_email = normalized_email
    and redeemed_at is null and revoked_at is null;
  insert into public.radiology_staff_invites
    (center_id, invited_email, token_hash, permissions, expires_at)
  values (
    requesting_center, normalized_email,
    encode(extensions.digest(invitation_token, 'sha256'), 'hex'),
    normalized_permissions, invitation_expires_at
  )
  returning id into invitation_id;
  insert into public.radiology_staff_events (center_id, actor_id, action)
  values (requesting_center, requesting_center, 'invited');
  return jsonb_build_object(
    'id', invitation_id,
    'email', normalized_email,
    'token', invitation_token,
    'expires_at', invitation_expires_at,
    'permissions', to_jsonb(normalized_permissions)
  );
end;
$$;

create or replace function public.get_radiology_staff_members()
returns jsonb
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
      where p.user_id = requesting_center and p.category = 'radiology' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'إدارة موظفي الأشعة متاحة للمركز الموثّق فقط';
  end if;
  return coalesce((
    select jsonb_agg(row order by (row->>'created_at') desc)
    from (
      select jsonb_build_object(
        'id', m.id,
        'staff_id', m.staff_id,
        'full_name', p.full_name,
        'email', p.email,
        'permissions', to_jsonb(m.permissions),
        'status', m.status,
        'created_at', m.created_at,
        'revoked_at', m.revoked_at
      ) as row
      from public.radiology_staff_memberships m
      join public.profiles p on p.user_id = m.staff_id
      where m.center_id = requesting_center
      union all
      select jsonb_build_object(
        'id', i.id,
        'staff_id', null,
        'full_name', null,
        'email', i.invited_email,
        'permissions', to_jsonb(i.permissions),
        'status',
          case
            when i.redeemed_at is not null then 'redeemed'
            when i.revoked_at is not null then 'revoked'
            when i.expires_at <= now() then 'expired'
            else 'pending'
          end,
        'created_at', i.created_at,
        'revoked_at', i.revoked_at,
        'expires_at', i.expires_at
      ) as row
      from public.radiology_staff_invites i
      where i.center_id = requesting_center
        and i.redeemed_at is null
    ) entries
  ), '[]'::jsonb);
end;
$$;

create or replace function public.revoke_radiology_staff_membership(p_membership_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
  revoked_staff_id text;
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'radiology'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_center and p.category = 'radiology' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'إدارة موظفي الأشعة متاحة للمركز الموثّق فقط';
  end if;
  update public.radiology_staff_memberships
  set status = 'revoked', revoked_at = now()
  where id = p_membership_id and center_id = requesting_center and status = 'active'
  returning staff_id into revoked_staff_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'عضوية موظف الأشعة غير موجودة أو أُوقفت مسبقاً';
  end if;
  update public.radiology_staff_invites
  set revoked_at = now()
  where center_id = requesting_center
    and invited_email = (
      select lower(p.email) from public.profiles p where p.user_id = revoked_staff_id
    )
    and redeemed_at is null and revoked_at is null;
  insert into public.radiology_staff_events (center_id, staff_id, actor_id, action)
  values (requesting_center, revoked_staff_id, requesting_center, 'revoked');
end;
$$;

create or replace function public.accept_radiology_staff_invitation(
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
  invitation public.radiology_staff_invites%rowtype;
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
    raise exception using errcode = '22023', message = 'بيانات قبول دعوة موظف الأشعة غير صالحة';
  end if;
  select i.* into invitation
  from public.radiology_staff_invites i
  where i.token_hash = encode(extensions.digest(p_invitation_token, 'sha256'), 'hex')
    and i.invited_email = normalized_email
    and i.redeemed_at is null and i.revoked_at is null and i.expires_at > now()
    and exists (
      select 1 from public.profiles center
      where center.user_id = i.center_id and center.category = 'radiology' and center.status = 'ready'
    )
  for update;
  if invitation.id is null then
    select i.* into invitation
    from public.radiology_staff_invites i
    where i.token_hash = encode(extensions.digest(p_invitation_token, 'sha256'), 'hex')
      and i.invited_email = normalized_email
      and i.redeemed_at is not null and i.revoked_at is null
      and exists (
        select 1 from public.profiles center
        where center.user_id = i.center_id and center.category = 'radiology' and center.status = 'ready'
      )
      and exists (
        select 1 from public.radiology_staff_memberships m
        where m.center_id = i.center_id and m.staff_id = p_user_id and m.status = 'active'
      )
      and exists (
        select 1 from public.profiles staff
        where staff.user_id = p_user_id
          and staff.category = 'radiology_staff'
          and staff.status = 'ready'
          and lower(staff.email) = normalized_email
      );
    if invitation.id is not null then
      select m.id into new_membership_id
      from public.radiology_staff_memberships m
      where m.center_id = invitation.center_id
        and m.staff_id = p_user_id
        and m.status = 'active';
      return jsonb_build_object(
        'center_id', invitation.center_id,
        'membership_id', new_membership_id,
        'retry', true
      );
    end if;
    raise exception using errcode = '42501', message = 'الدعوة غير صالحة أو منتهية أو لا تطابق البريد الإلكتروني';
  end if;
  select p.* into existing_profile
  from public.profiles p
  where p.user_id = p_user_id;
  if found and (
    existing_profile.category <> 'radiology_staff'
    or existing_profile.status <> 'ready'
    or lower(existing_profile.email) is distinct from normalized_email
  ) then
    raise exception using errcode = '23505', message = 'هذا الحساب مرتبط بفئة أخرى أو لا يطابق البريد المدعو';
  end if;
  if not found then
    insert into public.profiles (
      user_id, email, full_name, category, app_role, status, consent_at, consent_version
    ) values (
      p_user_id, normalized_email, trim(p_full_name), 'radiology_staff', 'radiology_staff',
      'ready', now(), trim(p_consent_version)
    );
  end if;
  insert into public.radiology_staff_memberships (center_id, staff_id, permissions)
  values (invitation.center_id, p_user_id, invitation.permissions)
  on conflict (center_id, staff_id) do update set
    permissions = excluded.permissions,
    status = 'active',
    revoked_at = null,
    created_at = now()
  returning id into new_membership_id;
  insert into public.radiology_staff_events (center_id, staff_id, actor_id, action)
  values (invitation.center_id, p_user_id, p_user_id, 'redeemed');
  update public.radiology_staff_invites set redeemed_at = now() where id = invitation.id;
  return jsonb_build_object(
    'center_id', invitation.center_id,
    'membership_id', new_membership_id
  );
end;
$$;

create or replace function public.get_radiology_staff_orders()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_staff text := auth.jwt() ->> 'sub';
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'radiology_staff'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_staff and p.category = 'radiology_staff' and p.status = 'ready'
    )
    or not exists (
      select 1 from public.radiology_staff_memberships m
      where m.staff_id = requesting_staff and m.status = 'active'
        and m.permissions @> array['orders']::text[]
    ) then
    raise exception using errcode = '42501', message = 'لا تملك صلاحية عرض أو تحديث طلبات الأشعة';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', o.id,
      'center_id', o.center_id,
      'patient_name', patient.full_name,
      'patient_code', patient.patient_code,
      'doctor_name', doctor.full_name,
      'modality', o.modality,
      'body_region', o.body_region,
      'indication', o.indication,
      'priority', o.priority,
      'status', o.status,
      'scheduled_at', o.scheduled_at,
      'scheduled_duration_minutes', o.scheduled_duration_minutes,
      'created_at', o.created_at
    ) order by o.scheduled_at nulls last, o.created_at desc)
    from (
      select o.*
      from public.doctor_radiology_orders o
      join public.radiology_staff_memberships m
        on m.center_id = o.center_id and m.staff_id = requesting_staff
        and m.status = 'active' and m.permissions @> array['orders']::text[]
      join public.profiles center
        on center.user_id = o.center_id and center.category = 'radiology' and center.status = 'ready'
      join public.doctor_patient_consents c
        on c.id = o.consent_id and c.revoked_at is null and c.expires_at > now()
      where o.status in ('scheduled', 'in_progress')
      order by o.scheduled_at nulls last, o.created_at desc
      limit 100
    ) o
    join public.profiles patient on patient.user_id = o.patient_id
    join public.profiles doctor on doctor.user_id = o.doctor_id
  ), '[]'::jsonb);
end;
$$;

create or replace function public.update_radiology_staff_order(
  p_order_id uuid,
  p_status text,
  p_report text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_staff text := auth.jwt() ->> 'sub';
  current_status text;
  selected_center_id text;
  allowed_transition boolean := false;
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'radiology_staff'
    or p_status is null or p_status not in ('in_progress', 'completed', 'canceled')
    or coalesce(length(p_report), 0) > 6000
    or (p_status = 'completed' and coalesce(length(trim(p_report)), 0) < 2)
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_staff and p.category = 'radiology_staff' and p.status = 'ready'
    )
    or not exists (
      select 1 from public.radiology_staff_memberships m
      where m.staff_id = requesting_staff and m.status = 'active'
        and m.permissions @> array['orders']::text[]
    ) then
    raise exception using errcode = '22023', message = 'بيانات تحديث طلب الأشعة أو صلاحية الموظف غير صالحة';
  end if;
  select o.status, o.center_id into current_status, selected_center_id
  from public.doctor_radiology_orders o
  where o.id = p_order_id
    and exists (
      select 1 from public.radiology_staff_memberships m
      where m.staff_id = requesting_staff and m.center_id = o.center_id
        and m.status = 'active' and m.permissions @> array['orders']::text[]
    )
    and exists (
      select 1 from public.profiles center
      where center.user_id = o.center_id and center.category = 'radiology' and center.status = 'ready'
    )
    and exists (
      select 1 from public.doctor_patient_consents c
      where c.id = o.consent_id and c.revoked_at is null and c.expires_at > now()
    )
  for update;
  if current_status is null then
    raise exception using errcode = '42501', message = 'طلب الأشعة غير موجود أو خارج صلاحية موظف المركز';
  end if;
  if current_status = p_status
    and p_status in ('in_progress', 'completed', 'canceled') then
    return;
  end if;
  allowed_transition :=
    (current_status = 'scheduled' and p_status in ('in_progress', 'canceled'))
    or (current_status = 'in_progress' and p_status = 'completed');
  if not allowed_transition then
    raise exception using errcode = '22023', message = 'انتقال حالة طلب الأشعة غير مسموح لموظف الأشعة';
  end if;
  update public.doctor_radiology_orders
  set status = p_status,
      scheduled_at = case when p_status = 'canceled' then null else scheduled_at end,
      scheduled_duration_minutes = case when p_status = 'canceled' then null else scheduled_duration_minutes end,
      report = case when p_status = 'completed' then trim(p_report) else report end,
      updated_at = now()
  where id = p_order_id;
  insert into public.doctor_radiology_order_events (order_id, actor_id, action)
  values (p_order_id, requesting_staff, p_status);
  insert into public.radiology_staff_events (center_id, staff_id, actor_id, action)
  values (
    selected_center_id,
    requesting_staff,
    requesting_staff,
    case p_status
      when 'in_progress' then 'order_started'
      when 'completed' then 'order_completed'
      else 'order_canceled'
    end
  );
end;
$$;

revoke all on function public.create_radiology_staff_invitation(text, text[]),
  public.get_radiology_staff_members(), public.revoke_radiology_staff_membership(uuid),
  public.accept_radiology_staff_invitation(text, text, text, text, boolean, text),
  public.get_radiology_staff_orders(),
  public.update_radiology_staff_order(uuid, text, text)
  from public, anon, authenticated;

grant execute on function public.create_radiology_staff_invitation(text, text[]),
  public.get_radiology_staff_members(), public.revoke_radiology_staff_membership(uuid),
  public.get_radiology_staff_orders(),
  public.update_radiology_staff_order(uuid, text, text)
  to authenticated;
grant execute on function public.accept_radiology_staff_invitation(text, text, text, text, boolean, text)
  to service_role;
