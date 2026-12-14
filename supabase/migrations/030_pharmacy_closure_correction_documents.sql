create or replace function public.correct_pharmacy_counter_sale(
  p_pharmacy_id text,
  p_actor_id text,
  p_sale_id uuid,
  p_correction_reason text,
  p_new_status text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  sale public.pharmacy_counter_sales%rowtype;
  line record;
  lot public.pharmacy_lots%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Counter-sale corrections require the service role';
  end if;
  if p_correction_reason is null or length(trim(p_correction_reason)) not between 3 and 500
    or p_new_status not in ('corrected', 'canceled') then
    raise exception using errcode = '22023', message = 'بيانات التصحيح غير صالحة';
  end if;
  select * into sale
  from public.pharmacy_counter_sales
  where id = p_sale_id and pharmacy_id = p_pharmacy_id
  for update;
  if not found or sale.status <> 'completed' then
    raise exception using errcode = 'P0002', message = 'العملية غير موجودة أو صُححت سابقاً';
  end if;
  for line in
    select * from public.pharmacy_counter_sale_lines
    where sale_id = p_sale_id
  loop
    update public.pharmacy_inventory
    set stock_quantity = stock_quantity + line.quantity, updated_at = now()
    where id = line.inventory_id and pharmacy_id = p_pharmacy_id;
    if line.lot_id is not null then
      update public.pharmacy_lots
      set quantity = quantity + line.quantity,
        status = 'available'
      where id = line.lot_id and pharmacy_id = p_pharmacy_id;
    end if;
    insert into public.pharmacy_stock_movements (
      pharmacy_id, inventory_id, lot_id, actor_id, movement_type,
      quantity_delta, previous_quantity, new_quantity, reason, reference_id
    )
    select p_pharmacy_id, line.inventory_id, line.lot_id, p_actor_id,
      'sale_correction', line.quantity,
      i.stock_quantity - line.quantity, i.stock_quantity,
      trim(p_correction_reason), p_sale_id
    from public.pharmacy_inventory i
    where i.id = line.inventory_id;
  end loop;
  update public.pharmacy_counter_sales
  set status = p_new_status,
    corrected_by = p_actor_id,
    correction_reason = trim(p_correction_reason),
    corrected_at = now()
  where id = p_sale_id;
  insert into public.pharmacy_audit_events (
    pharmacy_id, actor_id, action, entity_type, entity_id, reason
  ) values (
    p_pharmacy_id, p_actor_id, 'counter_sale.' || p_new_status,
    'pharmacy_counter_sale', p_sale_id::text, trim(p_correction_reason)
  );
end;
$$;

revoke all on function public.correct_pharmacy_counter_sale(text, text, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.correct_pharmacy_counter_sale(text, text, uuid, text, text)
  to service_role;

create or replace function public.close_pharmacy_cash_session(
  p_pharmacy_id text,
  p_actor_id text,
  p_session_id uuid,
  p_actual_closing_dzd bigint
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  session public.pharmacy_cash_sessions%rowtype;
  sales_total bigint := 0;
  movements_total bigint := 0;
  expected_total bigint;
  variance bigint;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Cash closure requires the service role';
  end if;
  if p_actual_closing_dzd < 0 then
    raise exception using errcode = '22023', message = 'الرصيد الفعلي غير صالح';
  end if;
  select * into session
  from public.pharmacy_cash_sessions
  where id = p_session_id and pharmacy_id = p_pharmacy_id and status = 'open'
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'جلسة الصندوق غير موجودة أو مغلقة';
  end if;
  select coalesce(sum(total_dzd), 0) into sales_total
  from public.pharmacy_counter_sales
  where pharmacy_id = p_pharmacy_id
    and payment_method = 'cash'
    and status = 'completed'
    and created_at >= session.opened_at;
  select coalesce(
    sum(case when movement_type in ('sale','deposit') then amount_dzd
             when movement_type in ('expense','withdrawal','adjustment') then -amount_dzd
             else 0 end), 0)
  into movements_total
  from public.pharmacy_cash_movements
  where session_id = p_session_id;
  expected_total := session.opening_balance_dzd + sales_total + movements_total;
  variance := p_actual_closing_dzd - expected_total;
  update public.pharmacy_cash_sessions
  set expected_closing_dzd = expected_total,
    actual_closing_dzd = p_actual_closing_dzd,
    variance_dzd = variance,
    status = 'closed',
    closed_at = now()
  where id = p_session_id;
  insert into public.pharmacy_audit_events (
    pharmacy_id, actor_id, action, entity_type, entity_id,
    before_json, after_json, reason
  ) values (
    p_pharmacy_id, p_actor_id, 'cash_session.closed',
    'pharmacy_cash_session', p_session_id::text,
    jsonb_build_object('status', 'open'),
    jsonb_build_object('expected', expected_total, 'actual', p_actual_closing_dzd, 'variance', variance),
    'إغلاق اليوم'
  );
  return variance;
end;
$$;

revoke all on function public.close_pharmacy_cash_session(text, text, uuid, bigint)
  from public, anon, authenticated;
grant execute on function public.close_pharmacy_cash_session(text, text, uuid, bigint)
  to service_role;

create or replace function public.revoke_pharmacy_staff_membership(
  p_pharmacy_id text,
  p_membership_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  membership public.pharmacy_staff_memberships%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Staff revocation requires the service role';
  end if;
  update public.pharmacy_staff_memberships
  set status = 'revoked', revoked_at = now()
  where id = p_membership_id and pharmacy_id = p_pharmacy_id and status = 'active'
  returning * into membership;
  if not found then
    raise exception using errcode = 'P0002', message = 'عضوية الموظف غير موجودة';
  end if;
  insert into public.pharmacy_audit_events (
    pharmacy_id, actor_id, action, entity_type, entity_id, reason
  ) values (
    p_pharmacy_id, p_pharmacy_id, 'staff.membership.revoked',
    'pharmacy_staff_membership', p_membership_id::text, 'إلغاء صلاحية الموظف'
  );
end;
$$;

revoke all on function public.revoke_pharmacy_staff_membership(text, uuid)
  from public, anon, authenticated;
grant execute on function public.revoke_pharmacy_staff_membership(text, uuid)
  to service_role;

create or replace function public.archive_pharmacy_document(
  p_pharmacy_id text,
  p_actor_id text,
  p_document_type text,
  p_title text,
  p_storage_path text,
  p_content_type text,
  p_byte_size bigint,
  p_sha256 text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  document_id uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Document archiving requires the service role';
  end if;
  if p_document_type not in ('license','responsible_pharmacist','invoice','purchase_receipt','return','stocktake','regulatory','identity','other')
    or p_title is null or length(trim(p_title)) not between 2 and 200
    or p_storage_path is null or length(trim(p_storage_path)) not between 1 and 500
    or (p_sha256 is not null and p_sha256 !~ '^[a-f0-9]{64}$') then
    raise exception using errcode = '22023', message = 'بيانات المستند غير صالحة';
  end if;
  insert into public.pharmacy_documents (
    pharmacy_id, document_type, title, storage_path,
    content_type, byte_size, sha256, uploaded_by
  ) values (
    p_pharmacy_id, p_document_type, trim(p_title), trim(p_storage_path),
    nullif(trim(p_content_type), ''), p_byte_size,
    nullif(lower(trim(p_sha256)), ''), p_actor_id
  ) returning id into document_id;
  insert into public.pharmacy_audit_events (
    pharmacy_id, actor_id, action, entity_type, entity_id, reason
  ) values (
    p_pharmacy_id, p_actor_id, 'document.archived',
    'pharmacy_document', document_id::text, 'أرشفة مستند صيدلية'
  );
  return document_id;
end;
$$;

revoke all on function public.archive_pharmacy_document(text, text, text, text, text, text, bigint, text)
  from public, anon, authenticated;
grant execute on function public.archive_pharmacy_document(text, text, text, text, text, text, bigint, text)
  to service_role;
