alter table public.profiles
  add column patient_code text,
  add column professional_code text;

update public.profiles
set patient_code = 'DZ-' || upper(substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 12))
where category = 'patient' and patient_code is null;

update public.profiles
set professional_code = 'DZL-' || upper(substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 12))
where category in ('doctor', 'lab', 'pharmacy') and professional_code is null;

create unique index profiles_patient_code_unique
  on public.profiles (patient_code)
  where patient_code is not null;

create unique index profiles_professional_code_unique
  on public.profiles (professional_code)
  where professional_code is not null;

create function public.assign_profile_codes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.category = 'patient' and new.patient_code is null then
    new.patient_code := 'DZ-' || upper(substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 12));
  end if;

  if new.category in ('doctor', 'lab', 'pharmacy') and new.professional_code is null then
    new.professional_code := 'DZL-' || upper(substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 12));
  end if;

  return new;
end;
$$;

create trigger profiles_assign_public_codes
  before insert on public.profiles
  for each row execute function public.assign_profile_codes();

create table public.patient_lab_links (
  id uuid primary key default gen_random_uuid(),
  patient_id text not null references public.profiles(user_id) on delete cascade,
  lab_id text not null references public.profiles(user_id) on delete cascade,
  consent_status text not null check (consent_status in ('active', 'revoked')),
  consented_at timestamptz not null default now(),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (patient_id, lab_id),
  check ((consent_status = 'active' and revoked_at is null) or
         (consent_status = 'revoked' and revoked_at is not null))
);

create table public.lab_results (
  id uuid primary key default gen_random_uuid(),
  patient_id text not null references public.profiles(user_id) on delete cascade,
  lab_id text not null references public.profiles(user_id) on delete restrict,
  test_type text not null check (length(trim(test_type)) between 1 and 120),
  tested_at date not null,
  structured_values jsonb not null default '{}'::jsonb
    check (jsonb_typeof(structured_values) = 'object'),
  file_path text,
  file_sha256 text,
  visibility text not null default 'visible'
    check (visibility in ('visible', 'hidden', 'declined')),
  created_at timestamptz not null default now(),
  check ((file_path is null and file_sha256 is null) or
         (file_path is not null and file_sha256 ~ '^[a-f0-9]{64}$'))
);

create index lab_results_patient_tested_at_idx
  on public.lab_results (patient_id, tested_at desc);

create index lab_results_lab_created_at_idx
  on public.lab_results (lab_id, created_at desc);

create table public.share_codes (
  id uuid primary key default gen_random_uuid(),
  patient_id text not null references public.profiles(user_id) on delete cascade,
  code_hash text not null unique check (code_hash ~ '^[a-f0-9]{64}$'),
  scope uuid[] not null check (cardinality(scope) between 1 and 50),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (expires_at > created_at)
);

create index share_codes_patient_created_at_idx
  on public.share_codes (patient_id, created_at desc);

create table public.access_log (
  id uuid primary key default gen_random_uuid(),
  result_id uuid not null references public.lab_results(id) on delete cascade,
  patient_id text not null references public.profiles(user_id) on delete cascade,
  viewer_id text not null references public.profiles(user_id) on delete cascade,
  viewer_role text not null check (viewer_role in ('patient', 'doctor', 'lab', 'pharmacy', 'admin')),
  viewed_at timestamptz not null default now()
);

create index access_log_patient_viewed_at_idx
  on public.access_log (patient_id, viewed_at desc);

create table public.share_lookup_limits (
  viewer_id text primary key,
  window_started_at timestamptz not null,
  attempt_count integer not null check (attempt_count > 0)
);

create table public.lab_upload_limits (
  lab_id text primary key references public.profiles(user_id) on delete cascade,
  window_started_at timestamptz not null,
  attempt_count integer not null check (attempt_count > 0)
);

alter table public.patient_lab_links enable row level security;
alter table public.lab_results enable row level security;
alter table public.share_codes enable row level security;
alter table public.access_log enable row level security;
alter table public.share_lookup_limits enable row level security;
alter table public.lab_upload_limits enable row level security;

revoke all on public.patient_lab_links, public.lab_results, public.share_codes,
  public.access_log, public.share_lookup_limits, public.lab_upload_limits from public, anon, authenticated;
grant all on public.patient_lab_links, public.lab_results, public.share_codes,
  public.access_log, public.share_lookup_limits, public.lab_upload_limits to service_role;

grant select on public.patient_lab_links to authenticated;
grant select on public.lab_results to authenticated;
grant update (visibility) on public.lab_results to authenticated;
grant select on public.share_codes to authenticated;
grant update (revoked_at) on public.share_codes to authenticated;
grant select on public.access_log to authenticated;
grant select (patient_code, professional_code) on public.profiles to authenticated;

