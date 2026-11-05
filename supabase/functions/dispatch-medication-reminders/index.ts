import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2.58.0';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

function requiredEnv(name: string) {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing ${name}. Configure it in the Supabase Edge Function secrets.`);
  return value;
}

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

function localDateAndTime(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Algiers',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`,
  };
}

async function handler(request: Request) {
  if (request.method !== 'POST') return jsonResponse({ error: 'استخدم POST.' }, 405);
  const configuredSecret = requiredEnv('REMINDER_DISPATCH_SECRET');
  if (request.headers.get('x-reminder-secret') !== configuredSecret) {
    return jsonResponse({ error: 'غير مصرح.' }, 401);
  }

  const client = createClient(requiredEnv('SUPABASE_URL'), requiredEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const publicKey = requiredEnv('VAPID_PUBLIC_KEY');
  const privateKey = requiredEnv('VAPID_PRIVATE_KEY');
  const subject = requiredEnv('VAPID_SUBJECT');
  webpush.setVapidDetails(subject, publicKey, privateKey);

  const { date, time } = localDateAndTime(new Date());
  const { data: medications, error: medicationError } = await client.from('patient_medications')
    .select('id, patient_id, reminder_times')
    .eq('is_active', true)
    .eq('reminder_enabled', true)
    .lte('start_date', date)
    .or(`end_date.is.null,end_date.gte.${date}`);
  if (medicationError) return jsonResponse({ error: 'تعذر تحميل التذكيرات.' }, 500);

  let sent = 0;
  let skipped = 0;
  let failed = 0;
  for (const medication of medications ?? []) {
    if (!Array.isArray(medication.reminder_times) || !medication.reminder_times.includes(time)) continue;

    const { data: subscriptions, error: subscriptionError } = await client.from('medication_push_subscriptions')
      .select('id, endpoint, p256dh, auth_key').eq('user_id', medication.patient_id);
    if (subscriptionError) { failed += 1; continue; }
    if (!subscriptions?.length) { skipped += 1; continue; }

    const { data: delivery, error: deliveryError } = await client.from('medication_reminder_deliveries')
      .insert({
        medication_id: medication.id,
        user_id: medication.patient_id,
        local_date: date,
        local_time: time,
        status: 'queued',
      })
      .select('id')
      .maybeSingle();
    if (deliveryError || !delivery) { skipped += 1; continue; }

    let deliveryFailed = false;
    await Promise.all(subscriptions.map(async (subscription) => {
      try {
        await webpush.sendNotification({
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth_key },
        }, JSON.stringify({
          title: 'تذكير دوائي · Doctor DZ',
          body: 'حان موعد تذكيرك الدوائي. افتح التطبيق لمراجعة خطتك.',
          url: '/medical-file#medications',
        }), { TTL: 300 });
      } catch (error) {
        deliveryFailed = true;
        const statusCode = (error as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          await client.from('medication_push_subscriptions').delete().eq('id', subscription.id);
        }
      }
    }));
    await client.from('medication_reminder_deliveries')
      .update({ status: deliveryFailed ? 'failed' : 'sent' }).eq('id', delivery.id);
    if (deliveryFailed) failed += 1;
    else sent += 1;
  }

  return jsonResponse({ ok: true, scheduled_slot: `${date} ${time}`, sent, skipped, failed });
}

Deno.serve(handler);
