create table public.doctor_referral_consents (
  id uuid primary key default gen_random_uuid(),
  patient_id text not null references public.profiles(user_id) on delete cascade,
  doctor_id text not null references public.profiles(user_id) on delete cascade,
  code_hash text not null unique check (code_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz not null,
  used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (expires_at > created_at)
);

create index doctor_referral_consents_patient_created_idx
  on public.doctor_referral_consents (patient_id, created_at desc);
create index doctor_referral_consents_doctor_idx
  on public.doctor_referral_consents (doctor_id, used_at, revoked_at);

create table public.doctor_referrals (
  id uuid primary key default gen_random_uuid(),
  patient_id text not null references public.profiles(user_id) on delete cascade,
  source_consent_id uuid references public.doctor_patient_consents(id) on delete set null,
  referring_doctor_id text not null references public.profiles(user_id) on delete cascade,
  receiving_doctor_id text not null references public.profiles(user_id) on delete cascade,
  referral_consent_id uuid not null unique references public.doctor_referral_consents(id) on delete restrict,
  requested_specialty text not null check (length(trim(requested_specialty)) between 2 and 120),
  reason text not null check (length(trim(reason)) between 2 and 1000),
  case_summary text not null default '' check (length(case_summary) <= 3000),
  urgency text not null check (urgency in ('routine', 'urgent', 'emergency')),
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'rejected', 'revoked')),
  response_note text not null default '' check (length(response_note) <= 1000),
  responded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (referring_doctor_id <> receiving_doctor_id)
);

create index doctor_referrals_referrer_created_idx
  on public.doctor_referrals (referring_doctor_id, created_at desc);
create index doctor_referrals_recipient_status_idx
  on public.doctor_referrals (receiving_doctor_id, status, created_at desc);
create index doctor_referrals_patient_created_idx
  on public.doctor_referrals (patient_id, created_at desc);

create table public.doctor_referral_events (
  id uuid primary key default gen_random_uuid(),
  referral_id uuid not null references public.doctor_referrals(id) on delete cascade,
  actor_id text not null references public.profiles(user_id) on delete cascade,
  actor_category text not null check (actor_category in ('patient', 'doctor')),
  action text not null check (action in ('created', 'accepted', 'rejected', 'consent_revoked')),
  created_at timestamptz not null default now()
);

alter table public.doctor_referral_consents enable row level security;
alter table public.doctor_referrals enable row level security;
alter table public.doctor_referral_events enable row level security;

revoke all on table public.doctor_referral_consents, public.doctor_referrals, public.doctor_referral_events
  from public, anon, authenticated;

create or replace function public.create_doctor_referral_consent(
  p_code_hash text,
  p_doctor_code text,
  p_expires_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_patient text := auth.jwt() ->> 'sub';
  target_doctor text;
  new_consent_id uuid;
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'patient'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_patient and p.category = 'patient' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'إذن الإحالة متاح للمريض الموثّق فقط';
  end if;
  if p_code_hash is null or p_code_hash !~ '^[a-f0-9]{64}$'
    or p_doctor_code is null or length(trim(p_doctor_code)) not between 4 and 40
    or p_expires_at is null or p_expires_at <= now()
    or p_expires_at > now() + interval '24 hours' then
    raise exception using errcode = '22023', message = 'بيانات إذن الإحالة غير صالحة';
  end if;
  select p.user_id into target_doctor
  from public.profiles p
  where p.professional_code = upper(trim(p_doctor_code))
    and p.category = 'doctor' and p.status = 'ready';
  if target_doctor is null then
    raise exception using errcode = 'P0001', message = 'لم يُعثر على طبيب موثّق بهذا الرمز';
  end if;
  insert into public.doctor_referral_consents (patient_id, doctor_id, code_hash, expires_at)
  values (requesting_patient, target_doctor, p_code_hash, p_expires_at)
  returning id into new_consent_id;
  return new_consent_id;
end;
$$;

create or replace function public.get_patient_doctor_referral_consents()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_patient text := auth.jwt() ->> 'sub';
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'patient'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_patient and p.category = 'patient' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'عرض أذونات الإحالة متاح للمريض الموثّق فقط';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id,
      'doctor_name', p.full_name,
      'expires_at', c.expires_at,
      'used_at', c.used_at,
      'revoked_at', c.revoked_at,
      'created_at', c.created_at
    ) order by c.created_at desc)
    from public.doctor_referral_consents c
    join public.profiles p on p.user_id = c.doctor_id
    where c.patient_id = requesting_patient
  ), '[]'::jsonb);
