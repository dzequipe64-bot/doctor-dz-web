-- Phase 6: administrative verification and management of healthcare facilities.
-- Every decision is a transaction that records history and notifies the owner.
-- Nothing is activated because documents were uploaded; approval needs an admin
-- and every required document approved. Suspension is an administrative or
-- security decision only and is never tied to billing.

create or replace function public.admin_facility_overview()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Admin facility access requires the service role';
  end if;
  return jsonb_build_object(
    'clinics_total', (select count(*) from public.healthcare_facilities where facility_type = 'clinic_private'),
    'hospitals_total', (select count(*) from public.healthcare_facilities where facility_type in ('hospital_private', 'hospital_public')),
    'clinics_pending', (select count(*) from public.healthcare_facilities where facility_type = 'clinic_private' and verification_status = 'PENDING_REVIEW'),
    'hospitals_pending', (select count(*) from public.healthcare_facilities where facility_type in ('hospital_private', 'hospital_public') and verification_status = 'PENDING_REVIEW'),
    'documents_required', (select count(*) from public.healthcare_facilities where verification_status = 'DOCUMENTS_REQUIRED'),
    'approved', (select count(*) from public.healthcare_facilities where verification_status = 'APPROVED'),
    'rejected', (select count(*) from public.healthcare_facilities where verification_status = 'REJECTED'),
    'suspended', (select count(*) from public.healthcare_facilities where verification_status = 'SUSPENDED')
  );
end;
$$;

create or replace function public.admin_list_facilities(p_group text, p_status text, p_search text, p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  result jsonb;
  term text := nullif(trim(coalesce(p_search, '')), '');
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Admin facility access requires the service role';
  end if;
  if p_group is not null and p_group not in ('all', 'clinic_private', 'hospital_private', 'hospital_public') then
    raise exception using errcode = '22023', message = 'Invalid facility group';
  end if;
  if p_status is not null and p_status not in ('all', 'DRAFT', 'PENDING_REVIEW', 'DOCUMENTS_REQUIRED', 'APPROVED', 'REJECTED', 'SUSPENDED') then
    raise exception using errcode = '22023', message = 'Invalid status filter';
  end if;
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.submitted_at desc nulls last, t.created_at desc), '[]'::jsonb)
  into result
  from (
    select
      f.id, f.official_name, f.facility_type, f.wilaya, f.verification_status, f.access_status,
      f.submitted_at, f.created_at, p.email as owner_email,
      (select count(*) from public.facility_documents d where d.facility_id = f.id) as documents_total,
      (select count(*) from public.facility_documents d where d.facility_id = f.id and d.status = 'approved') as documents_approved,
      (select count(*) from public.facility_document_requirements r
        where r.facility_type = f.facility_type and r.enabled and r.required
          and not exists (select 1 from public.facility_documents d where d.facility_id = f.id and d.doc_type = r.doc_type and d.status = 'approved')
      ) as required_not_approved
    from public.healthcare_facilities f
    join public.profiles p on p.user_id = f.owner_id
    where (coalesce(p_group, 'all') = 'all' or f.facility_type = p_group)
      and (coalesce(p_status, 'all') = 'all' or f.verification_status = p_status)
      and (term is null or f.official_name ilike '%' || term || '%' or p.email ilike '%' || term || '%')
    order by f.submitted_at desc nulls last, f.created_at desc
    limit least(greatest(coalesce(p_limit, 50), 1), 100)
  ) t;
  return result;
end;
$$;

