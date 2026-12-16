-- Phase 5: public hospital registration. Public hospitals use an administrative
-- file (supervising authority, director, requester authority) and never any
-- commercial-company document, subscription, trial or payment.

create table public.facility_public_profiles (
  facility_id uuid primary key references public.healthcare_facilities(id) on delete cascade,
  supervising_authority text not null default '' check (length(supervising_authority) <= 200),
  director_name text not null default '' check (length(director_name) <= 160),
  administrative_manager text not null default '' check (length(administrative_manager) <= 160),
  it_manager text not null default '' check (length(it_manager) <= 160),
  requester_name text not null default '' check (length(requester_name) <= 160),
  requester_title text not null default '' check (length(requester_title) <= 120),
  requester_phone text not null default '' check (length(requester_phone) <= 32),
  requester_email text not null default '' check (length(requester_email) <= 160)
);
alter table public.facility_public_profiles enable row level security;
revoke all on table public.facility_public_profiles from public, anon, authenticated;
grant all on table public.facility_public_profiles to service_role;

-- Editable starting point; admins decide what is required.
insert into public.facility_document_requirements (facility_type, doc_type, label, condition_note, required, sort_order) values
  ('hospital_public', 'creation_act', 'النص الرسمي لإنشاء المؤسسة أو وثيقة تثبت وجودها', '', true, 10),
  ('hospital_public', 'official_identification', 'وثيقة التعريف الرسمية للمؤسسة', '', true, 20),
  ('hospital_public', 'director_appointment', 'مقرر تعيين المدير', '', true, 30),
  ('hospital_public', 'requester_authority', 'ما يثبت صفة وتفويض طالب إنشاء الحساب', '', true, 40),
  ('hospital_public', 'address_attestation', 'وثيقة رسمية تثبت العنوان', '', true, 50),
  ('hospital_public', 'complementary_documents', 'وثائق إدارية تكميلية', 'عند الطلب', false, 60)
on conflict (facility_type, doc_type) do nothing;