end;
$$;

create or replace function public.revoke_patient_doctor_referral_consent(p_consent_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_patient text := auth.jwt() ->> 'sub';
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'patient'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_patient and p.category = 'patient' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'إلغاء إذن الإحالة متاح للمريض الموثّق فقط';
  end if;
  update public.doctor_referral_consents
  set revoked_at = now()
  where id = p_consent_id and patient_id = requesting_patient and revoked_at is null;
  if not found then
    if exists (
      select 1 from public.doctor_referral_consents c
      where c.id = p_consent_id and c.patient_id = requesting_patient
    ) then
      return;
    end if;
    raise exception using errcode = 'P0001', message = 'إذن الإحالة غير موجود';
  end if;
  update public.doctor_referrals
  set status = 'revoked', updated_at = now()
  where referral_consent_id = p_consent_id;
  insert into public.doctor_referral_events (referral_id, actor_id, actor_category, action)
  select r.id, requesting_patient, 'patient', 'consent_revoked'
  from public.doctor_referrals r
  where r.referral_consent_id = p_consent_id;
end;
$$;

create or replace function public.create_doctor_referral(
  p_source_consent_id uuid,
  p_referral_code_hash text,
  p_requested_specialty text,
  p_reason text,
  p_case_summary text,
  p_urgency text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  source_consent public.doctor_patient_consents%rowtype;
  referral_consent public.doctor_referral_consents%rowtype;
  new_referral_id uuid;
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'إنشاء الإحالة يتطلب حساب طبيب موثّق';
  end if;
  select c.* into source_consent
  from public.doctor_patient_consents c
  where c.id = p_source_consent_id and c.doctor_id = requesting_doctor
    and c.purpose in ('workspace', 'consultation')
    and c.revoked_at is null and c.expires_at > now();
  if source_consent.id is null then
    raise exception using errcode = '42501', message = 'إذن ملف المريض للطبيب المُحيل غير صالح';
  end if;
  if p_referral_code_hash is null or p_referral_code_hash !~ '^[a-f0-9]{64}$'
    or p_requested_specialty is null or length(trim(p_requested_specialty)) not between 2 and 120
    or p_reason is null or length(trim(p_reason)) not between 2 and 1000
    or coalesce(length(p_case_summary), 0) > 3000
    or p_urgency is null or p_urgency not in ('routine', 'urgent', 'emergency') then
    raise exception using errcode = '22023', message = 'بيانات الإحالة غير صالحة';
  end if;
  select c.* into referral_consent
  from public.doctor_referral_consents c
  where c.code_hash = p_referral_code_hash
    and c.patient_id = source_consent.patient_id
    and c.doctor_id <> requesting_doctor
    and c.used_at is null and c.revoked_at is null and c.expires_at > now()
  for update;
  if referral_consent.id is null then
    raise exception using errcode = '42501', message = 'رمز موافقة المريض للإحالة غير صالح أو منتهي أو مخصص لطبيب آخر';
  end if;
  insert into public.doctor_referrals (
    patient_id, source_consent_id, referring_doctor_id, receiving_doctor_id, referral_consent_id,
    requested_specialty, reason, case_summary, urgency
  ) values (
    source_consent.patient_id, source_consent.id, requesting_doctor, referral_consent.doctor_id,
    referral_consent.id, trim(p_requested_specialty), trim(p_reason),
    coalesce(trim(p_case_summary), ''), p_urgency
  ) returning id into new_referral_id;
  update public.doctor_referral_consents
  set used_at = now()
  where id = referral_consent.id;
  insert into public.doctor_referral_events (referral_id, actor_id, actor_category, action)
  values (new_referral_id, requesting_doctor, 'doctor', 'created');
  return new_referral_id;
end;
$$;

create or replace function public.get_doctor_referrals(p_direction text)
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
    raise exception using errcode = '42501', message = 'عرض الإحالات متاح للطبيب الموثّق فقط';
  end if;
  if p_direction is null or p_direction not in ('incoming', 'outgoing') then
    raise exception using errcode = '22023', message = 'اتجاه الإحالات غير صالح';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id,
      'patient_name', case
        when p_direction = 'incoming'
          or (source.id is not null and source.revoked_at is null and source.expires_at > now())
          then patient.full_name
        else 'مريض بإذن منتهٍ'
      end,
      'patient_code', case
        when p_direction = 'incoming'
          or (source.id is not null and source.revoked_at is null and source.expires_at > now())
          then patient.patient_code
        else null
      end,
      'other_doctor_name', other_doctor.full_name,
      'requested_specialty', r.requested_specialty,
      'reason', case
        when p_direction = 'incoming'
          or (source.id is not null and source.revoked_at is null and source.expires_at > now())
          then r.reason
        else 'انتهى إذن الملف المُحيل'
      end,
      'case_summary', case
        when p_direction = 'incoming'
          or (source.id is not null and source.revoked_at is null and source.expires_at > now())
          then r.case_summary
        else ''
      end,
      'urgency', case
        when p_direction = 'incoming'
          or (source.id is not null and source.revoked_at is null and source.expires_at > now())
          then r.urgency
        else 'routine'
      end,
      'source_access_active', source.id is not null and source.revoked_at is null and source.expires_at > now(),
      'status', r.status,
      'response_note', case
        when p_direction = 'incoming'
          or (source.id is not null and source.revoked_at is null and source.expires_at > now())
          then r.response_note
        else ''
      end,
      'created_at', r.created_at,
      'updated_at', r.updated_at
    ) order by r.created_at desc)
    from public.doctor_referrals r
    join public.doctor_referral_consents c on c.id = r.referral_consent_id
    join public.profiles patient on patient.user_id = r.patient_id
    left join public.doctor_patient_consents source on source.id = r.source_consent_id
    join public.profiles other_doctor
      on other_doctor.user_id = case when p_direction = 'incoming'
        then r.referring_doctor_id else r.receiving_doctor_id end
    where (
      (p_direction = 'incoming' and r.receiving_doctor_id = requesting_doctor and c.revoked_at is null)
      or (p_direction = 'outgoing' and r.referring_doctor_id = requesting_doctor)
    )
  ), '[]'::jsonb);
