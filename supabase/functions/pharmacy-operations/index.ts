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

async function verifiedProfile(context: Context, role: 'pharmacy') {
  if (context.decoded.app_role !== role) {
    throw new Response('هذه العملية غير متاحة لفئة حسابك.', { status: 403 });
  }
  const { data: profile, error } = await context.supabase
    .from('profiles')
    .select('user_id, full_name, category, status, email, phone, wilaya, municipality, pharmacy_address, latitude, longitude, pharmacy_responsible_name, pharmacy_license_number, pharmacy_license_type, pharmacy_working_hours, pharmacy_on_call_hours, directory_visible')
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

async function pharmacyDashboard(context: Context) {
  const pharmacy = await verifiedProfile(context, 'pharmacy');
  const [inventoryResult, countResult] = await Promise.all([
    context.supabase.from('pharmacy_inventory')
      .select('id, name, category, dci, active_ingredient, concentration, dosage_form, package_size, manufacturer, barcode, legal_category, stock_quantity, price_dzd, purchase_price_dzd, minimum_stock, maximum_stock, storage_location, active, archived_at, updated_at')
      .eq('pharmacy_id', pharmacy.user_id).order('updated_at', { ascending: false }).limit(1000),
    context.supabase.from('pharmacy_inventory').select('id', { count: 'exact', head: true })
      .eq('pharmacy_id', pharmacy.user_id).eq('active', true).is('archived_at', null),
  ]);
  if (inventoryResult.error || countResult.error) {
    return jsonResponse({ error: 'تعذر تحميل بيانات تشغيل الصيدلية.' }, 500);
  }
  const inventory = inventoryResult.data ?? [];
  return jsonResponse({
    counts: {
      active_inventory: countResult.count ?? 0,
      low_stock: inventory.filter((item) =>
        item.active && item.archived_at === null && item.stock_quantity <= (item.minimum_stock ?? 5)).length,
    },
    inventory,
    profile,
  });
}

async function saveProduct(context: Context, body: Body) {
  const pharmacy = await verifiedProfile(context, 'pharmacy');
  const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
  const integer = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) ? value : Number.NaN;
  const inventoryId = body.inventory_id == null ? null : body.inventory_id;
  if (inventoryId !== null && !isUuid(inventoryId)) {
    return jsonResponse({ error: 'معرّف الدواء غير صالح.' }, 400);
  }
  const name = text(body.name);
  const salePrice = integer(body.sale_price_dzd);
  const purchasePrice = integer(body.purchase_price_dzd);
  const minimum = integer(body.minimum_stock);
  const maximum = integer(body.maximum_stock);
  if (
    name.length < 2 || name.length > 160 ||
    !Number.isSafeInteger(salePrice) || salePrice < 1 || salePrice > 100000000 ||
    !Number.isSafeInteger(purchasePrice) || purchasePrice < 0 || purchasePrice > 100000000 ||
    !Number.isSafeInteger(minimum) || minimum < 0 || minimum > 100000 ||
    !Number.isSafeInteger(maximum) || maximum < minimum || maximum > 100000
  ) {
    return jsonResponse({ error: 'تحقق من اسم الدواء والأسعار وحدود المخزون.' }, 400);
  }
  const { error } = await context.supabase.rpc('save_pharmacy_product', {
    p_pharmacy_id: pharmacy.user_id,
    p_inventory_id: inventoryId,
    p_name: name,
    p_category: text(body.category),
    p_dci: text(body.dci),
    p_active_ingredient: text(body.active_ingredient),
    p_concentration: text(body.concentration),
    p_dosage_form: text(body.dosage_form),
    p_package_size: text(body.package_size),
    p_manufacturer: text(body.manufacturer),
    p_barcode: text(body.barcode),
    p_purchase_price_dzd: purchasePrice,
    p_sale_price_dzd: salePrice,
    p_minimum_stock: minimum,
    p_maximum_stock: maximum,
    p_storage_location: text(body.storage_location),
    p_legal_category: text(body.legal_category),
    p_active: body.active === true,
  });
  if (error) return jsonResponse({ error: 'تعذر حفظ بيانات الدواء.' }, 500);
  return jsonResponse({ ok: true });
}

async function archiveProduct(context: Context, body: Body) {
  const pharmacy = await verifiedProfile(context, 'pharmacy');
  if (!isUuid(body.inventory_id)) return jsonResponse({ error: 'معرّف الدواء غير صالح.' }, 400);
  const { error } = await context.supabase
    .from('pharmacy_inventory')
    .update({ active: false, archived_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', body.inventory_id).eq('pharmacy_id', pharmacy.user_id);
  if (error) return jsonResponse({ error: 'تعذر أرشفة الدواء.' }, 500);
  return jsonResponse({ ok: true });
}

async function updateAvailability(context: Context, body: Body) {
  const pharmacy = await verifiedProfile(context, 'pharmacy');
  if (!isUuid(body.inventory_id) || !Number.isSafeInteger(body.quantity) ||
      Number(body.quantity) < 0 || Number(body.quantity) > 100000) {
    return jsonResponse({ error: 'معرّف الدواء أو كمية التوفر غير صالحة.' }, 400);
  }
  const { data, error } = await context.supabase.from('pharmacy_inventory')
    .update({ stock_quantity: Number(body.quantity), updated_at: new Date().toISOString() })
    .eq('id', body.inventory_id)
    .eq('pharmacy_id', pharmacy.user_id)
    .eq('active', true)
    .is('archived_at', null)
    .select('id')
    .maybeSingle();
  if (error) return jsonResponse({ error: 'تعذر تحديث كمية التوفر.' }, 500);
  if (!data) return jsonResponse({ error: 'الدواء غير موجود أو لم يعد منشوراً.' }, 404);
  return jsonResponse({ ok: true });
}

async function saveProfile(context: Context, body: Body) {
  const pharmacy = await verifiedProfile(context, 'pharmacy');
  const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
  const latitude = typeof body.latitude === 'number' ? body.latitude : null;
  const longitude = typeof body.longitude === 'number' ? body.longitude : null;
  const { error } = await context.supabase.rpc('save_pharmacy_profile', {
    p_pharmacy_id: pharmacy.user_id,
    p_full_name: text(body.full_name),
    p_responsible_name: text(body.responsible_name),
    p_phone: text(body.phone),
    p_email: text(body.email),
    p_wilaya: text(body.wilaya),
    p_municipality: text(body.municipality),
    p_address: text(body.address),
    p_latitude: latitude,
    p_longitude: longitude,
    p_license_number: text(body.license_number),
    p_license_type: text(body.license_type),
    p_working_hours: text(body.working_hours),
    p_on_call_hours: text(body.on_call_hours),
    p_directory_visible: body.directory_visible === true,
  });
  if (error) return jsonResponse({ error: 'تعذر حفظ ملف الصيدلية.' }, 500);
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
    if (body.action === 'save-product') return await saveProduct(context, body);
    if (body.action === 'archive-product') return await archiveProduct(context, body);
    if (body.action === 'update-availability') return await updateAvailability(context, body);
    if (body.action === 'save-profile') return await saveProfile(context, body);
    return jsonResponse({ error: 'اقتصر مسار الصيدلية على إدارة دليل الأدوية والملف العام؛ البيع والطلبات والدفع غير متاحة.' }, 410);
  } catch (error) {
    if (error instanceof Response) return jsonResponse({ error: await error.text() }, error.status);
    return jsonResponse({ error: 'تعذر إكمال العملية.' }, 500);
  }
}

Deno.serve(handler);
