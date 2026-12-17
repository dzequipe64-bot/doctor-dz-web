-- account_category is an enum: comparing it with text raised 42883 at run time in these functions.

create or replace function public.transition_pharmacy_order(
  p_order_id uuid,
  p_actor_id text,
  p_actor_role text,
  p_next_status text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_order public.pharmacy_orders%rowtype;
  item record;
  allowed boolean := false;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Pharmacy order updates require the service role';
  end if;
  if p_actor_role not in ('patient', 'pharmacy') or p_next_status not in (
    'accepted', 'ready', 'out_for_delivery', 'completed', 'canceled'
  ) then
    raise exception using errcode = '22023', message = 'حالة الطلب أو الحساب غير صالحة';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.user_id = p_actor_id and p.category::text = p_actor_role and p.status = 'ready'
  ) then
    raise exception using errcode = '42501', message = 'الحساب غير معتمد';
  end if;
  select * into selected_order from public.pharmacy_orders
  where id = p_order_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'الطلب غير موجود';
  end if;

  if p_actor_role = 'patient' and selected_order.patient_id = p_actor_id then
    allowed := selected_order.status = 'pending' and p_next_status = 'canceled';
  elsif p_actor_role = 'pharmacy' and selected_order.pharmacy_id = p_actor_id then
    allowed := (selected_order.status = 'pending' and p_next_status in ('accepted', 'canceled'))
      or (selected_order.status = 'accepted' and p_next_status in ('ready', 'canceled'))
      or (selected_order.status = 'ready' and p_next_status in ('out_for_delivery', 'completed', 'canceled'))
      or (selected_order.status = 'out_for_delivery' and p_next_status = 'completed');
  end if;
  if not allowed then
    raise exception using errcode = '42501', message = 'لا يسمح انتقال حالة الطلب هذا';
  end if;
  if p_next_status = 'out_for_delivery' and selected_order.delivery_method <> 'delivery' then
    raise exception using errcode = '22023', message = 'الطلب للاستلام من الصيدلية وليس للتوصيل';
  end if;
  if p_next_status = 'completed' and selected_order.delivery_method = 'delivery'
     and selected_order.status <> 'out_for_delivery' then
    raise exception using errcode = '22023', message = 'يجب بدء التوصيل قبل إكمال هذا الطلب';
  end if;

  update public.pharmacy_orders set status = p_next_status, updated_at = now()
  where id = p_order_id;
  insert into public.pharmacy_order_events (order_id, actor_id, previous_status, new_status)
  values (p_order_id, p_actor_id, selected_order.status, p_next_status);

  if p_next_status = 'canceled' then
    for item in
      select inventory_id, quantity from public.pharmacy_order_items
      where order_id = p_order_id order by inventory_id
    loop
      update public.pharmacy_inventory
      set stock_quantity = stock_quantity + item.quantity, updated_at = now()
      where id = item.inventory_id and pharmacy_id = selected_order.pharmacy_id;
      insert into public.pharmacy_inventory_events (
        pharmacy_id, inventory_id, actor_id, event_type, quantity_delta, note
      ) values (
        selected_order.pharmacy_id, item.inventory_id, p_actor_id, 'restored', item.quantity, 'إعادة مخزون طلب ملغى'
      );
    end loop;
  end if;
end;
$$;

create or replace function public.get_doctor_patient_messages(p_conversation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_account text := auth.jwt() ->> 'sub';
  requesting_role text := auth.jwt() ->> 'app_role';
  conversation_row public.doctor_patient_conversations%rowtype;
begin
  if auth.role() is distinct from 'authenticated'
    or requesting_role not in ('patient', 'doctor')
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_account
        and p.category::text = requesting_role and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'عرض الرسائل يتطلب حساب مريض أو طبيب موثّق';
  end if;
  select c.* into conversation_row
  from public.doctor_patient_conversations c
  where c.id = p_conversation_id
    and ((requesting_role = 'patient' and c.patient_id = requesting_account)
      or (requesting_role = 'doctor' and c.doctor_id = requesting_account));
  if conversation_row.id is null then
    raise exception using errcode = '42501', message = 'المحادثة غير موجودة أو غير متاحة لهذا الحساب';
  end if;
  update public.doctor_patient_messages
  set read_at = now()
  where conversation_id = p_conversation_id and sender_id <> requesting_account and read_at is null;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', m.id,
      'sender_id', m.sender_id,
      'body', m.body,
      'read_at', m.read_at,
      'created_at', m.created_at
    ) order by m.created_at)
    from public.doctor_patient_messages m
    where m.conversation_id = p_conversation_id
  ), '[]'::jsonb);
end;
$$;

