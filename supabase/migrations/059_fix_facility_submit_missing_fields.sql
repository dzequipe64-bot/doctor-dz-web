-- Appending a bare literal to text[] is parsed as an array and fails; cast each missing-field label to text.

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
  if f.address = '' then missing := missing || 'العنوان'::text; end if;
  if f.wilaya is null then missing := missing || 'الولاية'::text; end if;
  if f.commune = '' then missing := missing || 'البلدية'::text; end if;
  if f.phone = '' then missing := missing || 'الهاتف الرئيسي'::text; end if;
  if f.contact_email = '' then missing := missing || 'البريد المهني'::text; end if;
  if f.facility_type <> 'hospital_public' then
    if l.legal_form = '' then missing := missing || 'الشكل القانوني'::text; end if;
    if l.legal_representative = '' then missing := missing || 'الممثل القانوني'::text; end if;
  end if;
  if f.facility_type = 'hospital_private' and l.general_director = '' then
    missing := missing || 'المدير العام'::text;
  end if;
  if f.facility_type <> 'clinic_private' and f.bed_capacity is null then
    missing := missing || 'السعة بالأسرّة'::text;
  end if;
  if f.facility_type = 'hospital_public' then
    if pu.supervising_authority = '' then missing := missing || 'الجهة الوصية'::text; end if;
    if pu.director_name = '' then missing := missing || 'اسم مدير المؤسسة'::text; end if;
    if pu.requester_name = '' then missing := missing || 'اسم طالب إنشاء الحساب'::text; end if;
    if pu.requester_phone = '' then missing := missing || 'هاتف طالب إنشاء الحساب'::text; end if;
  elsif d.full_name = '' or d.order_number = '' then
    missing := missing || 'بيانات المدير التقني (الاسم ورقم هيئة الأطباء)'::text;
  end if;
  if not exists (select 1 from public.facility_services where facility_id = f.id) then
    missing := missing || 'خدمة طبية واحدة على الأقل'::text;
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
