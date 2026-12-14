alter table public.verification_submissions
  drop constraint if exists verification_submissions_category_check;
alter table public.verification_submissions
  add constraint verification_submissions_category_check
  check (category in ('doctor', 'lab', 'pharmacy', 'radiology'));

create or replace function public.provision_profile(
  p_user_id text,
  p_email text,
  p_phone text,
  p_full_name text,
  p_category public.account_category,
  p_consent_version text,
  p_wilaya text
)
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  inserted_profile public.profiles;
  profile_status public.profile_status;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Profile provisioning requires the service role';
  end if;
  if p_user_id is null or length(trim(p_user_id)) = 0
     or p_category not in ('patient', 'doctor', 'lab', 'pharmacy', 'radiology')
     or p_consent_version is null or length(trim(p_consent_version)) = 0
     or length(trim(p_full_name)) not between 1 and 160
     or (p_wilaya is not null and length(trim(p_wilaya)) not between 2 and 80)
     or (p_wilaya is not null and not exists (
       select 1 from public.algerian_wilayas where name = trim(p_wilaya)
     )) then
    raise exception using errcode = '22023', message = 'Invalid profile details';
  end if;
  profile_status := case when p_category = 'patient' then 'ready'::public.profile_status
                         else 'pending'::public.profile_status end;
  insert into public.profiles (
    user_id, email, phone, full_name, category, app_role, status, consent_at, consent_version, wilaya
  ) values (
    p_user_id, p_email, p_phone, trim(p_full_name), p_category, p_category::text,
    profile_status, now(), trim(p_consent_version), nullif(trim(p_wilaya), '')
  ) returning * into inserted_profile;
  return inserted_profile;
end;
$$;
revoke all on function public.provision_profile(text, text, text, text, public.account_category, text, text)
  from public, anon, authenticated;
grant execute on function public.provision_profile(text, text, text, text, public.account_category, text, text)
  to service_role;

update public.profiles
set professional_code = 'DZR-' || upper(substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 12))
where category = 'radiology' and professional_code is null;

create or replace function public.assign_profile_codes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.category = 'patient' and new.patient_code is null then
    new.patient_code := 'DZ-' || upper(substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 12));
  end if;
  if new.category in ('doctor', 'lab', 'pharmacy', 'radiology') and new.professional_code is null then
    new.professional_code := case when new.category = 'radiology' then 'DZR-' else 'DZL-' end
      || upper(substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 12));
  end if;
  return new;
end;
$$;

create or replace view public.public_professional_directory
with (security_barrier = true)
as
  select full_name as display_name, category, wilaya, specialty
  from public.profiles
  where category in ('doctor', 'lab', 'pharmacy', 'radiology')
    and status = 'ready'
    and directory_visible;

create or replace function public.admin_set_directory_profile(
  p_actor_id text,
  p_user_id text,
  p_visible boolean,
  p_wilaya text,
  p_specialty text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Directory changes require the service role';
  end if;
  if p_actor_id is null or p_user_id is null
     or (p_wilaya is not null and length(trim(p_wilaya)) not between 2 and 80)
     or (p_specialty is not null and length(trim(p_specialty)) not between 2 and 120) then
    raise exception using errcode = '22023', message = 'Invalid directory profile';
  end if;
  update public.profiles set directory_visible = p_visible,
    wilaya = nullif(trim(p_wilaya), ''), specialty = nullif(trim(p_specialty), ''), updated_at = now()
  where user_id = p_user_id and category in ('doctor', 'lab', 'pharmacy', 'radiology')
    and (not p_visible or status = 'ready');
  if not found then
    raise exception using errcode = 'P0002', message = 'Professional profile not found';
  end if;
  insert into public.admin_audit_log (actor_id, action, target_id, metadata)
  values (p_actor_id, 'directory.updated', p_user_id,
    jsonb_build_object('visible', p_visible, 'wilaya_provided', nullif(trim(p_wilaya), '') is not null));
end;
$$;
revoke all on function public.admin_set_directory_profile(text, text, boolean, text, text)
  from public, anon, authenticated;
grant execute on function public.admin_set_directory_profile(text, text, boolean, text, text)
  to service_role;

create table public.doctor_radiology_orders (
  id uuid primary key default gen_random_uuid(),
  doctor_id text not null references public.profiles(user_id) on delete cascade,
  patient_id text not null references public.profiles(user_id) on delete cascade,
  consent_id uuid not null references public.doctor_patient_consents(id) on delete restrict,
  center_id text not null references public.profiles(user_id) on delete restrict,
  modality text not null check (modality in ('radiography', 'ultrasound', 'ct', 'mri', 'mammography', 'other')),
  body_region text not null check (length(trim(body_region)) between 2 and 160),
  indication text not null check (length(trim(indication)) between 2 and 1500),
  priority text not null default 'normal' check (priority in ('normal', 'urgent')),
  status text not null default 'requested'
    check (status in ('requested', 'accepted', 'scheduled', 'in_progress', 'completed', 'rejected', 'canceled', 'reviewed')),
  scheduled_at timestamptz,
  report text check (report is null or length(report) <= 6000),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index doctor_radiology_orders_doctor_idx
  on public.doctor_radiology_orders (doctor_id, created_at desc);
create index doctor_radiology_orders_center_status_idx
  on public.doctor_radiology_orders (center_id, status, created_at desc);

create table public.doctor_radiology_order_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.doctor_radiology_orders(id) on delete cascade,
  actor_id text not null references public.profiles(user_id) on delete restrict,
  action text not null check (action in ('requested', 'accepted', 'scheduled', 'in_progress', 'completed', 'rejected', 'canceled', 'reviewed')),
  created_at timestamptz not null default now()
);

alter table public.doctor_radiology_orders enable row level security;
alter table public.doctor_radiology_order_events enable row level security;
revoke all on public.doctor_radiology_orders, public.doctor_radiology_order_events
  from public, anon, authenticated;
grant all on public.doctor_radiology_orders, public.doctor_radiology_order_events
  to service_role;

create or replace function public.get_doctor_radiology_centers()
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
    raise exception using errcode = '42501', message = 'اختيار مركز الأشعة يتطلب حساب طبيب موثّق';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.user_id, 'name', p.full_name, 'wilaya', p.wilaya
    ) order by p.full_name)
    from public.profiles p
    where p.category = 'radiology' and p.status = 'ready' and p.directory_visible
  ), '[]'::jsonb);
