import { authorizeRequest, handleOptions, jsonResponse } from '../_shared/platform.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const chargilyApis = {
  test: 'https://pay.chargily.net/test/api/v2',
  live: 'https://pay.chargily.net/api/v2',
} as const;
type ChargilyMode = keyof typeof chargilyApis;
const professionalRoles = new Set(['doctor', 'pharmacy', 'lab', 'radiology', 'clinic']);

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as JsonRecord
    : null;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function isCheckoutUrl(value: unknown, checkoutId: string, mode: ChargilyMode) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' &&
      url.hostname === 'pay.chargily.dz' &&
      url.pathname === `${mode === 'test' ? '/test' : ''}/checkouts/${checkoutId}/pay` &&
      !url.search && !url.hash && !url.username && !url.password;
  } catch {
    return false;
  }
}

function getConfig() {
  const mode = Deno.env.get('CHARGILY_MODE');
  if (mode !== 'test' && mode !== 'live') {
    throw new Response('بوابة Chargily متوقفة حتى تهيئة وضع الدفع.', { status: 503 });
  }
  const secretKey = Deno.env.get('CHARGILY_API_SECRET_KEY');
  if (!secretKey) {
    throw new Response('أضف مفتاح Chargily إلى أسرار Supabase أولاً.', { status: 503 });
  }
  if (mode === 'live' && secretKey.startsWith('test_')) {
    throw new Response('مفتاح Chargily تجريبي بينما وضع الدفع حقيقي.', { status: 503 });
  }
  const appBaseUrl = Deno.env.get('APP_BASE_URL');
  if (!appBaseUrl) {
    throw new Response('عنوان التطبيق غير مهيأ لعودة الدفع.', { status: 503 });
  }
  let appUrl: URL;
  try {
    appUrl = new URL(appBaseUrl);
  } catch {
    throw new Response('عنوان التطبيق المهيأ غير صالح.', { status: 503 });
  }
  const localTestHost = ['localhost', '127.0.0.1'].includes(appUrl.hostname);
  if ((appUrl.protocol !== 'https:' && !(mode === 'test' && localTestHost && appUrl.protocol === 'http:')) ||
    appUrl.username || appUrl.password || appUrl.search || appUrl.hash) {
    throw new Response('عنوان العودة يجب أن يكون HTTPS صالحاً.', { status: 503 });
  }
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  if (!supabaseUrl) throw new Response('عنوان Supabase غير مهيأ.', { status: 503 });
  return {
    mode: mode as ChargilyMode,
    apiBase: chargilyApis[mode],
    secretKey,
    appBaseUrl: appUrl.origin,
    webhookEndpoint: `${supabaseUrl.replace(/\/+$/, '')}/functions/v1/chargily-webhook`,
  };
}

function rpcErrorResponse(code: string | undefined) {
  if (code === '42501') return jsonResponse({ error: 'يجب اعتماد الحساب المهني قبل الدفع.' }, 403);
  if (code === '22023') return jsonResponse({ error: 'بيانات خطة الدفع غير صالحة.' }, 400);
  if (code === 'P0002') return jsonResponse({ error: 'الخطة غير متاحة أو تغيّر سعرها.' }, 409);
  return jsonResponse({ error: 'تعذر إنشاء محاولة الدفع بأمان.' }, 500);
}