create or replace function public.admin_get_facility(p_facility_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  f public.healthcare_facilities;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Admin facility access requires the service role';
  end if;
  select * into f from public.healthcare_facilities where id = p_facility_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Facility not found';
  end if;
  return jsonb_build_object(
    'facility', to_jsonb(f) - 'logo_path',
    'owner', (select jsonb_build_object('email', p.email, 'phone', p.phone, 'full_name', p.full_name, 'status', p.status)
              from public.profiles p where p.user_id = f.owner_id),
    'legal', (select to_jsonb(l) - 'facility_id' from public.facility_legal_profiles l where l.facility_id = f.id),
    'public', (select to_jsonb(u) - 'facility_id' from public.facility_public_profiles u where u.facility_id = f.id),
    'director', (select to_jsonb(d) - 'facility_id' from public.facility_directors d where d.facility_id = f.id),
    'services', coalesce((
      select jsonb_agg(jsonb_build_object(
        'code', s.service_code, 'label', c.label, 'status', s.status, 'requires_authorization', c.requires_authorization
      ) order by c.sort_order)
      from public.facility_services s join public.facility_service_catalog c on c.code = s.service_code
      where s.facility_id = f.id
    ), '[]'::jsonb),
    'requirements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'doc_type', r.doc_type, 'label', r.label, 'required', r.required
      ) order by r.sort_order)
      from public.facility_document_requirements r where r.facility_type = f.facility_type and r.enabled
    ), '[]'::jsonb),
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', x.id, 'doc_type', x.doc_type, 'original_name', x.original_name, 'status', x.status,
        'admin_comment', x.admin_comment, 'uploaded_at', x.uploaded_at, 'validated_at', x.validated_at,
        'expires_at', x.expires_at, 'mime_type', x.mime_type, 'size_bytes', x.size_bytes
      ) order by x.uploaded_at)
      from public.facility_documents x where x.facility_id = f.id
    ), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
        'action', a.action, 'from_status', a.from_status, 'to_status', a.to_status, 'note', a.note,
        'actor_id', a.actor_id, 'created_at', a.created_at
      ) order by a.created_at desc)
      from (select * from public.facility_audit_logs where facility_id = f.id order by created_at desc limit 50) a
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.admin_review_facility(
  p_facility_id uuid, p_actor_id text, p_action text, p_note text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  f public.healthcare_facilities;
  note text := nullif(trim(coalesce(p_note, '')), '');
  next_verification text;
  next_access text;
  title text;
  message text;
  not_approved text[];
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Admin facility review requires the service role';
  end if;
  if p_actor_id is null or length(trim(p_actor_id)) = 0
     or p_action is null or p_action not in ('approve', 'reject', 'request_documents', 'suspend', 'reactivate', 'reopen')
     or (note is not null and length(note) > 500)
     or (p_action in ('reject', 'request_documents', 'suspend') and (note is null or length(note) < 3)) then
    raise exception using errcode = '22023', message = 'Invalid review decision';
  end if;

  select * into f from public.healthcare_facilities where id = p_facility_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Facility not found';
  end if;

  if p_action = 'approve' then
    if f.verification_status <> 'PENDING_REVIEW' then
      raise exception using errcode = 'P0001', message = 'Only a file under review can be approved';
    end if;
    select array_agg(r.label order by r.sort_order) into not_approved
    from public.facility_document_requirements r
    where r.facility_type = f.facility_type and r.enabled and r.required
      and not exists (
        select 1 from public.facility_documents d
        where d.facility_id = f.id and d.doc_type = r.doc_type and d.status = 'approved'
      );
    if not_approved is not null then
      raise exception using errcode = '22023', message = 'MISSING_APPROVED_DOCUMENTS:' || array_to_string(not_approved, '|');
    end if;
    next_verification := 'APPROVED'; next_access := 'ACTIVE';
    title := 'تم اعتماد ملف مؤسستك';
    message := 'اعتمدت الإدارة ملف مؤسستك وفُعِّل حسابها.';
  elsif p_action = 'reject' then
    if f.verification_status <> 'PENDING_REVIEW' then
      raise exception using errcode = 'P0001', message = 'Only a file under review can be rejected';
    end if;
    next_verification := 'REJECTED'; next_access := 'INACTIVE';
    title := 'لم يُعتمد ملف مؤسستك';
    message := 'السبب: ' || note;
  elsif p_action = 'request_documents' then
    if f.verification_status <> 'PENDING_REVIEW' then
      raise exception using errcode = 'P0001', message = 'Documents can only be requested for a file under review';
    end if;
    next_verification := 'DOCUMENTS_REQUIRED'; next_access := 'INACTIVE';
    title := 'مطلوب استكمال ملف مؤسستك';
    message := 'طلبت الإدارة وثائق إضافية أو تصحيحًا: ' || note;
  elsif p_action = 'reopen' then
    if f.verification_status <> 'REJECTED' then
      raise exception using errcode = 'P0001', message = 'Only a rejected file can be reopened';
    end if;
    next_verification := 'DOCUMENTS_REQUIRED'; next_access := 'INACTIVE';
    title := 'أُعيد فتح ملف مؤسستك';
    message := coalesce('ملاحظة الإدارة: ' || note, 'يمكنك الآن تعديل الملف وإعادة إرساله.');
  elsif p_action = 'suspend' then
    if f.verification_status <> 'APPROVED' then
      raise exception using errcode = 'P0001', message = 'Only an approved facility can be suspended';
    end if;
    next_verification := 'SUSPENDED'; next_access := 'SUSPENDED';
    title := 'تم إيقاف حساب مؤسستك';
    message := 'قرار إداري. السبب: ' || note;
  else
    if f.verification_status <> 'SUSPENDED' then
      raise exception using errcode = 'P0001', message = 'Only a suspended facility can be reactivated';
    end if;
    next_verification := 'APPROVED'; next_access := 'ACTIVE';
    title := 'أُعيد تفعيل حساب مؤسستك';
    message := 'أعادت الإدارة تفعيل حساب مؤسستك.';
  end if;

  update public.healthcare_facilities set
    verification_status = next_verification,
    access_status = next_access,
    reviewed_at = now(),
    reviewed_by = p_actor_id,
    review_note = note,
    updated_at = now()
  where id = f.id;

  -- The owner profile follows the decision: ready once approved, blocked while suspended.
  if next_verification = 'APPROVED' then
    update public.profiles set status = 'ready', updated_at = now()
    where user_id = f.owner_id and status = 'pending';
    update public.profiles set status = 'ready', updated_at = now()
    where user_id = f.owner_id and status = 'blocked' and p_action = 'reactivate';
  elsif next_verification = 'SUSPENDED' then
    update public.profiles set status = 'blocked', updated_at = now()
    where user_id = f.owner_id and status = 'ready';
  end if;

  insert into public.facility_audit_logs (facility_id, actor_id, action, from_status, to_status, note)
  values (f.id, p_actor_id, 'review.' || p_action, f.verification_status, next_verification, note);
  insert into public.facility_notifications (recipient_id, facility_id, title, message, event_key)
  values (f.owner_id, f.id, title, left(message, 300), p_action || '-' || extract(epoch from clock_timestamp())::bigint::text);
  return next_verification;
end;
$$;

create or replace function public.admin_review_facility_document(
  p_document_id uuid, p_actor_id text, p_decision text, p_comment text, p_expires date
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  doc public.facility_documents;
  fac public.healthcare_facilities;
  comment text := nullif(trim(coalesce(p_comment, '')), '');
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Admin facility review requires the service role';
  end if;
  if p_actor_id is null or p_decision not in ('approved', 'rejected')
     or (comment is not null and length(comment) > 500)
     or (p_decision = 'rejected' and (comment is null or length(comment) < 3)) then
    raise exception using errcode = '22023', message = 'Invalid document decision';
  end if;
  select * into doc from public.facility_documents where id = p_document_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Document not found';
  end if;
  select * into fac from public.healthcare_facilities where id = doc.facility_id;
  if fac.verification_status not in ('PENDING_REVIEW', 'DOCUMENTS_REQUIRED', 'APPROVED') then
    raise exception using errcode = 'P0001', message = 'Documents can only be reviewed once submitted';
  end if;
  update public.facility_documents set
    status = p_decision, admin_comment = comment, validated_at = now(), validated_by = p_actor_id,
    expires_at = case when p_decision = 'approved' then p_expires else null end
  where id = doc.id;
  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values (doc.facility_id, p_actor_id, 'document.' || p_decision, doc.doc_type || coalesce(': ' || comment, ''));
end;
$$;

create or replace function public.admin_review_facility_service(
  p_facility_id uuid, p_service_code text, p_actor_id text, p_decision text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Admin facility review requires the service role';
  end if;
  if p_actor_id is null or p_decision not in ('approved', 'rejected') then
    raise exception using errcode = '22023', message = 'Invalid service decision';
  end if;
  update public.facility_services set status = p_decision
  where facility_id = p_facility_id and service_code = p_service_code
    and status in ('pending_authorization', 'approved', 'rejected');
  if not found then
    raise exception using errcode = 'P0002', message = 'Service not found or needs no authorization';
  end if;
  insert into public.facility_audit_logs (facility_id, actor_id, action, note)
  values (p_facility_id, p_actor_id, 'service.' || p_decision, p_service_code);
end;
$$;

create or replace function public.admin_list_facility_requirements()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Admin facility access requires the service role';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'facility_type', r.facility_type, 'doc_type', r.doc_type, 'label', r.label,
      'condition_note', r.condition_note, 'required', r.required, 'enabled', r.enabled
    ) order by r.facility_type, r.sort_order)
    from public.facility_document_requirements r
  ), '[]'::jsonb);
