create or replace function public.resolve_doctor_prescription_recipient(
  p_authorization_hash text,
  p_patient_code text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_doctor text := auth.jwt() ->> 'sub';
  normalized_patient_code text := upper(trim(coalesce(p_patient_code, '')));
  resolved_patient_name text;
  resolved_patient_code text;
begin
  if auth.role() is distinct from 'authenticated'
    or auth.jwt() ->> 'app_role' is distinct from 'doctor'
    or not exists (
      select 1 from public.profiles doctor
      where doctor.user_id = requesting_doctor
        and doctor.category = 'doctor' and doctor.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'تأكيد المريض متاح للطبيب الموثّق فقط';
  end if;
  if p_authorization_hash is null or p_authorization_hash !~ '^[a-f0-9]{64}$'
    or normalized_patient_code !~ '^DZ-[A-F0-9]{12}$' then
    raise exception using errcode = '22023', message = 'أدخل رمز المريض ورمز موافقته بشكل صحيح';
  end if;

  select patient.full_name, patient.patient_code
  into resolved_patient_name, resolved_patient_code
  from public.prescription_authorizations pa
  join public.profiles patient on patient.user_id = pa.patient_id
  where pa.code_hash = p_authorization_hash
    and pa.doctor_id = requesting_doctor
    and pa.used_at is null
    and pa.revoked_at is null
    and pa.expires_at > now()
    and patient.category = 'patient'
    and patient.status = 'ready'
    and upper(patient.patient_code) = normalized_patient_code
  for update of pa;

  if not found then
    raise exception using errcode = '42501', message = 'رمز المريض لا يطابق إذن الوصفة أو أن الإذن غير صالح';
  end if;

  return jsonb_build_object(
    'patient_name', resolved_patient_name,
    'patient_code', resolved_patient_code
  );
end;
$$;

create or replace function public.get_doctor_prescription_patient(
  p_authorization_hash text,
  p_patient_code text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return public.resolve_doctor_prescription_recipient(p_authorization_hash, p_patient_code);
end;
$$;

create or replace function public.create_doctor_prescription_batch_for_patient(
  p_authorization_hash text,
  p_patient_code text,
  p_medications jsonb,
  p_pharmacy_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.resolve_doctor_prescription_recipient(p_authorization_hash, p_patient_code);
  return public.create_doctor_prescription_batch(
    p_authorization_hash,
    p_medications,
    p_pharmacy_id
  );
end;
$$;

revoke all on function public.resolve_doctor_prescription_recipient(text, text),
  public.get_doctor_prescription_patient(text, text),
  public.create_doctor_prescription_batch_for_patient(text, text, jsonb, text)
  from public, anon, authenticated;
revoke all on function public.create_doctor_prescription_batch(text, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.get_doctor_prescription_patient(text, text),
  public.create_doctor_prescription_batch_for_patient(text, text, jsonb, text)
  to authenticated;