create policy "Patients and linked verified labs can read lab links"
  on public.patient_lab_links for select
  to authenticated
  using (
    patient_id = (auth.jwt() ->> 'sub')
    or (
      lab_id = (auth.jwt() ->> 'sub')
      and consent_status = 'active'
      and exists (
        select 1
        from public.profiles p
        where p.user_id = lab_id
          and p.category = 'lab'
          and p.status = 'ready'
      )
    )
  );

create policy "Patients can read their own lab results"
  on public.lab_results for select
  to authenticated
  using (patient_id = (auth.jwt() ->> 'sub'));

create policy "Verified labs can read results they created"
  on public.lab_results for select
  to authenticated
  using (
    lab_id = (auth.jwt() ->> 'sub')
    and exists (
      select 1 from public.patient_lab_links l
      where l.patient_id = lab_results.patient_id
        and l.lab_id = lab_results.lab_id
        and l.consent_status = 'active'
    )
    and exists (
      select 1 from public.profiles p
      where p.user_id = lab_id and p.category = 'lab' and p.status = 'ready'
    )
  );

create policy "Patients can change visibility of their own results"
  on public.lab_results for update
  to authenticated
  using (patient_id = (auth.jwt() ->> 'sub'))
  with check (patient_id = (auth.jwt() ->> 'sub'));

create policy "Patients can read their own share codes"
  on public.share_codes for select
  to authenticated
  using (patient_id = (auth.jwt() ->> 'sub'));

create policy "Patients can revoke their own share codes"
  on public.share_codes for update
  to authenticated
  using (patient_id = (auth.jwt() ->> 'sub'))
  with check (
    patient_id = (auth.jwt() ->> 'sub')
    and revoked_at is not null
  );

create policy "Patients can read access to their results"
  on public.access_log for select
  to authenticated
  using (patient_id = (auth.jwt() ->> 'sub'));

