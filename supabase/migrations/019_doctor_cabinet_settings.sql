create table public.doctor_cabinet_settings (
  doctor_id text primary key references public.profiles(user_id) on delete cascade,
  clinic_name text not null default '' check (length(clinic_name) <= 160),
  address text not null default '' check (length(address) <= 300),
  map_url text not null default '' check (length(map_url) <= 500),
  working_hours jsonb not null default '{}'::jsonb check (jsonb_typeof(working_hours) = 'object'),
  consultation_duration integer not null default 30 check (consultation_duration in (15, 20, 30, 45, 60)),
  consultation_price numeric(10, 2) not null default 0 check (consultation_price between 0 and 10000000),
  services text[] not null default '{}',
  payment_methods text[] not null default '{}',
  updated_at timestamptz not null default now()
);

alter table public.doctor_cabinet_settings enable row level security;
revoke all on table public.doctor_cabinet_settings from public, anon, authenticated;

create or replace function public.get_doctor_cabinet_settings()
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
    raise exception using errcode = '42501', message = 'إعدادات العيادة متاحة للطبيب الموثّق فقط';
  end if;

  return coalesce((
    select jsonb_build_object(
      'clinic_name', s.clinic_name,
      'address', s.address,
      'map_url', s.map_url,
      'working_hours', s.working_hours,
      'consultation_duration', s.consultation_duration,
      'consultation_price', s.consultation_price,
      'services', to_jsonb(s.services),
      'payment_methods', to_jsonb(s.payment_methods),
      'updated_at', s.updated_at
    )
    from public.doctor_cabinet_settings s
    where s.doctor_id = requesting_doctor
  ), jsonb_build_object(
    'clinic_name', '',
    'address', '',
    'map_url', '',
    'working_hours', '{}'::jsonb,
    'consultation_duration', 30,
    'consultation_price', 0,
    'services', '[]'::jsonb,
    'payment_methods', '[]'::jsonb,
    'updated_at', null
  ));
end;
$$;

