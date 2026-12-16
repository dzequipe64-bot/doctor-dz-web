-- Phase 3: healthcare facilities, private-clinic registration and documents.
-- The facility type is independent from billing. Subscriptions are added in a
-- later phase and are never attached to hospitals. All access to these tables
-- goes through the `facility-registration` Edge Function (service role);
-- there is no direct client access.

create table public.healthcare_facilities (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null unique references public.profiles(user_id) on delete restrict,
  facility_type text not null check (facility_type in ('clinic_private', 'hospital_private', 'hospital_public')),
  official_name text not null default '' check (length(official_name) <= 200),
  commercial_name text not null default '' check (length(commercial_name) <= 200),
  description text not null default '' check (length(description) <= 1500),
  facility_kind text not null default '' check (length(facility_kind) <= 120),
  address text not null default '' check (length(address) <= 300),
  wilaya text references public.algerian_wilayas(name),
  commune text not null default '' check (length(commune) <= 100),
  postal_code text not null default '' check (length(postal_code) <= 16),
  latitude numeric(9, 6) check (latitude is null or latitude between -90 and 90),
  longitude numeric(9, 6) check (longitude is null or longitude between -180 and 180),
  phone text not null default '' check (length(phone) <= 32),
  phone_secondary text not null default '' check (length(phone_secondary) <= 32),
  contact_email text not null default '' check (length(contact_email) <= 160),
  website text not null default '' check (length(website) <= 200),
  working_hours text not null default '' check (length(working_hours) <= 500),
  other_services text not null default '' check (length(other_services) <= 500),
  logo_path text,
  verification_status text not null default 'DRAFT'
    check (verification_status in ('DRAFT', 'PENDING_REVIEW', 'DOCUMENTS_REQUIRED', 'APPROVED', 'REJECTED', 'SUSPENDED')),
  access_status text not null default 'INACTIVE'
    check (access_status in ('INACTIVE', 'ACTIVE', 'SUSPENDED')),
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by text,
  review_note text check (review_note is null or length(review_note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index healthcare_facilities_status_idx on public.healthcare_facilities (verification_status, submitted_at);

create table public.facility_legal_profiles (
  facility_id uuid primary key references public.healthcare_facilities(id) on delete cascade,
  legal_form text not null default '' check (length(legal_form) <= 120),
  company_name text not null default '' check (length(company_name) <= 200),
  owner_name text not null default '' check (length(owner_name) <= 160),
  legal_representative text not null default '' check (length(legal_representative) <= 160),
  headquarters_address text not null default '' check (length(headquarters_address) <= 300),
  commercial_register text not null default '' check (length(commercial_register) <= 60),
  nif text not null default '' check (length(nif) <= 40),
  nis text not null default '' check (length(nis) <= 40),
  other_identifiers text not null default '' check (length(other_identifiers) <= 300)
);

create table public.facility_directors (
  facility_id uuid primary key references public.healthcare_facilities(id) on delete cascade,
  full_name text not null default '' check (length(full_name) <= 160),
  specialty text not null default '' check (length(specialty) <= 120),
  order_number text not null default '' check (length(order_number) <= 60),
  phone text not null default '' check (length(phone) <= 32),
  email text not null default '' check (length(email) <= 160),
  diploma text not null default '' check (length(diploma) <= 200)
);

create table public.facility_service_catalog (
  code text primary key check (code ~ '^[a-z0-9_]{2,60}$'),
  label text not null check (length(label) between 2 and 120),
  requires_authorization boolean not null default false,
  applies_to text[] not null default array['clinic_private', 'hospital_private', 'hospital_public'],
  enabled boolean not null default true,
  sort_order integer not null default 100
);

insert into public.facility_service_catalog (code, label, requires_authorization, sort_order) values
  ('general_medicine', 'الطب العام', false, 10),
  ('cardiology', 'أمراض القلب', false, 20),
  ('pediatrics', 'طب الأطفال', false, 30),
  ('gynecology_obstetrics', 'أمراض النساء والتوليد', false, 40),
  ('surgery', 'الجراحة', false, 50),
  ('orthopedics', 'جراحة العظام', false, 60),
  ('dermatology', 'الأمراض الجلدية', false, 70),
  ('ophthalmology', 'طب العيون', false, 80),
  ('ent', 'الأنف والأذن والحنجرة', false, 90),
  ('neurology', 'طب الأعصاب', false, 100),
  ('intensive_care', 'الإنعاش', true, 110),
  ('emergency', 'الاستعجالات', true, 120),
  ('medical_imaging', 'التصوير الطبي', true, 130),
  ('laboratory', 'المخبر', true, 140)
on conflict (code) do nothing;

create table public.facility_services (
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  service_code text not null references public.facility_service_catalog(code),
  -- Services needing an authorization are only requested until an admin approves them.
  status text not null check (status in ('declared', 'pending_authorization', 'approved', 'rejected')),
  requested_at timestamptz not null default now(),
  primary key (facility_id, service_code)
);

create table public.facility_document_requirements (
  id uuid primary key default gen_random_uuid(),
  facility_type text not null check (facility_type in ('clinic_private', 'hospital_private', 'hospital_public')),
  doc_type text not null check (doc_type ~ '^[a-z0-9_]{2,60}$'),
  label text not null check (length(label) between 2 and 160),
  condition_note text not null default '' check (length(condition_note) <= 300),
  required boolean not null default false,
  enabled boolean not null default true,
  sort_order integer not null default 100,
  unique (facility_type, doc_type)
);

-- The required flags below are an editable starting point, not a statement of
-- what the law requires for a given clinic. Admins configure them.
insert into public.facility_document_requirements (facility_type, doc_type, label, condition_note, required, sort_order) values
  ('clinic_private', 'legal_rep_id', 'بطاقة التعريف الوطنية للممثل القانوني', '', true, 10),
  ('clinic_private', 'statutes', 'القانون الأساسي للشخص المعنوي', 'عند الاقتضاء حسب الشكل القانوني', false, 20),
  ('clinic_private', 'commercial_register', 'السجل التجاري', 'عند الاقتضاء', false, 30),
  ('clinic_private', 'nif_document', 'وثيقة رقم التعريف الجبائي (NIF)', '', false, 40),
  ('clinic_private', 'nis_document', 'وثيقة رقم التعريف الإحصائي (NIS)', 'عند الاقتضاء', false, 50),
  ('clinic_private', 'address_proof', 'وثيقة إثبات العنوان', '', true, 60),
  ('clinic_private', 'construction_authorization', 'رخصة إنجاز المؤسسة', 'عند الاقتضاء', false, 70),
  ('clinic_private', 'operating_authorization', 'رخصة الفتح والاستغلال', '', true, 80),
  ('clinic_private', 'director_documents', 'وثائق المدير التقني', '', true, 90),
  ('clinic_private', 'staff_qualifications', 'مؤهلات المهنيين الصحيين', '', false, 100),
  ('clinic_private', 'liability_insurance', 'تأمين المسؤولية المدنية', '', false, 110),
  ('clinic_private', 'internal_regulations', 'النظام الداخلي', '', false, 120),
  ('clinic_private', 'premises_compliance', 'وثائق مطابقة المحلات', '', false, 130),
  ('clinic_private', 'equipment_documents', 'وثائق التجهيزات الطبية', 'حسب النشاط', false, 140)
on conflict (facility_type, doc_type) do nothing;

create table public.facility_documents (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  doc_type text not null check (doc_type ~ '^[a-z0-9_]{2,60}$'),
  file_path text not null,
  original_name text not null check (length(original_name) between 1 and 200),
  mime_type text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png')),
  size_bytes integer not null check (size_bytes between 1 and 10485760),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  admin_comment text check (admin_comment is null or length(admin_comment) <= 500),
  uploaded_at timestamptz not null default now(),
  validated_at timestamptz,
  validated_by text,
  expires_at date
);
create index facility_documents_facility_idx on public.facility_documents (facility_id, doc_type);

create table public.facility_members (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  user_id text not null references public.profiles(user_id) on delete cascade,
  role text not null check (role in (
    'institution_owner', 'general_director', 'technical_director', 'administrator', 'department_head',
    'doctor', 'nurse', 'technician', 'medical_secretary', 'accountant', 'stock_manager', 'it_manager'
  )),
  status text not null default 'active' check (status in ('active', 'disabled')),
  created_at timestamptz not null default now(),
  unique (facility_id, user_id)
);
create index facility_members_user_idx on public.facility_members (user_id);

create table public.facility_audit_logs (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  actor_id text,
  action text not null check (length(action) between 2 and 60),
  from_status text,
  to_status text,
  note text check (note is null or length(note) <= 500),
  created_at timestamptz not null default now()
);
create index facility_audit_logs_facility_idx on public.facility_audit_logs (facility_id, created_at desc);

create table public.facility_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id text not null references public.profiles(user_id) on delete cascade,
  facility_id uuid not null references public.healthcare_facilities(id) on delete cascade,
  title text not null check (length(title) between 1 and 120),
  message text not null check (length(message) between 1 and 300),
  event_key text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (recipient_id, event_key)
);
create index facility_notifications_recipient_idx on public.facility_notifications (recipient_id, created_at desc);

alter table public.healthcare_facilities enable row level security;
alter table public.facility_legal_profiles enable row level security;
alter table public.facility_directors enable row level security;
alter table public.facility_service_catalog enable row level security;
alter table public.facility_services enable row level security;
alter table public.facility_document_requirements enable row level security;
alter table public.facility_documents enable row level security;
alter table public.facility_members enable row level security;
alter table public.facility_audit_logs enable row level security;
alter table public.facility_notifications enable row level security;

revoke all on table
  public.healthcare_facilities, public.facility_legal_profiles, public.facility_directors,
  public.facility_service_catalog, public.facility_services, public.facility_document_requirements,
  public.facility_documents, public.facility_members, public.facility_audit_logs,
  public.facility_notifications
  from public, anon, authenticated;
grant all on table
  public.healthcare_facilities, public.facility_legal_profiles, public.facility_directors,
  public.facility_service_catalog, public.facility_services, public.facility_document_requirements,
  public.facility_documents, public.facility_members, public.facility_audit_logs,
  public.facility_notifications
  to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'facility-documents', 'facility-documents', false, 10485760,
  array['image/jpeg', 'image/png', 'application/pdf']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Saves a draft of the clinic registration. Only the sections present in
-- p_data are replaced. Returns the facility id.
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
  svc_code text;
  svc public.facility_service_catalog;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Facility registration requires the service role';
  end if;
  if p_facility_type is distinct from 'clinic_private' then
    raise exception using errcode = '22023', message = 'Unsupported facility type';
  end if;
  if not exists (
    select 1 from public.profiles
    where user_id = p_owner_id and category::text = 'clinic' and status <> 'blocked'
  ) then
    raise exception using errcode = '42501', message = 'Only a clinic account can register a clinic';
  end if;

  select * into f from public.healthcare_facilities where owner_id = p_owner_id for update;
  if not found then
    insert into public.healthcare_facilities (owner_id, facility_type)
    values (p_owner_id, p_facility_type) returning * into f;
    insert into public.facility_legal_profiles (facility_id) values (f.id);
    insert into public.facility_directors (facility_id) values (f.id);
    insert into public.facility_members (facility_id, user_id, role)
    values (f.id, p_owner_id, 'institution_owner');
    insert into public.facility_audit_logs (facility_id, actor_id, action, to_status)
    values (f.id, p_owner_id, 'created', 'DRAFT');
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

  if l is not null then
    update public.facility_legal_profiles set
      legal_form = trim(coalesce(l ->> 'legal_form', '')),
      company_name = trim(coalesce(l ->> 'company_name', '')),
      owner_name = trim(coalesce(l ->> 'owner_name', '')),
      legal_representative = trim(coalesce(l ->> 'legal_representative', '')),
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
    -- Keep the admin decision on services that were already reviewed.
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

create or replace function public.add_facility_document(
  p_owner_id text, p_doc_type text, p_path text, p_name text, p_mime text, p_size integer
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  f public.healthcare_facilities;
  new_id uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Facility documents require the service role';
  end if;
  select * into f from public.healthcare_facilities where owner_id = p_owner_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Save the facility details first';
  end if;
  if f.verification_status not in ('DRAFT', 'DOCUMENTS_REQUIRED') then
    raise exception using errcode = 'P0001', message = 'Facility file is locked while under review';
  end if;
  if not exists (
    select 1 from public.facility_document_requirements
    where facility_type = f.facility_type and doc_type = p_doc_type and enabled
  ) then
    raise exception using errcode = '22023', message = 'Unknown document type';
  end if;
  if (select count(*) from public.facility_documents where facility_id = f.id and doc_type = p_doc_type) >= 5 then
    raise exception using errcode = '22023', message = 'Too many files for this document type';
  end if;
  insert into public.facility_documents (facility_id, doc_type, file_path, original_name, mime_type, size_bytes)
  values (f.id, p_doc_type, p_path, p_name, p_mime, p_size)
  returning id into new_id;
  return new_id;
end;
$$;

-- Returns the storage path to delete. Approved documents cannot be removed.
create or replace function public.remove_facility_document(p_owner_id text, p_document_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  f public.healthcare_facilities;
  doc public.facility_documents;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Facility documents require the service role';
  end if;
  select * into f from public.healthcare_facilities where owner_id = p_owner_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Facility not found';
  end if;
  if f.verification_status not in ('DRAFT', 'DOCUMENTS_REQUIRED') then
    raise exception using errcode = 'P0001', message = 'Facility file is locked while under review';
  end if;
  select * into doc from public.facility_documents where id = p_document_id and facility_id = f.id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Document not found';
  end if;
  if doc.status = 'approved' then
    raise exception using errcode = 'P0001', message = 'Approved documents cannot be removed';
  end if;
  delete from public.facility_documents where id = doc.id;
  return doc.file_path;
end;
$$;

-- Submits the file for administrative review. Returns the list of missing items
-- instead of raising, so the form can show them.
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
  missing text[] := '{}';
  req record;
  previous_status text;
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

  if f.official_name = '' then missing := missing || 'اسم العيادة الرسمي'; end if;
  if f.address = '' then missing := missing || 'العنوان'; end if;
  if f.wilaya is null then missing := missing || 'الولاية'; end if;
  if f.commune = '' then missing := missing || 'البلدية'; end if;
  if f.phone = '' then missing := missing || 'الهاتف الرئيسي'; end if;
  if f.contact_email = '' then missing := missing || 'البريد المهني'; end if;
  if l.legal_form = '' then missing := missing || 'الشكل القانوني'; end if;
  if l.legal_representative = '' then missing := missing || 'الممثل القانوني'; end if;
  if d.full_name = '' then missing := missing || 'اسم المدير التقني'; end if;
  if d.order_number = '' then missing := missing || 'رقم التسجيل في هيئة الأطباء'; end if;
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
    'استلمت الإدارة ملف التحقق، وستراجعه وتخبرك بالنتيجة هنا. لا يبدأ أي اشتراك أو تجربة قبل الاعتماد.',
    'submitted-' || extract(epoch from now())::bigint::text
  );
  return jsonb_build_object('submitted', true, 'missing', '[]'::jsonb);
end;
$$;

create or replace function public.get_my_facility(p_owner_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  f public.healthcare_facilities;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Facility access requires the service role';
  end if;
  select * into f from public.healthcare_facilities where owner_id = p_owner_id;
  return jsonb_build_object(
    'facility', case when f.id is null then null else to_jsonb(f) - 'owner_id' - 'logo_path' end,
    'has_logo', f.logo_path is not null,
    'legal', (select to_jsonb(l) - 'facility_id' from public.facility_legal_profiles l where l.facility_id = f.id),
    'director', (select to_jsonb(d) - 'facility_id' from public.facility_directors d where d.facility_id = f.id),
    'services', coalesce((
      select jsonb_agg(jsonb_build_object('code', s.service_code, 'status', s.status) order by s.service_code)
      from public.facility_services s where s.facility_id = f.id
    ), '[]'::jsonb),
    'catalog', coalesce((
      select jsonb_agg(jsonb_build_object('code', c.code, 'label', c.label, 'requires_authorization', c.requires_authorization) order by c.sort_order)
      from public.facility_service_catalog c where c.enabled and 'clinic_private' = any (c.applies_to)
    ), '[]'::jsonb),
    'requirements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'doc_type', r.doc_type, 'label', r.label, 'condition_note', r.condition_note, 'required', r.required
      ) order by r.sort_order)
      from public.facility_document_requirements r where r.facility_type = 'clinic_private' and r.enabled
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

create or replace function public.mark_facility_notifications_read(p_owner_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Facility notifications require the service role';
  end if;
  update public.facility_notifications set read_at = now()
  where recipient_id = p_owner_id and read_at is null;
end;
$$;

revoke all on function
  public.save_facility_draft(text, text, jsonb),
  public.add_facility_document(text, text, text, text, text, integer),
  public.remove_facility_document(text, uuid),
  public.submit_facility_for_review(text),
  public.get_my_facility(text),
  public.mark_facility_notifications_read(text)
  from public, anon, authenticated;
grant execute on function
  public.save_facility_draft(text, text, jsonb),
  public.add_facility_document(text, text, text, text, text, integer),
  public.remove_facility_document(text, uuid),
  public.submit_facility_for_review(text),
  public.get_my_facility(text),
  public.mark_facility_notifications_read(text)
  to service_role;