create or replace function public.send_doctor_patient_message(
  p_conversation_id uuid,
  p_body text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_account text := auth.jwt() ->> 'sub';
  requesting_role text := auth.jwt() ->> 'app_role';
  conversation_row public.doctor_patient_conversations%rowtype;
  new_message_id uuid;
begin
  if auth.role() is distinct from 'authenticated'
    or requesting_role not in ('patient', 'doctor')
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_account
        and p.category::text = requesting_role and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'إرسال الرسائل يتطلب حساب مريض أو طبيب موثّق';
  end if;
  if p_body is null or length(trim(p_body)) not between 1 and 4000 then
    raise exception using errcode = '22023', message = 'يجب أن تحتوي الرسالة على 1 إلى 4000 حرف';
  end if;
  select c.* into conversation_row
  from public.doctor_patient_conversations c
  where c.id = p_conversation_id
    and c.status = 'active'
    and ((requesting_role = 'patient' and c.patient_id = requesting_account)
      or (requesting_role = 'doctor' and c.doctor_id = requesting_account))
  for update;
  if conversation_row.id is null then
    raise exception using errcode = '42501', message = 'المحادثة غير موجودة أو مغلقة أو غير متاحة لهذا الحساب';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_conversation_id::text || ':' || requesting_account));
  if (
    select count(*) from public.doctor_patient_messages m
    where m.conversation_id = p_conversation_id
      and m.sender_id = requesting_account
      and m.created_at > now() - interval '5 minutes'
  ) >= 30 then
    raise exception using errcode = '22023', message = 'وصلت إلى حد الرسائل المؤقت؛ حاول بعد دقائق';
  end if;
  insert into public.doctor_patient_messages (conversation_id, sender_id, body)
  values (p_conversation_id, requesting_account, trim(p_body))
  returning id into new_message_id;
  update public.doctor_patient_conversations set updated_at = now()
  where id = p_conversation_id;
  return new_message_id;
end;
$$;

create or replace function public.close_doctor_patient_conversation(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  requesting_account text := auth.jwt() ->> 'sub';
  requesting_role text := auth.jwt() ->> 'app_role';
begin
  if auth.role() is distinct from 'authenticated'
    or requesting_role not in ('patient', 'doctor')
    or not exists (
      select 1 from public.profiles p
      where p.user_id = requesting_account
        and p.category::text = requesting_role and p.status = 'ready'
    ) then
    raise exception using errcode = '42501', message = 'إغلاق المحادثة يتطلب حساباً موثّقاً';
  end if;
  update public.doctor_patient_conversations
  set status = 'closed', updated_at = now()
  where id = p_conversation_id and status = 'active'
    and ((requesting_role = 'patient' and patient_id = requesting_account)
      or (requesting_role = 'doctor' and doctor_id = requesting_account));
  if not found then
    raise exception using errcode = 'P0001', message = 'المحادثة غير نشطة أو غير متاحة لهذا الحساب';
  end if;
end;
$$;

create or replace function public.admin_grant_subscription(
  p_user_id text,
  p_plan_id uuid,
  p_actor_id text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  target public.profiles%rowtype;
  selected_plan public.subscription_plans%rowtype;
  starts timestamptz;
  ends timestamptz;
  subscription_id uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'Manual subscription grants require the service role';
  end if;
  if p_user_id is null or length(trim(p_user_id)) not between 4 and 128
     or p_actor_id is null or length(trim(p_actor_id)) not between 4 and 128
     or p_plan_id is null or length(trim(coalesce(p_reason, ''))) not between 3 and 500 then
    raise exception using errcode = '22023', message = 'Invalid manual subscription grant';
  end if;

  select * into target from public.profiles where user_id = p_user_id for update;
  if not found or target.category not in ('doctor', 'lab', 'pharmacy', 'radiology') or target.status <> 'ready' then
    raise exception using errcode = 'P0002', message = 'An active, verified professional account was not found';
  end if;
  select * into selected_plan from public.subscription_plans
  where id = p_plan_id and enabled = true;
  if not found or selected_plan.audience <> target.category::text then
    raise exception using errcode = '22023', message = 'Plan is unavailable for this professional account';
  end if;

  select greatest(now(), coalesce(max(ends_at), now())) into starts
  from public.subscriptions
  where user_id = p_user_id and status = 'active' and ends_at > now();
  ends := starts + make_interval(months => selected_plan.duration_months);
  insert into public.subscriptions (
    user_id, plan_id, payment_attempt_id, status, starts_at, ends_at,
    source, granted_by, grant_reason
  ) values (
    p_user_id, p_plan_id, null, 'active', starts, ends,
    'manual_grant', p_actor_id, trim(p_reason)
  )
  returning id into subscription_id;

  insert into public.admin_audit_log (actor_id, action, target_id, metadata)
  values (
    p_actor_id, 'subscription.manually_granted', p_user_id,
    jsonb_build_object(
      'subscription_id', subscription_id, 'plan_id', selected_plan.id,
      'duration_months', selected_plan.duration_months, 'starts_at', starts,
      'ends_at', ends, 'reason', trim(p_reason)
    )
  );
  return jsonb_build_object('subscription_id', subscription_id, 'starts_at', starts, 'ends_at', ends, 'extended', starts > now());
end;
$$;
