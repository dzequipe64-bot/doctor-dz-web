create table if not exists public.radiology_pacs_configurations (
  center_id text primary key,
  dicomweb_base_url text,
  ae_title text,
  status text not null default 'not_configured'
    check (status in ('not_configured', 'configured', 'test_failed', 'connected')),
  last_test_at timestamptz,
  last_test_status integer
    check (last_test_status is null or (last_test_status between 0 and 599)),
  last_test_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.radiology_pacs_configurations
  add constraint radiology_pacs_url_https
    check (
      dicomweb_base_url is null
      or (
        length(trim(dicomweb_base_url)) between 8 and 500
        and dicomweb_base_url ~* '^https://[^[:space:]<>]+$'
          and dicomweb_base_url !~* '@'
      )
    ),
  add constraint radiology_pacs_ae_title_length
    check (ae_title is null or (length(trim(ae_title)) between 1 and 16)),
  add constraint radiology_pacs_last_test_message_length
    check (last_test_message is null or length(last_test_message) <= 500);

alter table public.radiology_pacs_configurations enable row level security;
alter table public.radiology_pacs_configurations force row level security;

revoke all on table public.radiology_pacs_configurations
  from public, anon, authenticated;

create or replace function public.get_radiology_pacs_configuration()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
  pacs_config public.radiology_pacs_configurations%rowtype;
begin
  if auth.role() is distinct from 'authenticated'
    or requesting_center is null
    or length(trim(requesting_center)) = 0
    or auth.jwt() ->> 'app_role' is distinct from 'radiology' then
    raise exception using errcode = '42501',
      message = 'Radiology PACS configuration access requires an authenticated center';
  end if;

  if not exists (
    select 1
    from public.profiles p
    where p.user_id = requesting_center
      and p.category = 'radiology'
      and p.app_role = 'radiology'
      and p.status = 'ready'
  ) then
    raise exception using errcode = 'P0001',
      message = 'Ready radiology center profile not found';
  end if;

  select * into pacs_config
  from public.radiology_pacs_configurations
  where center_id = requesting_center;

  if not found then
    return jsonb_build_object(
      'dicomweb_base_url', null,
      'ae_title', null,
      'status', 'not_configured',
      'last_test_at', null,
      'last_test_status', null,
      'last_test_message', null
    );
  end if;

  return jsonb_build_object(
    'dicomweb_base_url', pacs_config.dicomweb_base_url,
    'ae_title', pacs_config.ae_title,
    'status', pacs_config.status,
    'last_test_at', pacs_config.last_test_at,
    'last_test_status', pacs_config.last_test_status,
    'last_test_message', pacs_config.last_test_message
  );
end;
$$;

create or replace function public.save_radiology_pacs_configuration(
  p_dicomweb_base_url text,
  p_ae_title text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
  next_url text := nullif(trim(coalesce(p_dicomweb_base_url, '')), '');
  next_ae_title text := nullif(trim(coalesce(p_ae_title, '')), '');
begin
  if auth.role() is distinct from 'authenticated'
    or requesting_center is null
    or length(trim(requesting_center)) = 0
    or auth.jwt() ->> 'app_role' is distinct from 'radiology' then
    raise exception using errcode = '42501',
      message = 'Radiology PACS configuration changes require an authenticated center';
  end if;

  if not exists (
    select 1
    from public.profiles p
    where p.user_id = requesting_center
      and p.category = 'radiology'
      and p.app_role = 'radiology'
      and p.status = 'ready'
  ) then
    raise exception using errcode = 'P0001',
      message = 'Ready radiology center profile not found';
  end if;

  if next_url is null
    or length(next_url) not between 8 and 500
    or next_url !~* '^https://[^[:space:]<>]+$'
    or next_url ~* '@' then
    raise exception using errcode = '22023',
      message = 'DICOMweb base URL must use HTTPS';
  end if;
  if next_ae_title is not null and length(next_ae_title) not between 1 and 16 then
    raise exception using errcode = '22023',
      message = 'AE title must contain 1 to 16 characters';
  end if;

  insert into public.radiology_pacs_configurations (
    center_id,
    dicomweb_base_url,
    ae_title,
    status,
    last_test_at,
    last_test_status,
    last_test_message,
    created_at,
    updated_at
  ) values (
    requesting_center,
    next_url,
    next_ae_title,
    'configured',
    null,
    null,
    null,
    now(),
    now()
  )
  on conflict (center_id) do update
  set dicomweb_base_url = excluded.dicomweb_base_url,
      ae_title = excluded.ae_title,
      status = 'configured',
      last_test_at = null,
      last_test_status = null,
      last_test_message = null,
      updated_at = now();

  return jsonb_build_object(
    'dicomweb_base_url', next_url,
    'ae_title', next_ae_title,
    'status', 'configured',
    'last_test_at', null,
    'last_test_status', null,
    'last_test_message', null
  );
end;
$$;

create or replace function public.mark_radiology_pacs_test(
  p_status text,
  p_http_status integer,
  p_message text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
  next_message text := nullif(trim(coalesce(p_message, '')), '');
begin
  if auth.role() is distinct from 'authenticated'
    or requesting_center is null
    or length(trim(requesting_center)) = 0
    or auth.jwt() ->> 'app_role' is distinct from 'radiology' then
    raise exception using errcode = '42501',
      message = 'Radiology PACS test changes require an authenticated center';
  end if;
  if p_status not in ('connected', 'test_failed') then
    raise exception using errcode = '22023',
      message = 'Invalid PACS test status';
  end if;
  if p_http_status is not null
    and (p_http_status not between 0 and 599) then
    raise exception using errcode = '22023',
      message = 'Invalid PACS HTTP test status';
  end if;
  if next_message is not null and length(next_message) > 500 then
    raise exception using errcode = '22023',
      message = 'PACS test message is too long';
  end if;
  if not exists (
    select 1
    from public.profiles p
    where p.user_id = requesting_center
      and p.category = 'radiology'
      and p.app_role = 'radiology'
      and p.status = 'ready'
  ) then
    raise exception using errcode = 'P0001',
      message = 'Ready radiology center profile not found';
  end if;
  if not exists (
    select 1
    from public.radiology_pacs_configurations
    where center_id = requesting_center
  ) then
    raise exception using errcode = 'P0001',
      message = 'Radiology PACS configuration not found';
  end if;

  update public.radiology_pacs_configurations
  set status = p_status,
      last_test_at = now(),
      last_test_status = p_http_status,
      last_test_message = next_message,
      updated_at = now()
  where center_id = requesting_center;

  return jsonb_build_object(
    'status', p_status,
    'last_test_at', now(),
    'last_test_status', p_http_status,
    'last_test_message', next_message
  );
end;
$$;

revoke all on function public.get_radiology_pacs_configuration()
  from public, anon, authenticated;
grant execute on function public.get_radiology_pacs_configuration()
  to authenticated;

revoke all on function public.save_radiology_pacs_configuration(text, text)
  from public, anon, authenticated;
grant execute on function public.save_radiology_pacs_configuration(text, text)
  to authenticated;

revoke all on function public.mark_radiology_pacs_test(text, integer, text)
  from public, anon, authenticated;
grant execute on function public.mark_radiology_pacs_test(text, integer, text)
  to authenticated;