create or replace function public.save_facility_draft(p_owner_id text, p_facility_type text, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  f public.healthcare_facilities;
  g jsonb := p_data -> 'general';
  l jsonb := p_data -> 'legal';
  d jsonb := p_data -> 'director';
  s jsonb := p_data -> 'services';
  h jsonb := p_data -> 'hospital';
  pu jsonb := p_data -> 'public';
  svc_code text;
  svc public.facility_service_catalog;
  expected_category text;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Facility registration requires the service role';
  end if;
  if p_facility_type is null or p_facility_type not in ('clinic_private', 'hospital_private', 'hospital_public') then
    raise exception using errcode = '22023', message = 'Unsupported facility type';
  end if;
  expected_category := case when p_facility_type = 'clinic_private' then 'clinic' else 'hospital' end;
  if not exists (
    select 1 from public.profiles
    where user_id = p_owner_id and category::text = expected_category and status <> 'blocked'
  ) then
    raise exception using errcode = '42501', message = 'The account category does not match the facility type';
  end if;

  select * into f from public.healthcare_facilities where owner_id = p_owner_id for update;
  if not found then
    insert into public.healthcare_facilities (owner_id, facility_type)
    values (p_owner_id, p_facility_type) returning * into f;
    insert into public.facility_legal_profiles (facility_id) values (f.id);
    insert into public.facility_directors (facility_id) values (f.id);
    insert into public.facility_public_profiles (facility_id) values (f.id);
    insert into public.facility_members (facility_id, user_id, role)
    values (f.id, p_owner_id, 'institution_owner');
    insert into public.facility_audit_logs (facility_id, actor_id, action, to_status)
    values (f.id, p_owner_id, 'created', 'DRAFT');
  elsif f.facility_type is distinct from p_facility_type then
    raise exception using errcode = '22023', message = 'The facility type cannot be changed';
  end if;
  if f.verification_status not in ('DRAFT', 'DOCUMENTS_REQUIRED') then
    raise exception using errcode = 'P0001', message = 'Facility file is locked while under review';
  end if;

  if g is not null then
    update public.healthcare_facilities set
      official_name = trim(coalesce(g ->> 'official_name', '')),
      commercial_name = trim(coalesce(g ->> 'commercial_name', '')),
      description = trim(coalesce(g ->> 'description', '')),
      facility_kind = trim(coalesce(g ->> 'facility_kind', '')),
      address = trim(coalesce(g ->> 'address', '')),
      wilaya = nullif(trim(coalesce(g ->> 'wilaya', '')), ''),
      commune = trim(coalesce(g ->> 'commune', '')),
      postal_code = trim(coalesce(g ->> 'postal_code', '')),
      latitude = nullif(trim(coalesce(g ->> 'latitude', '')), '')::numeric,
      longitude = nullif(trim(coalesce(g ->> 'longitude', '')), '')::numeric,
      phone = trim(coalesce(g ->> 'phone', '')),
      phone_secondary = trim(coalesce(g ->> 'phone_secondary', '')),
      contact_email = trim(coalesce(g ->> 'contact_email', '')),
      website = trim(coalesce(g ->> 'website', '')),
      working_hours = trim(coalesce(g ->> 'working_hours', '')),
      updated_at = now()
    where id = f.id;
  end if;

  if h is not null then
    if p_facility_type not in ('hospital_private', 'hospital_public') then
      raise exception using errcode = '22023', message = 'Hospital details only apply to hospitals';
    end if;
    update public.healthcare_facilities set
      bed_capacity = nullif(trim(coalesce(h ->> 'bed_capacity', '')), '')::integer,
      room_count = nullif(trim(coalesce(h ->> 'room_count', '')), '')::integer,
      building_count = nullif(trim(coalesce(h ->> 'building_count', '')), '')::integer,
      has_emergency = coalesce((h ->> 'has_emergency')::boolean, false),
      has_operating_theatre = coalesce((h ->> 'has_operating_theatre')::boolean, false),
      technical_platform = trim(coalesce(h ->> 'technical_platform', '')),
      updated_at = now()
    where id = f.id;
  end if;

  if pu is not null then
    if p_facility_type <> 'hospital_public' then
      raise exception using errcode = '22023', message = 'Public details only apply to public hospitals';
    end if;
    update public.facility_public_profiles set
      supervising_authority = trim(coalesce(pu ->> 'supervising_authority', '')),
      director_name = trim(coalesce(pu ->> 'director_name', '')),
      administrative_manager = trim(coalesce(pu ->> 'administrative_manager', '')),
      it_manager = trim(coalesce(pu ->> 'it_manager', '')),
      requester_name = trim(coalesce(pu ->> 'requester_name', '')),
      requester_title = trim(coalesce(pu ->> 'requester_title', '')),
      requester_phone = trim(coalesce(pu ->> 'requester_phone', '')),
      requester_email = trim(coalesce(pu ->> 'requester_email', ''))
    where facility_id = f.id;
  end if;

  if l is not null then
    update public.facility_legal_profiles set
      legal_form = trim(coalesce(l ->> 'legal_form', '')),
      company_name = trim(coalesce(l ->> 'company_name', '')),
      owner_name = trim(coalesce(l ->> 'owner_name', '')),
      legal_representative = trim(coalesce(l ->> 'legal_representative', '')),
      general_director = trim(coalesce(l ->> 'general_director', '')),
      headquarters_address = trim(coalesce(l ->> 'headquarters_address', '')),
      commercial_register = trim(coalesce(l ->> 'commercial_register', '')),
      nif = trim(coalesce(l ->> 'nif', '')),
      nis = trim(coalesce(l ->> 'nis', '')),
      other_identifiers = trim(coalesce(l ->> 'other_identifiers', ''))
    where facility_id = f.id;
  end if;

  if d is not null then
    update public.facility_directors set
      full_name = trim(coalesce(d ->> 'full_name', '')),
      specialty = trim(coalesce(d ->> 'specialty', '')),
      order_number = trim(coalesce(d ->> 'order_number', '')),
      phone = trim(coalesce(d ->> 'phone', '')),
      email = trim(coalesce(d ->> 'email', '')),
      diploma = trim(coalesce(d ->> 'diploma', ''))
    where facility_id = f.id;
  end if;

  if s is not null then
    if jsonb_typeof(s -> 'codes') is distinct from 'array' then
      raise exception using errcode = '22023', message = 'Invalid services';
    end if;
    for svc_code in select jsonb_array_elements_text(s -> 'codes') loop
      select * into svc from public.facility_service_catalog
      where code = svc_code and enabled and p_facility_type = any (applies_to);
      if not found then
        raise exception using errcode = '22023', message = 'Unknown service';
      end if;
    end loop;
    delete from public.facility_services
    where facility_id = f.id
      and status in ('declared', 'pending_authorization')
      and service_code not in (select jsonb_array_elements_text(s -> 'codes'));
    insert into public.facility_services (facility_id, service_code, status)
    select f.id, c.code, case when c.requires_authorization then 'pending_authorization' else 'declared' end
    from public.facility_service_catalog c
    where c.code in (select jsonb_array_elements_text(s -> 'codes'))
    on conflict (facility_id, service_code) do nothing;
    update public.healthcare_facilities
    set other_services = trim(coalesce(s ->> 'other', '')), updated_at = now()
    where id = f.id;
  end if;

  return f.id;
end;
$$;

create or replace function public.submit_facility_for_review(p_owner_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  f public.healthcare_facilities;
  l public.facility_legal_profiles;
  d public.facility_directors;
  pu public.facility_public_profiles;
  missing text[] := '{}';
  req record;
  previous_status text;
  noun text;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Facility submission requires the service role';
  end if;
  select * into f from public.healthcare_facilities where owner_id = p_owner_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Facility not found';
  end if;
  if f.verification_status not in ('DRAFT', 'DOCUMENTS_REQUIRED') then
    raise exception using errcode = 'P0001', message = 'Facility file is not editable';
  end if;
  select * into l from public.facility_legal_profiles where facility_id = f.id;
  select * into d from public.facility_directors where facility_id = f.id;
  select * into pu from public.facility_public_profiles where facility_id = f.id;
  noun := case when f.facility_type = 'clinic_private' then 'العيادة' else 'المستشفى' end;

  if f.official_name = '' then missing := missing || ('اسم ' || noun || ' الرسمي'); end if;
  if f.address = '' then missing := missing || 'العنوان'; end if;
  if f.wilaya is null then missing := missing || 'الولاية'; end if;
  if f.commune = '' then missing := missing || 'البلدية'; end if;
  if f.phone = '' then missing := missing || 'الهاتف الرئيسي'; end if;
  if f.contact_email = '' then missing := missing || 'البريد المهني'; end if;
  if f.facility_type <> 'hospital_public' then
    if l.legal_form = '' then missing := missing || 'الشكل القانوني'; end if;
    if l.legal_representative = '' then missing := missing || 'الممثل القانوني'; end if;
  end if;
  if f.facility_type = 'hospital_private' and l.general_director = '' then
    missing := missing || 'المدير العام';
  end if;
  if f.facility_type <> 'clinic_private' and f.bed_capacity is null then
    missing := missing || 'السعة بالأسرّة';
  end if;
  if f.facility_type = 'hospital_public' then
    if pu.supervising_authority = '' then missing := missing || 'الجهة الوصية'; end if;
    if pu.director_name = '' then missing := missing || 'اسم مدير المؤسسة'; end if;
    if pu.requester_name = '' then missing := missing || 'اسم طالب إنشاء الحساب'; end if;
    if pu.requester_phone = '' then missing := missing || 'هاتف طالب إنشاء الحساب'; end if;
  elsif d.full_name = '' or d.order_number = '' then
    missing := missing || 'بيانات المدير التقني (الاسم ورقم هيئة الأطباء)';
  end if;
  if not exists (select 1 from public.facility_services where facility_id = f.id) then
    missing := missing || 'خدمة طبية واحدة على الأقل';
  end if;
  for req in
    select r.doc_type, r.label from public.facility_document_requirements r
    where r.facility_type = f.facility_type and r.enabled and r.required
    order by r.sort_order
  loop
    if not exists (
      select 1 from public.facility_documents x
      where x.facility_id = f.id and x.doc_type = req.doc_type and x.status <> 'rejected'
    ) then
      missing := missing || req.label;
    end if;
  end loop;

  if array_length(missing, 1) is not null then
    return jsonb_build_object('submitted', false, 'missing', to_jsonb(missing));
  end if;

  previous_status := f.verification_status;
  update public.healthcare_facilities
  set verification_status = 'PENDING_REVIEW', submitted_at = now(), updated_at = now()
  where id = f.id;
  insert into public.facility_audit_logs (facility_id, actor_id, action, from_status, to_status)
  values (f.id, p_owner_id, 'submitted', previous_status, 'PENDING_REVIEW');
  insert into public.facility_notifications (recipient_id, facility_id, title, message, event_key)
  values (
    p_owner_id, f.id, 'تم استلام ملف مؤسستك',
    case when f.facility_type = 'clinic_private'
      then 'استلمت الإدارة ملف التحقق، وستراجعه وتخبرك بالنتيجة هنا. لا يبدأ أي اشتراك أو تجربة قبل الاعتماد.'
      else 'استلمت الإدارة ملف التحقق، وستراجعه وتخبرك بالنتيجة هنا.' end,
    'submitted-' || extract(epoch from now())::bigint::text
  );
  return jsonb_build_object('submitted', true, 'missing', '[]'::jsonb);
end;
$$;

drop function if exists public.get_my_facility(text);

create or replace function public.get_my_facility(p_owner_id text, p_facility_type text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  f public.healthcare_facilities;
  effective_type text;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Facility access requires the service role';
  end if;
  select * into f from public.healthcare_facilities where owner_id = p_owner_id;
  effective_type := coalesce(f.facility_type, p_facility_type, 'clinic_private');
  if effective_type not in ('clinic_private', 'hospital_private', 'hospital_public') then
    effective_type := 'clinic_private';
  end if;
  return jsonb_build_object(
    'facility', case when f.id is null then null else to_jsonb(f) - 'owner_id' - 'logo_path' end,
    'facility_type', effective_type,
    'has_logo', f.logo_path is not null,
    'legal', (select to_jsonb(l) - 'facility_id' from public.facility_legal_profiles l where l.facility_id = f.id),
    'public', (select to_jsonb(u) - 'facility_id' from public.facility_public_profiles u where u.facility_id = f.id),
    'director', (select to_jsonb(d) - 'facility_id' from public.facility_directors d where d.facility_id = f.id),
    'services', coalesce((
      select jsonb_agg(jsonb_build_object('code', s.service_code, 'status', s.status) order by s.service_code)
      from public.facility_services s where s.facility_id = f.id
    ), '[]'::jsonb),
    'catalog', coalesce((
      select jsonb_agg(jsonb_build_object('code', c.code, 'label', c.label, 'requires_authorization', c.requires_authorization) order by c.sort_order)
      from public.facility_service_catalog c where c.enabled and effective_type = any (c.applies_to)
    ), '[]'::jsonb),
    'requirements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'doc_type', r.doc_type, 'label', r.label, 'condition_note', r.condition_note, 'required', r.required
      ) order by r.sort_order)
      from public.facility_document_requirements r where r.facility_type = effective_type and r.enabled
    ), '[]'::jsonb),
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', x.id, 'doc_type', x.doc_type, 'original_name', x.original_name, 'status', x.status,
        'admin_comment', x.admin_comment, 'uploaded_at', x.uploaded_at, 'validated_at', x.validated_at,
        'expires_at', x.expires_at
      ) order by x.uploaded_at)
      from public.facility_documents x where x.facility_id = f.id
    ), '[]'::jsonb),
    'notifications', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', n.id, 'title', n.title, 'message', n.message, 'created_at', n.created_at, 'read_at', n.read_at
      ) order by n.created_at desc)
      from (
        select * from public.facility_notifications
        where recipient_id = p_owner_id order by created_at desc limit 30
      ) n
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_my_facility(text, text) from public, anon, authenticated;
grant execute on function public.get_my_facility(text, text) to service_role;