create or replace function public.connect_patient_to_lab(p_lab_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_patient text := auth.jwt() ->> 'sub';
  target_lab text;
begin
  if auth.jwt() ->> 'app_role' is distinct from 'patient' then
    raise exception using errcode = '42501', message = 'يمكن للمريض فقط منح المختبر إذناً';
  end if;

  if requesting_patient is null or p_lab_code is null or length(trim(p_lab_code)) > 40 then
    raise exception using errcode = '22023', message = 'رمز المختبر غير صالح';
  end if;

  if not exists (
    select 1 from public.profiles p
    where p.user_id = requesting_patient
      and p.category = 'patient'
      and p.status = 'ready'
  ) then
    raise exception using errcode = '42501', message = 'ملف المريض غير نشط';
  end if;

  select p.user_id into target_lab
  from public.profiles p
  where p.professional_code = upper(trim(p_lab_code))
    and p.category = 'lab'
    and p.status = 'ready';

  if target_lab is null then
    raise exception using errcode = 'P0001', message = 'لم يُعثر على رمز مختبر موثّق';
  end if;

  insert into public.patient_lab_links (patient_id, lab_id, consent_status, consented_at, revoked_at)
  values (requesting_patient, target_lab, 'active', now(), null)
  on conflict (patient_id, lab_id) do update
    set consent_status = 'active', consented_at = now(), revoked_at = null;
end;
$$;

create or replace function public.find_linked_patient(p_identifier text)
returns table (patient_id text, full_name text, patient_code text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_lab text := auth.jwt() ->> 'sub';
  normalized_identifier text := trim(p_identifier);
begin
  if auth.jwt() ->> 'app_role' is distinct from 'lab' then
    raise exception using errcode = '42501', message = 'يمكن للمختبر فقط البحث عن المرضى';
  end if;

  if requesting_lab is null or normalized_identifier is null or length(normalized_identifier) not between 4 and 160 then
    raise exception using errcode = '22023', message = 'أدخل رقم هاتف أو رمز مريض صالحاً';
  end if;

  if not exists (
    select 1 from public.profiles p
    where p.user_id = requesting_lab and p.category = 'lab' and p.status = 'ready'
  ) then
    raise exception using errcode = '42501', message = 'حساب المختبر غير موثّق';
  end if;

  return query
  select p.user_id, p.full_name, p.patient_code
  from public.profiles p
  join public.patient_lab_links l
    on l.patient_id = p.user_id
   and l.lab_id = requesting_lab
   and l.consent_status = 'active'
  where p.category = 'patient'
    and (p.patient_code = upper(normalized_identifier) or p.phone = normalized_identifier)
  limit 1;
end;
$$;

create or replace function public.create_lab_result_if_consented(
  p_patient_id text,
  p_lab_id text,
  p_test_type text,
  p_tested_at date,
  p_structured_values jsonb,
  p_file_path text,
  p_file_sha256 text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_result_id uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'يتطلب إنشاء نتيجة المختبر صلاحية الخدمة';
  end if;

  if p_test_type is null or length(trim(p_test_type)) not between 1 and 120
     or p_patient_id is null
     or p_lab_id is null
     or p_tested_at is null
     or p_structured_values is null
     or jsonb_typeof(p_structured_values) is distinct from 'object'
     or (p_file_path is null and p_structured_values = '{}'::jsonb)
     or ((p_file_path is null) is distinct from (p_file_sha256 is null))
     or (p_file_path is not null and (
       p_file_sha256 !~ '^[a-f0-9]{64}$'
       or p_file_path !~ '^[0-9a-f-]{36}\.pdf$'
     ))
     or (p_file_path is null and p_file_sha256 is not null) then
    raise exception using errcode = '22023', message = 'بيانات نتيجة المختبر غير صالحة';
  end if;

  if not exists (
    select 1 from public.profiles p
    where p.user_id = p_lab_id and p.category = 'lab' and p.status = 'ready'
  ) or not exists (
    select 1 from public.profiles p
    where p.user_id = p_patient_id and p.category = 'patient' and p.status = 'ready'
  ) then
    raise exception using errcode = '42501', message = 'حساب المختبر أو المريض غير نشط';
  end if;

  if not exists (
    select 1 from public.patient_lab_links l
    where l.patient_id = p_patient_id
      and l.lab_id = p_lab_id
      and l.consent_status = 'active'
  ) then
    raise exception using errcode = '42501', message = 'لا توجد موافقة نشطة من المريض لهذا المختبر';
  end if;

  insert into public.lab_results (
    patient_id, lab_id, test_type, tested_at, structured_values, file_path, file_sha256
  )
  values (
    p_patient_id, p_lab_id, trim(p_test_type), p_tested_at,
    p_structured_values, p_file_path, p_file_sha256
  )
  returning id into new_result_id;

  return new_result_id;
end;
$$;

create or replace function public.revoke_patient_lab_access(p_lab_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_patient text := auth.jwt() ->> 'sub';
begin
  if auth.jwt() ->> 'app_role' is distinct from 'patient' then
    raise exception using errcode = '42501', message = 'يمكن للمريض فقط إلغاء إذن المختبر';
  end if;

  update public.patient_lab_links
  set consent_status = 'revoked', revoked_at = now()
  where patient_id = requesting_patient
    and lab_id = p_lab_id
    and consent_status = 'active';

  if not found then
    raise exception using errcode = 'P0001', message = 'لا توجد موافقة نشطة لهذا المختبر';
  end if;
end;
$$;

create or replace function public.create_patient_share_code(
  p_code_hash text,
  p_scope uuid[],
  p_expires_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_patient text := auth.jwt() ->> 'sub';
  new_share_id uuid;
  scope_count integer;
begin
  if auth.jwt() ->> 'app_role' is distinct from 'patient' then
    raise exception using errcode = '42501', message = 'يمكن للمريض فقط إنشاء رموز المشاركة';
  end if;

  if not exists (
    select 1 from public.profiles p
    where p.user_id = requesting_patient
      and p.category = 'patient'
      and p.status = 'ready'
  ) then
    raise exception using errcode = '42501', message = 'ملف المريض غير نشط';
  end if;

  if p_code_hash is null
     or p_code_hash !~ '^[a-f0-9]{64}$'
     or p_scope is null
     or cardinality(p_scope) not between 1 and 50
     or p_expires_at is null
     or p_expires_at <= now()
     or p_expires_at > now() + interval '7 days' then
    raise exception using errcode = '22023', message = 'بيانات رمز المشاركة غير صالحة';
  end if;

  select count(distinct selected_id)::integer into scope_count
  from unnest(p_scope) as scopes(selected_id);

  if scope_count <> cardinality(p_scope) or (
    select count(*) from public.lab_results r
    where r.id = any(p_scope)
      and r.patient_id = requesting_patient
      and r.visibility = 'visible'
  ) <> cardinality(p_scope) then
    raise exception using errcode = '42501', message = 'يجب أن يقتصر نطاق المشاركة على نتائج مرئية يملكها المريض';
  end if;

  insert into public.share_codes (patient_id, code_hash, scope, expires_at)
  values (requesting_patient, p_code_hash, p_scope, p_expires_at)
  returning id into new_share_id;

  return new_share_id;
end;
$$;

create or replace function public.resolve_patient_share_code(p_code_hash text)
returns table (
  result_id uuid,
  test_type text,
  tested_at date,
  structured_values jsonb,
  lab_name text,
  has_file boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  current_window timestamptz := date_trunc('minute', now());
  attempt_count integer;
  resolved_code public.share_codes%rowtype;
begin
  if auth.jwt() ->> 'app_role' is distinct from 'doctor' then
    raise exception using errcode = '42501', message = 'يمكن للطبيب فقط فتح رموز مشاركة المرضى';
  end if;

  if requesting_doctor is null or not exists (
    select 1 from public.profiles p
    where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
  ) then
    raise exception using errcode = '42501', message = 'حساب الطبيب غير موثّق';
  end if;

  insert into public.share_lookup_limits as limits (viewer_id, window_started_at, attempt_count)
  values (requesting_doctor, current_window, 1)
  on conflict (viewer_id) do update
    set window_started_at = case
          when limits.window_started_at < current_window then current_window
          else limits.window_started_at
        end,
        attempt_count = case
          when limits.window_started_at < current_window then 1
          else limits.attempt_count + 1
        end
  returning limits.attempt_count into attempt_count;

  if attempt_count > 10 then
    return;
  end if;

  if p_code_hash is null or p_code_hash !~ '^[a-f0-9]{64}$' then
    raise exception using errcode = 'P0001', message = 'رمز المشاركة غير صالح أو منتهي أو ملغى';
  end if;

  select c.* into resolved_code
  from public.share_codes c
  where c.code_hash = p_code_hash
    and c.revoked_at is null
    and c.expires_at > now();

  if not found then
    raise exception using errcode = 'P0001', message = 'رمز المشاركة غير صالح أو منتهي أو ملغى';
  end if;

  insert into public.access_log (result_id, patient_id, viewer_id, viewer_role)
  select r.id, resolved_code.patient_id, requesting_doctor, 'doctor'
  from public.lab_results r
  where r.id = any(resolved_code.scope)
    and r.patient_id = resolved_code.patient_id
    and r.visibility = 'visible';

  return query
  select r.id, r.test_type, r.tested_at, r.structured_values, lab.full_name, r.file_path is not null
  from public.lab_results r
  join public.profiles lab on lab.user_id = r.lab_id
  where r.id = any(resolved_code.scope)
    and r.patient_id = resolved_code.patient_id
    and r.visibility = 'visible'
  order by r.tested_at desc;
end;
$$;

create or replace function public.claim_lab_upload_slot(p_lab_id text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_window timestamptz := date_trunc('hour', now());
  upload_count integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'يتطلب تطبيق حد الرفع صلاحية الخدمة';
  end if;

  if not exists (
    select 1 from public.profiles p
    where p.user_id = p_lab_id and p.category = 'lab' and p.status = 'ready'
  ) then
    return false;
  end if;

  insert into public.lab_upload_limits as limits (lab_id, window_started_at, attempt_count)
  values (p_lab_id, current_window, 1)
  on conflict (lab_id) do update
    set window_started_at = case
          when limits.window_started_at < current_window then current_window
          else limits.window_started_at
        end,
        attempt_count = case
          when limits.window_started_at < current_window then 1
          else limits.attempt_count + 1
        end
  returning limits.attempt_count into upload_count;

  return upload_count <= 20;
end;
$$;

revoke all on function public.assign_profile_codes() from public, anon, authenticated;
revoke all on function public.connect_patient_to_lab(text) from public, anon;
revoke all on function public.find_linked_patient(text) from public, anon;
revoke all on function public.create_lab_result_if_consented(text, text, text, date, jsonb, text, text) from public, anon, authenticated;
revoke all on function public.revoke_patient_lab_access(text) from public, anon;
revoke all on function public.create_patient_share_code(text, uuid[], timestamptz) from public, anon;
revoke all on function public.resolve_patient_share_code(text) from public, anon;
revoke all on function public.claim_lab_upload_slot(text) from public, anon, authenticated;

grant execute on function public.connect_patient_to_lab(text) to authenticated;
grant execute on function public.find_linked_patient(text) to authenticated;
grant execute on function public.create_lab_result_if_consented(text, text, text, date, jsonb, text, text) to service_role;
grant execute on function public.revoke_patient_lab_access(text) to authenticated;
grant execute on function public.create_patient_share_code(text, uuid[], timestamptz) to authenticated;
grant execute on function public.resolve_patient_share_code(text) to authenticated;
grant execute on function public.claim_lab_upload_slot(text) to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('medical-results', 'medical-results', false, 15728640, array['application/pdf'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'lab_results'
     ) then
    alter publication supabase_realtime add table public.lab_results;
  end if;
end;
$$;
