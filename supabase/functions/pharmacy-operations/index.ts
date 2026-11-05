import {
  authorizeRequest,
  handleOptions,
  jsonResponse,
} from '../_shared/platform.ts';

declare const Deno: {
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

type Context = Awaited<ReturnType<typeof authorizeRequest>>;
type Body = Record<string, unknown>;

async function verifiedProfile(context: Context, role: 'patient' | 'pharmacy') {
  if (context.decoded.app_role !== role) {
    throw new Response('هذه العملية غير متاحة لفئة حسابك.', { status: 403 });
  }
  const { data: profile, error } = await context.supabase
    .from('profiles')
    .select('user_id, full_name, category, status')
    .eq('user_id', context.decoded.uid)
    .maybeSingle();
  if (error) throw new Response('تعذر التحقق من الحساب.', { status: 500 });
  if (!profile || profile.category !== role || profile.status !== 'ready') {
    throw new Response('الحساب غير معتمد أو غير نشط.', { status: 403 });
  }
  return profile;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isProfileId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9:_-]{4,128}$/.test(value);
}

async function pharmacyDashboard(context: Context) {
  const pharmacy = await verifiedProfile(context, 'pharmacy');
  const [inventoryResult, ordersResult, stockEventsResult, inventoryCount, activeOrderCount, lowStockCount] = await Promise.all([
    context.supabase.from('pharmacy_inventory')
      .select('id, name, category, stock_quantity, price_dzd, active, updated_at')
      .eq('pharmacy_id', pharmacy.user_id).order('updated_at', { ascending: false }).limit(1000),
    context.supabase.from('pharmacy_orders')
      .select('id, patient_id, status, delivery_method, delivery_address, delivery_contact_phone, total_dzd, created_at, updated_at')
      .eq('pharmacy_id', pharmacy.user_id).order('updated_at', { ascending: false }).limit(100),
    context.supabase.from('pharmacy_inventory_events')
      .select('id, inventory_id, event_type, quantity_delta, note, created_at')
      .eq('pharmacy_id', pharmacy.user_id).order('created_at', { ascending: false }).limit(30),
    context.supabase.from('pharmacy_inventory').select('id', { count: 'exact', head: true })
      .eq('pharmacy_id', pharmacy.user_id).eq('active', true),
    context.supabase.from('pharmacy_orders').select('id', { count: 'exact', head: true })
      .eq('pharmacy_id', pharmacy.user_id).in('status', ['pending', 'accepted', 'ready', 'out_for_delivery']),
    context.supabase.from('pharmacy_inventory').select('id', { count: 'exact', head: true })
      .eq('pharmacy_id', pharmacy.user_id).eq('active', true).lte('stock_quantity', 5),
  ]);
  if (inventoryResult.error || ordersResult.error || stockEventsResult.error || inventoryCount.error || activeOrderCount.error || lowStockCount.error) {
    return jsonResponse({ error: 'تعذر تحميل بيانات تشغيل الصيدلية. تحقق من نشر ترحيل قاعدة البيانات.' }, 500);
  }

  const orders = ordersResult.data ?? [];
  const inventory = inventoryResult.data ?? [];
  const orderIds = orders.map((order) => order.id);
  const patientIds = [...new Set(orders.map((order) => order.patient_id))];
  const inventoryIds = [...new Set((stockEventsResult.data ?? []).map((event) => event.inventory_id))];
  const [lineResult, patientResult, eventItemResult] = await Promise.all([
    orderIds.length
      ? context.supabase.from('pharmacy_order_items')
        .select('id, order_id, inventory_id, name_snapshot, quantity, unit_price_dzd')
        .in('order_id', orderIds)
      : Promise.resolve({ data: [], error: null }),
    patientIds.length
      ? context.supabase.from('profiles').select('user_id, full_name').in('user_id', patientIds)
      : Promise.resolve({ data: [], error: null }),
    inventoryIds.length
      ? context.supabase.from('pharmacy_inventory').select('id, name').in('id', inventoryIds).eq('pharmacy_id', pharmacy.user_id)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (lineResult.error || patientResult.error || eventItemResult.error) {
    return jsonResponse({ error: 'تعذر تحميل تفاصيل الطلبات والنشاط.' }, 500);
  }
  const patientNames = new Map((patientResult.data ?? []).map((patient) => [patient.user_id, patient.full_name]));
  const itemNames = new Map((eventItemResult.data ?? []).map((item) => [item.id, item.name]));
  return jsonResponse({
    counts: {
      active_inventory: inventoryCount.count ?? 0,
      active_orders: activeOrderCount.count ?? 0,
      low_stock: lowStockCount.count ?? 0,
    },
    inventory,
    orders: orders.map((order) => ({
      ...order,
      patient_name: patientNames.get(order.patient_id) ?? 'مريض',
      items: (lineResult.data ?? []).filter((line) => line.order_id === order.id),
    })),
    activity: (stockEventsResult.data ?? []).map((event) => ({
      ...event,
      item_name: itemNames.get(event.inventory_id) ?? 'صنف',
    })),
  });
}

async function patientCatalog(context: Context, body: Body) {
  const patient = await verifiedProfile(context, 'patient');
  const [pharmacyResult, orderResult] = await Promise.all([
    context.supabase.from('profiles')
      .select('user_id, full_name, wilaya')
      .eq('category', 'pharmacy').eq('status', 'ready').eq('directory_visible', true)
      .order('full_name', { ascending: true }).limit(100),
    context.supabase.from('pharmacy_orders')
      .select('id, pharmacy_id, status, delivery_method, total_dzd, created_at, updated_at')
      .eq('patient_id', patient.user_id).order('created_at', { ascending: false }).limit(30),
  ]);
  if (pharmacyResult.error || orderResult.error) {
    return jsonResponse({ error: 'تعذر تحميل الصيدليات والطلبات. تحقق من نشر ترحيل قاعدة البيانات.' }, 500);
  }
  const pharmacies = pharmacyResult.data ?? [];
  const selectedPharmacy = typeof body.pharmacy_id === 'string' ? body.pharmacy_id : '';
  if (selectedPharmacy && !pharmacies.some((pharmacy) => pharmacy.user_id === selectedPharmacy)) {
    return jsonResponse({ error: 'هذه الصيدلية غير منشورة أو غير معتمدة.' }, 404);
  }
  const inventoryResult = selectedPharmacy
    ? await context.supabase.from('pharmacy_inventory')
      .select('id, pharmacy_id, name, category, stock_quantity, price_dzd')
      .eq('pharmacy_id', selectedPharmacy).eq('active', true)
      .gt('stock_quantity', 0).order('name', { ascending: true }).limit(200)
    : { data: [], error: null };
  if (inventoryResult.error) return jsonResponse({ error: 'تعذر تحميل قائمة الأصناف.' }, 500);
  const orders = orderResult.data ?? [];
  const pharmacyIds = [...new Set(orders.map((order) => order.pharmacy_id))];
  const [lineResult, orderPharmacyResult] = await Promise.all([
    orders.length
      ? context.supabase.from('pharmacy_order_items')
        .select('id, order_id, name_snapshot, quantity, unit_price_dzd')
        .in('order_id', orders.map((order) => order.id))
      : Promise.resolve({ data: [], error: null }),
    pharmacyIds.length
      ? context.supabase.from('profiles').select('user_id, full_name').in('user_id', pharmacyIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (lineResult.error || orderPharmacyResult.error) return jsonResponse({ error: 'تعذر تحميل تفاصيل طلباتك.' }, 500);
  const pharmacyNames = new Map((orderPharmacyResult.data ?? []).map((pharmacy) => [pharmacy.user_id, pharmacy.full_name]));
  return jsonResponse({
    pharmacies,
    inventory: inventoryResult.data ?? [],
    orders: orders.map((order) => ({
      ...order,
      pharmacy_name: pharmacyNames.get(order.pharmacy_id) ?? 'صيدلية',
      items: (lineResult.data ?? []).filter((line) => line.order_id === order.id),
    })),
  });
}

async function saveInventory(context: Context, body: Body) {
  const pharmacy = await verifiedProfile(context, 'pharmacy');
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const category = typeof body.category === 'string' ? body.category.trim() : '';
  const stock = body.stock_quantity;
  const price = body.price_dzd;
  if (
    name.length < 2 || name.length > 160 || category.length > 80 ||
    !Number.isSafeInteger(stock) || Number(stock) < 0 || Number(stock) > 100000 ||
    !Number.isSafeInteger(price) || Number(price) < 1 || Number(price) > 100000000 ||
    typeof body.active !== 'boolean'
  ) return jsonResponse({ error: 'تحقق من الاسم والتصنيف والسعر والكمية.' }, 400);

  const values = {
    name,
    category,
    stock_quantity: Number(stock),
    price_dzd: Number(price),
    active: body.active,
  };
  const inventoryId = body.inventory_id === undefined || body.inventory_id === null ? null : body.inventory_id;
  if (inventoryId !== null && !isUuid(inventoryId)) return jsonResponse({ error: 'معرّف الصنف غير صالح.' }, 400);
  const { error } = await context.supabase.rpc('save_pharmacy_inventory', {
    p_pharmacy_id: pharmacy.user_id,
    p_inventory_id: inventoryId,
    p_name: values.name,
    p_category: values.category,
    p_stock_quantity: values.stock_quantity,
    p_price_dzd: values.price_dzd,
    p_active: values.active,
  });
  if (error) return jsonResponse({
    error: error.message.includes('لم يُعثر') ? 'لم يُعثر على الصنف في مخزون صيدليتك.' : 'تعذر حفظ الصنف أو تسجيل حركة المخزون.',
  }, error.message.includes('لم يُعثر') ? 404 : 500);
  return jsonResponse({ ok: true });
}

async function createOrder(context: Context, body: Body) {
  const patient = await verifiedProfile(context, 'patient');
  if (!isProfileId(body.pharmacy_id) || !Array.isArray(body.items) || body.items.length < 1 || body.items.length > 30) {
    return jsonResponse({ error: 'اختر صيدلية وصنفاً واحداً على الأقل.' }, 400);
  }
  const items: { inventory_id: string; quantity: number }[] = [];
  for (const entry of body.items) {
    if (!entry || typeof entry !== 'object') {
      return jsonResponse({ error: 'تحقق من الأصناف والكميات المطلوبة.' }, 400);
    }
    const candidate = entry as Record<string, unknown>;
    if (!isUuid(candidate.inventory_id) || !Number.isSafeInteger(candidate.quantity)) {
      return jsonResponse({ error: 'تحقق من الأصناف والكميات المطلوبة.' }, 400);
    }
    const quantity = candidate.quantity as number;
    if (quantity < 1 || quantity > 1000) {
      return jsonResponse({ error: 'تحقق من الأصناف والكميات المطلوبة.' }, 400);
    }
    items.push({ inventory_id: candidate.inventory_id, quantity });
  }
  const method = body.delivery_method;
  const address = typeof body.delivery_address === 'string' ? body.delivery_address.trim() : null;
  const phone = typeof body.delivery_contact_phone === 'string' ? body.delivery_contact_phone.trim() : null;
  if (
    (method !== 'pickup' && method !== 'delivery') ||
    (method === 'delivery' && (!address || address.length < 8 || address.length > 500 || !phone || phone.length < 6 || phone.length > 32))
  ) return jsonResponse({ error: 'أدخل عنوان التوصيل ورقم الاتصال بشكل صحيح، أو اختر الاستلام من الصيدلية.' }, 400);

  const { data, error } = await context.supabase.rpc('place_pharmacy_order', {
    p_patient_id: patient.user_id,
    p_pharmacy_id: body.pharmacy_id,
    p_items: items,
    p_delivery_method: method,
    p_delivery_address: method === 'delivery' ? address : null,
    p_delivery_contact_phone: method === 'delivery' ? phone : null,
  });
  if (error) {
    const message = error.message.includes('غير متوفرة')
      ? 'الكمية المطلوبة لم تعد متوفرة. حدّث القائمة ثم أعد المحاولة.'
      : error.message.includes('غير متاح')
        ? 'أحد الأصناف لم يعد متاحاً لدى هذه الصيدلية.'
        : 'تعذر حفظ الطلب. تحقق من توفر المخزون ثم حاول مجدداً.';
    return jsonResponse({ error: message }, 409);
  }
  return jsonResponse({ ok: true, order_id: data });
}

async function updateOrder(context: Context, body: Body) {
  if (!isUuid(body.order_id) || typeof body.status !== 'string') {
    return jsonResponse({ error: 'بيانات تحديث الطلب غير صالحة.' }, 400);
  }
  const role = context.decoded.app_role;
  if (role !== 'patient' && role !== 'pharmacy') return jsonResponse({ error: 'هذه العملية غير متاحة لفئة حسابك.' }, 403);
  const actor = await verifiedProfile(context, role);
  const { error } = await context.supabase.rpc('transition_pharmacy_order', {
    p_order_id: body.order_id,
    p_actor_id: actor.user_id,
    p_actor_role: role,
    p_next_status: body.status,
  });
  if (error) {
    return jsonResponse({
      error: error.message.includes('لا يسمح') || error.message.includes('لا تملك')
        ? 'لا يسمح بهذا التغيير في حالة الطلب.'
        : 'تعذر تحديث حالة الطلب. ربما تغيرت حالته؛ حدّث القائمة.',
    }, 409);
  }
  return jsonResponse({ ok: true });
}

async function handler(request: Request) {
  const methodResponse = await handleOptions(request);
  if (methodResponse) return methodResponse;
  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (contentLength > 64 * 1024) return jsonResponse({ error: 'بيانات الطلب أكبر من الحد المسموح.' }, 413);
  let context: Context;
  try {
    context = await authorizeRequest(request);
  } catch (error) {
    if (error instanceof Response) return jsonResponse({ error: await error.text() }, error.status);
    return jsonResponse({ error: 'تعذر التحقق من جلسة الدخول.' }, 500);
  }
  let body: Body;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    body = parsed as Body;
  } catch {
    return jsonResponse({ error: 'أرسل بيانات صالحة بصيغة JSON.' }, 400);
  }
  try {
    if (body.action === 'dashboard') return await pharmacyDashboard(context);
    if (body.action === 'catalog') return await patientCatalog(context, body);
    if (body.action === 'save-inventory') return await saveInventory(context, body);
    if (body.action === 'create-order') return await createOrder(context, body);
    if (body.action === 'update-order') return await updateOrder(context, body);
    return jsonResponse({ error: 'العملية المطلوبة غير معروفة.' }, 400);
  } catch (error) {
    if (error instanceof Response) return jsonResponse({ error: await error.text() }, error.status);
    return jsonResponse({ error: 'تعذر إكمال العملية. أعد المحاولة أو تواصل مع الدعم.' }, 500);
  }
}

Deno.serve(handler);
