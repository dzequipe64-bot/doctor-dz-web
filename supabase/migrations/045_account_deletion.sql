-- Account deletion is requested by the owner and carried out by an administrator.
-- Personal and public data are erased; medical records stay, because other people depend on them
-- and their retention period is a legal decision.

create table public.account_deletion_requests (
  user_id text primary key references public.profiles(user_id) on delete cascade,
  reason text not null default '' check (length(reason) <= 500),
  status text not null default 'pending' check (status in ('pending', 'completed')),
  requested_at timestamptz not null default now(),
  completed_at timestamptz,
  completed_by text
);
alter table public.account_deletion_requests enable row level security;
revoke all on public.account_deletion_requests from public, anon, authenticated;
grant all on public.account_deletion_requests to service_role;

create or replace function public.get_my_account_deletion()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select jsonb_build_object('requested_at', r.requested_at)
  from public.account_deletion_requests r
  where r.user_id = auth.jwt() ->> 'sub' and r.status = 'pending';
$$;

create or replace function public.request_account_deletion(p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requester text := auth.jwt() ->> 'sub';
begin
  if auth.role() is distinct from 'authenticated'
    or not exists (select 1 from public.profiles where user_id = requester) then
    raise exception using errcode = '42501', message = 'يلزم تسجيل الدخول';
  end if;
  if length(coalesce(trim(p_reason), '')) > 500 then
    raise exception using errcode = '22023', message = 'السبب أطول من 500 حرف';
  end if;
  insert into public.account_deletion_requests (user_id, reason)
  values (requester, coalesce(trim(p_reason), ''))
  on conflict (user_id) do update
    set reason = excluded.reason, status = 'pending', requested_at = now(), completed_at = null, completed_by = null;
  -- The public listing disappears at once, without waiting for the administrator.
  update public.profiles set directory_visible = false, updated_at = now() where user_id = requester;
end;
$$;

create or replace function public.cancel_account_deletion()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'authenticated' then
    raise exception using errcode = '42501', message = 'يلزم تسجيل الدخول';
  end if;
  delete from public.account_deletion_requests
  where user_id = auth.jwt() ->> 'sub' and status = 'pending';
end;
$$;

-- Returns the public image paths so the caller can remove the files. Safe to run again.
create or replace function public.erase_account_personal_data(p_user_id text, p_admin_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  media jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Account erasure requires the service role';
  end if;
  if not exists (
    select 1 from public.account_deletion_requests where user_id = p_user_id and status = 'pending'
  ) then
    raise exception using errcode = 'P0002', message = 'No pending deletion request';
  end if;

  select to_jsonb(array_remove(array[photo_path, logo_path], null)) into media
  from public.professional_profiles where user_id = p_user_id;
  delete from public.professional_profiles where user_id = p_user_id;
  delete from public.doctor_cabinet_settings where doctor_id = p_user_id;

  update public.profiles
  set full_name = 'حساب محذوف',
      email = null,
      phone = null,
      status = 'blocked',
      directory_visible = false,
      pharmacy_address = null,
      pharmacy_responsible_name = null,
      pharmacy_logo_path = null,
      latitude = null,
      longitude = null,
      center_phone = null,
      center_public_description = null,
      center_website = null,
      updated_at = now()
  where user_id = p_user_id;

  insert into public.admin_audit_log (actor_id, action, target_id, metadata)
  values (p_admin_id, 'account.erased', p_user_id, '{}'::jsonb);

  return coalesce(media, '[]'::jsonb);
end;
$$;

revoke all on function public.get_my_account_deletion(), public.request_account_deletion(text),
  public.cancel_account_deletion(), public.erase_account_personal_data(text, text)
  from public, anon, authenticated;
grant execute on function public.get_my_account_deletion(), public.request_account_deletion(text),
  public.cancel_account_deletion() to authenticated;
grant execute on function public.erase_account_personal_data(text, text) to service_role;