end;
$$;

create or replace function public.respond_to_doctor_referral(
  p_referral_id uuid,
  p_status text,
  p_response_note text
)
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
    raise exception using errcode = '42501', message = 'الرد على الإحالة يتطلب حساب طبيب موثّق';
  end if;
  if p_status is null or p_status not in ('accepted', 'rejected')
    or coalesce(length(p_response_note), 0) > 1000 then
    raise exception using errcode = '22023', message = 'بيانات الرد على الإحالة غير صالحة';
  end if;
  update public.doctor_referrals r
  set status = p_status,
    response_note = coalesce(trim(p_response_note), ''),
    responded_at = now(),
    updated_at = now()
  from public.doctor_referral_consents c
  where r.id = p_referral_id
    and r.referral_consent_id = c.id
    and r.receiving_doctor_id = requesting_doctor
    and r.status = 'pending'
    and c.revoked_at is null;
  if not found then
    raise exception using errcode = 'P0001', message = 'الإحالة غير موجودة أو لم تعد قابلة للرد';
  end if;
  insert into public.doctor_referral_events (referral_id, actor_id, actor_category, action)
  values (p_referral_id, requesting_doctor, 'doctor', p_status);
end;
$$;

revoke all on function public.create_doctor_referral_consent(text, text, timestamptz),
  public.get_patient_doctor_referral_consents(),
  public.revoke_patient_doctor_referral_consent(uuid),
  public.create_doctor_referral(uuid, text, text, text, text, text),
  public.get_doctor_referrals(text),
  public.respond_to_doctor_referral(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.create_doctor_referral_consent(text, text, timestamptz),
  public.get_patient_doctor_referral_consents(),
  public.revoke_patient_doctor_referral_consent(uuid),
  public.create_doctor_referral(uuid, text, text, text, text, text),
  public.get_doctor_referrals(text),
  public.respond_to_doctor_referral(uuid, text, text)
  to authenticated;