end;
$$;

create or replace function public.admin_save_facility_requirement(
  p_facility_type text, p_doc_type text, p_label text, p_condition_note text, p_required boolean, p_enabled boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Admin facility access requires the service role';
  end if;
  if p_facility_type not in ('clinic_private', 'hospital_private', 'hospital_public')
     or p_doc_type !~ '^[a-z0-9_]{2,60}$'
     or p_doc_type = 'facility_logo'
     or length(trim(coalesce(p_label, ''))) not between 2 and 160
     or length(coalesce(p_condition_note, '')) > 300 then
    raise exception using errcode = '22023', message = 'Invalid requirement';
  end if;
  insert into public.facility_document_requirements (facility_type, doc_type, label, condition_note, required, enabled)
  values (p_facility_type, p_doc_type, trim(p_label), coalesce(p_condition_note, ''), coalesce(p_required, false), coalesce(p_enabled, true))
  on conflict (facility_type, doc_type) do update set
    label = excluded.label, condition_note = excluded.condition_note,
    required = excluded.required, enabled = excluded.enabled;
end;
$$;

revoke all on function
  public.admin_facility_overview(),
  public.admin_list_facilities(text, text, text, integer),
  public.admin_get_facility(uuid),
  public.admin_review_facility(uuid, text, text, text),
  public.admin_review_facility_document(uuid, text, text, text, date),
  public.admin_review_facility_service(uuid, text, text, text),
  public.admin_list_facility_requirements(),
  public.admin_save_facility_requirement(text, text, text, text, boolean, boolean)
  from public, anon, authenticated;
grant execute on function
  public.admin_facility_overview(),
  public.admin_list_facilities(text, text, text, integer),
  public.admin_get_facility(uuid),
  public.admin_review_facility(uuid, text, text, text),
  public.admin_review_facility_document(uuid, text, text, text, date),
  public.admin_review_facility_service(uuid, text, text, text),
  public.admin_list_facility_requirements(),
  public.admin_save_facility_requirement(text, text, text, text, boolean, boolean)
  to service_role;
