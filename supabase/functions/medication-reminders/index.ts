import { authorizeRequest, handleOptions, jsonResponse } from '../_shared/platform.ts';

declare const Deno: {
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

function isValidSubscription(value: unknown): value is {
  endpoint: string;
  keys: { p256dh: string; auth: string };
} {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  try {
    const url = new URL(String(candidate.endpoint ?? ''));
    const trustedPushHosts = new Set([
      'fcm.googleapis.com',
      'updates.push.services.mozilla.com',
      'web.push.apple.com',
    ]);
    return url.protocol === 'https:' && trustedPushHosts.has(url.hostname.toLowerCase())
      && (url.port === '' || url.port === '443')
      && typeof candidate.keys?.p256dh === 'string' && candidate.keys.p256dh.length <= 256
      && typeof candidate.keys.auth === 'string' && candidate.keys.auth.length <= 256;
  } catch {
    return false;
  }
}

async function handler(request: Request) {
  const methodResponse = await handleOptions(request);
  if (methodResponse) return methodResponse;

  let body: Record<string, unknown>;
  try {
    body = await request.json() as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'بيانات الاشتراك غير صالحة.' }, 400);
  }

  let decoded;
  let supabase;
  try {
    ({ decoded, supabase } = await authorizeRequest(request));
  } catch (error) {
    if (error instanceof Response) return jsonResponse({ error: await error.text() }, error.status);
    return jsonResponse({ error: 'تعذر التحقق من الحساب.' }, 500);
  }

  if (decoded.app_role !== 'patient') return jsonResponse({ error: 'التذكيرات متاحة لحساب المريض فقط.' }, 403);
  const { data: patient, error: profileError } = await supabase.from('profiles')
    .select('user_id').eq('user_id', decoded.uid).eq('category', 'patient').eq('status', 'ready').maybeSingle();
  if (profileError || !patient) return jsonResponse({ error: 'حساب المريض غير نشط.' }, 403);

  if (body.action === 'email-status') {
    const [{ data: account, error: accountError }, { data: preference, error: preferenceError }] = await Promise.all([
      supabase.from('profiles').select('email').eq('user_id', decoded.uid).maybeSingle(),
      supabase.from('reminder_email_preferences').select('email_enabled').eq('user_id', decoded.uid).maybeSingle(),
    ]);
    if (accountError || preferenceError) return jsonResponse({ error: 'تعذر التحقق من تذكيرات البريد.' }, 500);
    return jsonResponse({ enabled: preference?.email_enabled === true, has_email: Boolean(account?.email) });
  }

  if (body.action === 'email-set') {
    if (typeof body.enabled !== 'boolean') return jsonResponse({ error: 'بيانات تذكيرات البريد غير صالحة.' }, 400);
    if (body.enabled) {
      const { data: account, error: accountError } = await supabase.from('profiles').select('email').eq('user_id', decoded.uid).maybeSingle();
      if (accountError) return jsonResponse({ error: 'تعذر التحقق من بريد الحساب.' }, 500);
      if (!account?.email) return jsonResponse({ error: 'لا يوجد بريد إلكتروني مرتبط بحسابك لإرسال التذكيرات إليه.' }, 400);
    }
    const { error } = await supabase.from('reminder_email_preferences')
      .upsert({ user_id: decoded.uid, email_enabled: body.enabled, updated_at: new Date().toISOString() });
    if (error) return jsonResponse({ error: 'تعذر حفظ تفضيل تذكيرات البريد.' }, 500);
    return jsonResponse({ ok: true, enabled: body.enabled });
  }

  if (body.action === 'status') {
    const endpoint = typeof body.endpoint === 'string' ? body.endpoint : '';
    if (!endpoint || endpoint.length > 2048) return jsonResponse({ active: false });
    const { data: existing, error } = await supabase.from('medication_push_subscriptions')
      .select('user_id').eq('endpoint', endpoint).maybeSingle();
    if (error) return jsonResponse({ error: 'تعذر التحقق من حالة الإشعارات.' }, 500);
    return jsonResponse({ active: existing?.user_id === decoded.uid });
  }

  if (body.action === 'subscribe') {
    if (!isValidSubscription(body.subscription)) {
      return jsonResponse({ error: 'تعذر التحقق من اشتراك الإشعارات.' }, 400);
    }
    const { data: existing, error: existingError } = await supabase.from('medication_push_subscriptions')
      .select('id, user_id').eq('endpoint', body.subscription.endpoint).maybeSingle();
    if (existingError) return jsonResponse({ error: 'تعذر التحقق من ملكية الاشتراك.' }, 500);
    if (existing && existing.user_id !== decoded.uid) {
      return jsonResponse({ error: 'هذا الاشتراك مرتبط بحساب آخر. ألغِ الاشتراك السابق من الحساب أو المتصفح أولاً.' }, 409);
    }
    const subscriptionRow = {
      user_id: decoded.uid,
      endpoint: body.subscription.endpoint,
      p256dh: body.subscription.keys.p256dh,
      auth_key: body.subscription.keys.auth,
      updated_at: new Date().toISOString(),
    };
    const { error } = existing
      ? await supabase.from('medication_push_subscriptions').update(subscriptionRow).eq('id', existing.id).eq('user_id', decoded.uid)
      : await supabase.from('medication_push_subscriptions').insert(subscriptionRow);
    if (error) return jsonResponse({ error: 'تعذر حفظ إذن الإشعارات بأمان.' }, 500);
    return jsonResponse({ ok: true });
  }

  if (body.action === 'unsubscribe') {
    const endpoint = typeof body.endpoint === 'string' ? body.endpoint : '';
    if (endpoint.length > 2048) return jsonResponse({ error: 'بيانات الإلغاء غير صالحة.' }, 400);
    const { data: existing, error: existingError } = await supabase.from('medication_push_subscriptions')
      .select('user_id').eq('endpoint', endpoint).maybeSingle();
    if (existingError) return jsonResponse({ error: 'تعذر التحقق من ملكية الاشتراك.' }, 500);
    if (existing && existing.user_id !== decoded.uid) {
      return jsonResponse({ error: 'هذا الاشتراك مرتبط بحساب آخر. ألغِه من الحساب السابق أولاً.' }, 409);
    }
    const { error } = await supabase.from('medication_push_subscriptions')
      .delete().eq('user_id', decoded.uid).eq('endpoint', endpoint);
    if (error) return jsonResponse({ error: 'تعذر إلغاء الاشتراك من الخادم.' }, 500);
    return jsonResponse({ ok: true });
  }

  return jsonResponse({ error: 'العملية المطلوبة غير معروفة.' }, 400);
}

Deno.serve(handler);