end;
$$;

create or replace function public.create_doctor_radiology_order(
  p_consent_id uuid,
  p_center_id text,
  p_modality text,
  p_body_region text,
  p_indication text,
  p_priority text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  consent_row public.doctor_patient_consents%rowtype;
  new_order_id uuid;
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'طلب الأشعة متاح للطبيب الموثّق فقط';
  end if;
  select c.* into consent_row
  from public.doctor_patient_consents c
  where c.id = p_consent_id and c.doctor_id = requesting_doctor
    and c.purpose in ('workspace', 'consultation')
    and c.revoked_at is null and c.expires_at > now();
  if consent_row.id is null then
    raise exception using errcode = '42501', message = 'إذن المريض لطلب الأشعة غير صالح';
  end if;
  if p_center_id is null
    or not exists (
      select 1 from public.profiles center
      where center.user_id = p_center_id and center.category = 'radiology'
        and center.status = 'ready' and center.directory_visible
    )
    or p_modality is null or p_modality not in ('radiography', 'ultrasound', 'ct', 'mri', 'mammography', 'other')
    or p_body_region is null or length(trim(p_body_region)) not between 2 and 160
    or p_indication is null or length(trim(p_indication)) not between 2 and 1500
    or p_priority is null or p_priority not in ('normal', 'urgent') then
    raise exception using errcode = '22023', message = 'بيانات طلب الأشعة أو المركز غير صالحة';
  end if;
  insert into public.doctor_radiology_orders (
    doctor_id, patient_id, consent_id, center_id, modality, body_region, indication, priority
  ) values (
    requesting_doctor, consent_row.patient_id, consent_row.id, p_center_id,
    p_modality, trim(p_body_region), trim(p_indication), p_priority
  ) returning id into new_order_id;
  insert into public.doctor_radiology_order_events (order_id, actor_id, action)
  values (new_order_id, requesting_doctor, 'requested');
  return new_order_id;
end;
$$;

create or replace function public.get_doctor_radiology_orders()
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
    raise exception using errcode = '42501', message = 'عرض طلبات الأشعة متاح للطبيب الموثّق فقط';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', o.id, 'center_name', center.full_name, 'modality', o.modality,
      'body_region', o.body_region, 'indication', o.indication, 'priority', o.priority,
      'status', o.status, 'scheduled_at', o.scheduled_at, 'report', o.report,
      'created_at', o.created_at, 'reviewed_at', o.reviewed_at
    ) order by o.created_at desc)
    from public.doctor_radiology_orders o
    join public.profiles center on center.user_id = o.center_id
    where o.doctor_id = requesting_doctor
  ), '[]'::jsonb);
end;
$$;

create or replace function public.get_radiology_center_orders()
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
    raise exception using errcode = '42501', message = 'طلبات الأشعة متاحة للمركز الموثّق فقط';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', o.id, 'patient_name', patient.full_name, 'patient_code', patient.patient_code,
      'doctor_name', doctor.full_name, 'modality', o.modality, 'body_region', o.body_region,
      'indication', o.indication, 'priority', o.priority, 'status', o.status,
      'scheduled_at', o.scheduled_at, 'report', o.report, 'created_at', o.created_at
    ) order by o.created_at desc)
    from public.doctor_radiology_orders o
    join public.profiles patient on patient.user_id = o.patient_id
    join public.profiles doctor on doctor.user_id = o.doctor_id
    join public.doctor_patient_consents c on c.id = o.consent_id
    where o.center_id = requesting_center
      and c.revoked_at is null and c.expires_at > now()
  ), '[]'::jsonb);