async function providerRequest(url: string, secretKey: string, init?: RequestInit) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${secretKey}`,
        ...(init?.headers ?? {}),
      },
    });
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new Error('Invalid Chargily response');
    }
    if (!response.ok) throw new Error(`Chargily API returned ${response.status}`);
    return asRecord(payload);
  } finally {
    clearTimeout(timeout);
  }
}

async function attachCheckout(
  supabase: Awaited<ReturnType<typeof authorizeRequest>>['supabase'],
  userId: string,
  attemptId: string,
  checkout: JsonRecord,
  mode: ChargilyMode,
) {
  const checkoutId = checkout.id;
  if (typeof checkoutId !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(checkoutId) ||
    checkout.livemode !== (mode === 'live') || checkout.status !== 'pending' ||
    typeof checkout.amount !== 'number' || typeof checkout.currency !== 'string' ||
    !isCheckoutUrl(checkout.checkout_url, checkoutId, mode)) {
    console.error('Unexpected Chargily checkout', { mode, livemode: checkout.livemode, checkoutUrl: checkout.checkout_url });
    throw new Error('Chargily returned a checkout with unexpected details');
  }

  const { error } = await supabase.rpc('attach_chargily_checkout', {
    p_user_id: userId,
    p_attempt_id: attemptId,
    p_checkout_id: checkoutId,
    p_checkout_url: checkout.checkout_url,
  });
  if (error) {
    console.error('Unable to attach Chargily checkout', error.message);
    throw new Error('تعذر حفظ رابط الدفع. لا تغلق الصفحة؛ أعد المحاولة بعد قليل.');
  }
  return checkout.checkout_url;
}

async function handler(request: Request) {
  const methodResponse = await handleOptions(request);
  if (methodResponse) return methodResponse;

  try {
    const { decoded, supabase } = await authorizeRequest(request);
    if (!professionalRoles.has(decoded.app_role)) {
      return jsonResponse({ error: 'الدفع عبر Chargily مخصص للحسابات المهنية المعتمدة.' }, 403);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: 'أرسل بيانات الدفع بصيغة JSON صحيحة.' }, 400);
    }
    const input = asRecord(body);
    if (!input) return jsonResponse({ error: 'بيانات الدفع غير صالحة.' }, 400);

    if (input.action === 'status') {
      const { data, error } = await supabase
        .from('payment_attempts')
        .select('status, amount_dzd, duration_months, created_at, plan:subscription_plans(name)')
        .eq('user_id', decoded.uid)
        .eq('provider', 'chargily')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) return jsonResponse({ error: 'تعذر تحميل حالة دفع Chargily.' }, 500);
      if (!data) return jsonResponse({ payment_attempt: null });
      const plan = asRecord(data.plan);
      return jsonResponse({
        payment_attempt: {
          status: data.status,
          amount_dzd: data.amount_dzd,
          duration_months: data.duration_months,
          created_at: data.created_at,
          plan_name: typeof plan?.name === 'string' ? plan.name : 'اشتراك مهني',
        },
      });
    }

    if (!isUuid(input.plan_id)) return jsonResponse({ error: 'اختر خطة مهنية صالحة.' }, 400);
    const config = getConfig();
    const createAttempt = () => supabase.rpc('create_chargily_payment_attempt', {
      p_user_id: decoded.uid,
      p_plan_id: input.plan_id,
    });
    let { data, error } = await createAttempt();
    if (error) return rpcErrorResponse(error.code);
    let attempt = asRecord(data);
    if (typeof attempt?.attempt_id === 'string' && typeof attempt.checkout_url === 'string' &&
      typeof attempt.provider_checkout_id === 'string' &&
      !isCheckoutUrl(attempt.checkout_url, attempt.provider_checkout_id, config.mode)) {
      const { error: cancelError } = await supabase.rpc('cancel_stale_chargily_attempt', {
        p_user_id: decoded.uid,
        p_attempt_id: attempt.attempt_id,
      });
      if (cancelError) return rpcErrorResponse(cancelError.code);
      ({ data, error } = await createAttempt());
      if (error) return rpcErrorResponse(error.code);
      attempt = asRecord(data);
    }
    if (!attempt || typeof attempt.attempt_id !== 'string' ||
      typeof attempt.amount_dzd !== 'number' ||
      typeof attempt.duration_months !== 'number' ||
      typeof attempt.plan_name !== 'string') {
      return jsonResponse({ error: 'تعذر قراءة محاولة الدفع التي أنشأها الخادم.' }, 500);
    }

    if (typeof attempt.checkout_url === 'string' &&
      typeof attempt.provider_checkout_id === 'string') {
      if (!isCheckoutUrl(attempt.checkout_url, attempt.provider_checkout_id, config.mode)) {
        return jsonResponse({ error: 'رابط الدفع المحفوظ لا يطابق وضع الدفع الحالي.' }, 502);
      }
      return jsonResponse({ checkout_url: attempt.checkout_url, reused: true });
    }
    if (attempt.creating === true) {
      return jsonResponse({ error: 'جارٍ إنشاء صفحة الدفع. أعد المحاولة خلال لحظات.' }, 409);
    }

    let checkout: JsonRecord | null;
    if (typeof attempt.provider_checkout_id === 'string') {
      checkout = await providerRequest(
        `${config.apiBase}/checkouts/${encodeURIComponent(attempt.provider_checkout_id)}`,
        config.secretKey,
      );
    } else {
      const appBase = config.appBaseUrl;
      const response = await providerRequest(`${config.apiBase}/checkouts`, config.secretKey, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: attempt.amount_dzd,
          currency: 'dzd',
          description: `اشتراك Doctor DZ - ${attempt.plan_name}`,
          locale: 'ar',
          success_url: `${appBase}/payment/result?provider=chargily`,
          failure_url: `${appBase}/payment/result?provider=chargily`,
          webhook_endpoint: config.webhookEndpoint,
          metadata: {
            attempt_id: attempt.attempt_id,
            user_id: decoded.uid,
            plan_id: input.plan_id,
          },
        }),
      });
      checkout = response;
    }

    if (!checkout || checkout.amount !== attempt.amount_dzd || checkout.currency !== 'dzd') {
      await supabase.rpc('mark_chargily_checkout_failed', {
        p_user_id: decoded.uid,
        p_attempt_id: attempt.attempt_id,
      });
      return jsonResponse({ error: 'لم تُطابق استجابة Chargily مبلغ الخطة؛ لم نعرض رابط الدفع.' }, 502);
    }

    let checkoutUrl: string;
    try {
      checkoutUrl = await attachCheckout(supabase, decoded.uid, attempt.attempt_id, checkout, config.mode);
    } catch (caught) {
      if (!attempt.provider_checkout_id) {
        const { error: failError } = await supabase.rpc('mark_chargily_checkout_failed', {
          p_user_id: decoded.uid,
          p_attempt_id: attempt.attempt_id,
        });
        if (failError) console.error('Unable to mark failed Chargily checkout', failError.message);
      }
      throw caught;
    }
    return jsonResponse({ checkout_url: checkoutUrl, reused: false });
  } catch (error) {
    if (error instanceof Response) return jsonResponse({ error: await error.text() }, error.status);
    console.error('Chargily checkout request failed', error instanceof Error ? error.message : 'Unknown error');
    return jsonResponse({ error: 'تعذر إنشاء الدفع عبر Chargily. يمكنك إعادة المحاولة أو استخدام التحويل اليدوي.' }, 502);
  }
}

Deno.serve(handler);
