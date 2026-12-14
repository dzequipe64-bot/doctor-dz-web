import { verifyChargilySignature } from '../_shared/chargily-signature.js';
import { createServiceRoleClient, handleOptions, jsonResponse } from '../_shared/platform.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const maxWebhookBytes = 1024 * 1024;
const mode = Deno.env.get('CHARGILY_MODE');
const liveMode = mode === 'live';

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as JsonRecord
    : null;
}

async function handler(request: Request) {
  const methodResponse = await handleOptions(request);
  if (methodResponse) return methodResponse;
  if (mode !== 'test' && mode !== 'live') return jsonResponse({ error: 'وضع Chargily غير مهيأ.' }, 503);

  const secretKey = Deno.env.get('CHARGILY_API_SECRET_KEY');
  if (!secretKey) return jsonResponse({ error: 'مفتاح Chargily غير مهيأ.' }, 503);

  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(contentLength) && contentLength > maxWebhookBytes) {
    return jsonResponse({ error: 'حجم إشعار Chargily يتجاوز الحد المسموح.' }, 413);
  }

  const reader = request.body?.getReader();
  if (!reader) return jsonResponse({ error: 'إشعار Chargily فارغ.' }, 400);
  const chunks: Uint8Array[] = [];
  let bodySize = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bodySize += value.byteLength;
      if (bodySize > maxWebhookBytes) {
        return jsonResponse({ error: 'حجم إشعار Chargily يتجاوز الحد المسموح.' }, 413);
      }
      chunks.push(value);
    }
  } catch {
    return jsonResponse({ error: 'تعذر قراءة إشعار Chargily.' }, 400);
  }
  if (!bodySize) {
    return jsonResponse({ error: 'إشعار Chargily فارغ.' }, 400);
  }
  const rawBody = new Uint8Array(bodySize);
  let offset = 0;
  for (const chunk of chunks) {
    rawBody.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const signature = request.headers.get('signature') ?? '';
  let validSignature = false;
  try {
    validSignature = await verifyChargilySignature(rawBody, signature, secretKey);
  } catch {
    return jsonResponse({ error: 'تعذر التحقق من توقيع Chargily.' }, 500);
  }
  if (!validSignature) return jsonResponse({ error: 'توقيع Chargily غير صالح.' }, 403);

  let event: JsonRecord | null;
  try {
    event = asRecord(JSON.parse(new TextDecoder().decode(rawBody)));
  } catch {
    return jsonResponse({ error: 'محتوى إشعار Chargily غير صالح.' }, 400);
  }
  const checkout = asRecord(event?.data);
  if (typeof event?.id !== 'string' || typeof event.type !== 'string' ||
    typeof checkout?.id !== 'string' || typeof checkout.status !== 'string' ||
    typeof checkout.currency !== 'string' ||
    (typeof checkout.amount !== 'number' && typeof checkout.amount !== 'string')) {
    return jsonResponse({ error: 'حقول إشعار Chargily الأساسية ناقصة.' }, 400);
  }
  // Chargily sends livemode as a boolean or a string.
  if (String(event.livemode) !== String(liveMode)) {
    return jsonResponse({ error: 'وضع إشعار Chargily لا يطابق إعداد الخادم.' }, 403);
  }
  const amount = typeof checkout.amount === 'number' ? checkout.amount : Number(checkout.amount);
  if (!Number.isSafeInteger(amount) || amount < 1) {
    return jsonResponse({ error: 'مبلغ إشعار Chargily غير صالح.' }, 400);
  }

  try {
    const supabase = createServiceRoleClient();
    const { data, error } = await supabase.rpc('apply_chargily_checkout_event', {
      p_event_id: event.id,
      p_event_type: event.type,
      p_checkout_id: checkout.id,
      p_provider_status: checkout.status,
      p_amount: amount,
      p_currency: checkout.currency,
      p_livemode: liveMode,
      p_metadata: asRecord(checkout.metadata) ?? {},
    });
    if (error) {
      console.error('Unable to record verified Chargily event', error.message);
      return jsonResponse({ error: 'تعذر تسجيل نتيجة دفع Chargily.' }, 500);
    }
    return jsonResponse({ received: true, outcome: asRecord(data)?.outcome ?? 'recorded' });
  } catch (error) {
    console.error('Chargily webhook processing failed', error instanceof Error ? error.message : 'Unknown error');
    return jsonResponse({ error: 'تعذر معالجة إشعار Chargily.' }, 500);
  }
}

Deno.serve(handler);