end;
$$;

create or replace function public.update_radiology_order(
  p_order_id uuid,
  p_status text,
  p_scheduled_at timestamptz,
  p_report text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_center text := auth.jwt() ->> 'sub';
  current_status text;
  allowed_transition boolean := false;
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'radiology'
    or p_status is null or p_status not in ('accepted', 'scheduled', 'in_progress', 'completed', 'rejected')
    or coalesce(length(p_report), 0) > 6000
    or (p_status = 'completed' and coalesce(length(trim(p_report)), 0) < 2)
    or (p_status = 'scheduled' and (p_scheduled_at is null or p_scheduled_at <= now())) then
    raise exception using errcode = '22023', message = 'بيانات تحديث طلب الأشعة غير صالحة';
  end if;
  select o.status into current_status
  from public.doctor_radiology_orders o
  where o.id = p_order_id and o.center_id = requesting_center
    and exists (
      select 1 from public.profiles p
      where p.user_id = requesting_center and p.category = 'radiology' and p.status = 'ready'
    )
    and exists (
      select 1 from public.doctor_patient_consents c
      where c.id = o.consent_id and c.revoked_at is null and c.expires_at > now()
    )
  for update;
  if current_status is null then
    raise exception using errcode = '42501', message = 'طلب الأشعة غير موجود أو غير متاح لهذا المركز';
  end if;
  allowed_transition :=
    (current_status = 'requested' and p_status in ('accepted', 'rejected'))
    or (current_status = 'accepted' and p_status in ('scheduled', 'in_progress'))
    or (current_status = 'scheduled' and p_status = 'in_progress')
    or (current_status = 'in_progress' and p_status = 'completed');
  if not allowed_transition then
    raise exception using errcode = '22023', message = 'انتقال حالة طلب الأشعة غير مسموح';
  end if;
  update public.doctor_radiology_orders
  set status = p_status,
      scheduled_at = case when p_status = 'scheduled' then p_scheduled_at else scheduled_at end,
      report = case when p_status = 'completed' then trim(p_report) else report end,
      updated_at = now()
  where id = p_order_id;
  insert into public.doctor_radiology_order_events (order_id, actor_id, action)
  values (p_order_id, requesting_center, p_status);
end;
$$;

create or replace function public.cancel_doctor_radiology_order(p_order_id uuid)
returns void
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
    raise exception using errcode = '42501', message = 'إلغاء الطلب متاح للطبيب فقط';
  end if;
  update public.doctor_radiology_orders
  set status = 'canceled', updated_at = now()
  where id = p_order_id and doctor_id = requesting_doctor and status in ('requested', 'accepted');
  if not found then
    raise exception using errcode = 'P0002', message = 'الطلب غير موجود أو لم يعد قابلاً للإلغاء';
  end if;
  insert into public.doctor_radiology_order_events (order_id, actor_id, action)
  values (p_order_id, requesting_doctor, 'canceled');
end;
$$;

create or replace function public.review_doctor_radiology_order(p_order_id uuid)
returns void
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
    raise exception using errcode = '42501', message = 'مراجعة نتيجة الأشعة متاحة للطبيب فقط';
  end if;
  update public.doctor_radiology_orders
  set status = 'reviewed', reviewed_at = now(), updated_at = now()
  where id = p_order_id and doctor_id = requesting_doctor and status = 'completed';
  if not found then
    raise exception using errcode = 'P0002', message = 'النتيجة غير موجودة أو تمت مراجعتها مسبقاً';
  end if;
  insert into public.doctor_radiology_order_events (order_id, actor_id, action)
  values (p_order_id, requesting_doctor, 'reviewed');
end;
$$;

revoke all on function public.create_doctor_radiology_order(uuid, text, text, text, text, text),
  public.get_doctor_radiology_centers(), public.get_doctor_radiology_orders(), public.get_radiology_center_orders(),
  public.update_radiology_order(uuid, text, timestamptz, text),
  public.cancel_doctor_radiology_order(uuid), public.review_doctor_radiology_order(uuid)
  from public, anon, authenticated;
grant execute on function public.create_doctor_radiology_order(uuid, text, text, text, text, text),
  public.get_doctor_radiology_centers(), public.get_doctor_radiology_orders(), public.cancel_doctor_radiology_order(uuid),
  public.review_doctor_radiology_order(uuid), public.get_radiology_center_orders(),
  public.update_radiology_order(uuid, text, timestamptz, text)
  to authenticated;