create or replace function public.save_doctor_cabinet_settings(
  p_clinic_name text,
  p_address text,
  p_map_url text,
  p_working_hours jsonb,
  p_consultation_duration integer,
  p_consultation_price numeric,
  p_services text[],
  p_payment_methods text[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  day_entry record;
  interval_entry jsonb;
  normalized_services text[];
  normalized_payments text[];
  normalized_hours jsonb := coalesce(p_working_hours, '{}'::jsonb);
  normalized_clinic_name text := coalesce(trim(p_clinic_name), '');
  normalized_address text := coalesce(trim(p_address), '');
  normalized_map_url text := coalesce(trim(p_map_url), '');
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_doctor and p.category = 'doctor' and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'تعديل إعدادات العيادة متاح للطبيب الموثّق فقط';
  end if;

  if length(normalized_clinic_name) > 160
    or length(normalized_address) > 300
    or length(normalized_map_url) > 500
    or (normalized_map_url <> '' and normalized_map_url !~ '^https://[^[:space:]]+$') then
    raise exception using errcode = '22023', message = 'تحقق من اسم العيادة أو العنوان أو رابط الخريطة';
  end if;

  if p_consultation_duration is null
    or p_consultation_duration not in (15, 20, 30, 45, 60)
    or p_consultation_price is null
    or p_consultation_price < 0
    or p_consultation_price > 10000000 then
    raise exception using errcode = '22023', message = 'مدة الاستشارة أو سعرها غير صالح';
  end if;

  if jsonb_typeof(normalized_hours) <> 'object' or length(normalized_hours::text) > 4000 then
    raise exception using errcode = '22023', message = 'صيغة أوقات العمل غير صالحة';
  end if;

  for day_entry in select key, value from jsonb_each(normalized_hours)
  loop
    if day_entry.key not in ('saturday', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday') then
      raise exception using errcode = '22023', message = 'يوم أو صيغة وقت عمل غير صالحة';
    end if;
    if jsonb_typeof(day_entry.value) <> 'array' then
      raise exception using errcode = '22023', message = 'صيغة وقت العمل اليومية غير صالحة';
    end if;
    if jsonb_array_length(day_entry.value) > 1 then
      raise exception using errcode = '22023', message = 'يمكن تسجيل فترة عمل واحدة يومياً حالياً';
    end if;
    for interval_entry in select value from jsonb_array_elements(day_entry.value)
    loop
      if jsonb_typeof(interval_entry) <> 'object'
        or interval_entry ->> 'start' is null
        or interval_entry ->> 'end' is null then
        raise exception using errcode = '22023', message = 'فترة الدوام تحتوي على وقت بداية أو نهاية غير صالح';
      end if;
      if interval_entry ->> 'start' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        or interval_entry ->> 'end' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
        raise exception using errcode = '22023', message = 'فترة الدوام تحتوي على وقت بداية أو نهاية غير صالح';
      end if;
      if (interval_entry ->> 'start')::time >= (interval_entry ->> 'end')::time then
        raise exception using errcode = '22023', message = 'فترة الدوام تحتوي على وقت بداية أو نهاية غير صالح';
      end if;
    end loop;
  end loop;

  if coalesce(cardinality(p_services), 0) > 20 then
    raise exception using errcode = '22023', message = 'يسمح بتسجيل 20 خدمة كحد أقصى';
  end if;
  if exists (
    select 1 from unnest(coalesce(p_services, '{}'::text[])) as item(value)
    where item.value is null or length(trim(item.value)) not between 2 and 120
  ) then
    raise exception using errcode = '22023', message = 'اسم الخدمة يجب أن يتراوح بين حرفين و120 حرفاً';
  end if;
  select coalesce(array_agg(distinct trim(item.value)), '{}'::text[])
  into normalized_services
  from unnest(coalesce(p_services, '{}'::text[])) as item(value);

  if coalesce(cardinality(p_payment_methods), 0) > 3
    or exists (
      select 1
      from unnest(coalesce(p_payment_methods, '{}'::text[])) as item(value)
      where item.value is null or item.value not in ('cash', 'card', 'bank_transfer')
    ) then
    raise exception using errcode = '22023', message = 'طريقة دفع غير مدعومة';
  end if;
  select coalesce(array_agg(distinct item.value), '{}'::text[])
  into normalized_payments
  from unnest(coalesce(p_payment_methods, '{}'::text[])) as item(value);

  insert into public.doctor_cabinet_settings (
    doctor_id, clinic_name, address, map_url, working_hours,
    consultation_duration, consultation_price, services, payment_methods, updated_at
  ) values (
    requesting_doctor, normalized_clinic_name, normalized_address,
    normalized_map_url, normalized_hours, p_consultation_duration, p_consultation_price,
    normalized_services, normalized_payments, now()
  )
  on conflict (doctor_id) do update set
    clinic_name = excluded.clinic_name,
    address = excluded.address,
    map_url = excluded.map_url,
    working_hours = excluded.working_hours,
    consultation_duration = excluded.consultation_duration,
    consultation_price = excluded.consultation_price,
    services = excluded.services,
    payment_methods = excluded.payment_methods,
    updated_at = now();

  return public.get_doctor_cabinet_settings();
end;
$$;

revoke all on function public.get_doctor_cabinet_settings()
  from public, anon, authenticated;
grant execute on function public.get_doctor_cabinet_settings()
  to authenticated;

revoke all on function public.save_doctor_cabinet_settings(
  text, text, text, jsonb, integer, numeric, text[], text[]
) from public, anon, authenticated;
grant execute on function public.save_doctor_cabinet_settings(
  text, text, text, jsonb, integer, numeric, text[], text[]
) to authenticated;

create or replace function public.reject_new_remote_doctor_appointments()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.mode = 'remote' then
    if tg_op = 'INSERT' then
      raise exception using errcode = '22023', message = 'المواعيد عن بُعد غير متاحة؛ استخدم الرسائل النصية للتواصل';
    elsif old.mode is distinct from new.mode then
      raise exception using errcode = '22023', message = 'المواعيد عن بُعد غير متاحة؛ استخدم الرسائل النصية للتواصل';
    elsif new.status not in ('canceled', 'rejected') then
      raise exception using errcode = '22023', message = 'السجل السابق عن بُعد للقراءة فقط؛ ألغ الموعد أو تواصل عبر الرسائل';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.reject_new_remote_doctor_appointments()
  from public, anon, authenticated;

create trigger doctor_appointments_message_only_mode
before insert or update of mode on public.doctor_appointments
for each row execute function public.reject_new_remote_doctor_appointments();
