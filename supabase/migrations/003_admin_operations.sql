create table public.verification_submissions (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.profiles(user_id) on delete cascade,
  category public.account_category not null check (category in ('doctor', 'lab', 'pharmacy')),
  license_number text not null check (length(trim(license_number)) between 2 and 80),
  license_type text not null check (length(trim(license_type)) between 2 and 100),
  document_path text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  review_reason text check (review_reason is null or length(review_reason) <= 500),
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by text,
  check ((status = 'pending' and reviewed_at is null and reviewed_by is null)
      or (status <> 'pending' and reviewed_at is not null and reviewed_by is not null))
);

create index verification_submissions_queue_idx
  on public.verification_submissions (submitted_at asc)
  where status = 'pending';
create index verification_submissions_user_idx
  on public.verification_submissions (user_id, submitted_at desc);
create unique index verification_submissions_one_pending_per_user
  on public.verification_submissions (user_id)
  where status = 'pending';

create table public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id text not null,
  action text not null check (action in (
    'verification.approved',
    'verification.rejected',
    'user.blocked',
    'user.unblocked',
    'admin.role.granted',
    'admin.role.revoked'
  )),
  target_id text not null,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);

create index admin_audit_log_created_idx on public.admin_audit_log (created_at desc);

create table public.admin_user_blocks (
  user_id text primary key references public.profiles(user_id) on delete cascade,
  previous_status public.profile_status not null check (previous_status in ('ready', 'pending')),
  blocked_by text not null,
  blocked_at timestamptz not null default now(),
  unblocked_by text,
  unblocked_at timestamptz,
  check ((unblocked_at is null and unblocked_by is null)
      or (unblocked_at is not null and unblocked_by is not null))
);

alter table public.verification_submissions enable row level security;
alter table public.admin_audit_log enable row level security;
alter table public.admin_user_blocks enable row level security;

revoke all on public.verification_submissions, public.admin_audit_log, public.admin_user_blocks
  from public, anon, authenticated;
grant all on public.verification_submissions, public.admin_audit_log, public.admin_user_blocks
  to service_role;

grant select (
  user_id, category, status, review_reason, submitted_at, reviewed_at
) on public.verification_submissions to authenticated;
create policy "Applicants can read their verification status"
  on public.verification_submissions for select
  to authenticated
  using (user_id = (auth.jwt() ->> 'sub'));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'verification-documents',
  'verification-documents',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'application/pdf']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.admin_review_verification(
  p_submission_id uuid,
  p_actor_id text,
  p_decision text,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  submission public.verification_submissions;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Admin review requires the service role';
  end if;
  if p_actor_id is null or p_decision is null or p_decision not in ('approved', 'rejected')
     or (p_decision = 'rejected' and (p_reason is null or length(trim(p_reason)) not between 3 and 500))
     or (p_reason is not null and length(trim(p_reason)) > 500) then
    raise exception using errcode = '22023', message = 'بيانات قرار المراجعة غير صالحة';
  end if;

  select * into submission
  from public.verification_submissions
  where id = p_submission_id and status = 'pending'
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'طلب التحقق غير موجود أو تمت مراجعته';
  end if;

  update public.verification_submissions
  set status = p_decision,
      review_reason = nullif(trim(p_reason), ''),
      reviewed_at = now(),
      reviewed_by = p_actor_id
  where id = p_submission_id;

  if p_decision = 'approved' then
    update public.profiles
    set status = 'ready', updated_at = now()
    where user_id = submission.user_id
      and category = submission.category
      and status = 'pending';
    if not found then
      raise exception using errcode = 'P0001', message = 'لا يمكن تفعيل ملف الحساب الحالي';
    end if;
  end if;

  insert into public.admin_audit_log (actor_id, action, target_id, metadata)
  values (
    p_actor_id,
    'verification.' || p_decision,
    submission.user_id,
    jsonb_build_object('submission_id', p_submission_id, 'category', submission.category)
  );
end;
$$;

revoke all on function public.admin_review_verification(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.admin_review_verification(uuid, text, text, text)
  to service_role;

create or replace function public.admin_set_user_blocked(
  p_actor_id text,
  p_target_id text,
  p_blocked boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_status public.profile_status;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'User status changes require the service role';
  end if;
  if p_actor_id is null or p_target_id is null or p_actor_id = p_target_id then
    raise exception using errcode = '22023', message = 'معرّف المستخدم غير صالح';
  end if;

  select status into target_status
  from public.profiles
  where user_id = p_target_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'لم يُعثر على ملف المستخدم';
  end if;

  if p_blocked then
    if target_status = 'blocked' then
      raise exception using errcode = 'P0001', message = 'الحساب متوقف بالفعل';
    end if;
    insert into public.admin_user_blocks (user_id, previous_status, blocked_by, blocked_at, unblocked_by, unblocked_at)
    values (p_target_id, target_status, p_actor_id, now(), null, null)
    on conflict (user_id) do update
      set previous_status = excluded.previous_status,
          blocked_by = excluded.blocked_by,
          blocked_at = excluded.blocked_at,
          unblocked_by = null,
          unblocked_at = null;
    update public.profiles set status = 'blocked', updated_at = now() where user_id = p_target_id;
  else
    if target_status <> 'blocked' then
      raise exception using errcode = 'P0001', message = 'الحساب غير متوقف';
    end if;
    update public.profiles p
    set status = b.previous_status, updated_at = now()
    from public.admin_user_blocks b
    where p.user_id = p_target_id
      and b.user_id = p_target_id
      and b.unblocked_at is null;
    if not found then
      raise exception using errcode = 'P0001', message = 'لا يوجد سجل إيقاف قابل للاستعادة';
    end if;
    update public.admin_user_blocks
    set unblocked_by = p_actor_id, unblocked_at = now()
    where user_id = p_target_id and unblocked_at is null;
  end if;

  insert into public.admin_audit_log (actor_id, action, target_id, metadata)
  values (
    p_actor_id,
    case when p_blocked then 'user.blocked' else 'user.unblocked' end,
    p_target_id,
    jsonb_build_object('previous_status', target_status)
  );
end;
$$;

revoke all on function public.admin_set_user_blocked(text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.admin_set_user_blocked(text, text, boolean)
  to service_role;
