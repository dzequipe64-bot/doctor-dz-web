import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2.58.0';
import { emailConfigured, sendEmail, siteUrl } from '../_shared/email.ts';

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

type Client = ReturnType<typeof createClient>;

// Emails of the users that opted in to email reminders (never anyone else).
async function optedInEmails(client: Client, userIds: string[]) {
  const emails = new Map<string, string>();
  if (!userIds.length || !emailConfigured()) return emails;
  const { data: preferences } = await client.from('reminder_email_preferences')
    .select('user_id').eq('email_enabled', true).in('user_id', userIds);
  const optedIn = (preferences ?? []).map((row) => row.user_id as string);
  if (!optedIn.length) return emails;
  const { data: profiles } = await client.from('profiles').select('user_id, email').in('user_id', optedIn);
  for (const profile of profiles ?? []) if (profile.email) emails.set(profile.user_id as string, profile.email as string);
  return emails;
}

// Appointment reminders: one email per appointment time, 24 hours ahead, only when the
// appointment asked for a reminder. The text carries the date and time only.
async function sendAppointmentEmails(client: Client) {
  const result = { sent: 0, failed: 0 };
  if (!emailConfigured()) return result;
  const now = new Date();
  const { data: appointments } = await client.from('doctor_appointments')
    .select('id, patient_id, starts_at')
    .eq('reminder_requested', true)
    .eq('status', 'confirmed')
    .not('patient_id', 'is', null)
    .gt('starts_at', now.toISOString())
    .lte('starts_at', new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString())
    .order('starts_at', { ascending: true })
    .limit(50);
  if (!appointments?.length) return result;

  const { data: done } = await client.from('appointment_reminder_deliveries')
    .select('appointment_id, starts_at').in('appointment_id', appointments.map((item) => item.id));
  const delivered = new Set((done ?? []).map((row) => `${row.appointment_id}|${new Date(row.starts_at as string).getTime()}`));
  const pending = appointments.filter((item) => !delivered.has(`${item.id}|${new Date(item.starts_at as string).getTime()}`));
  if (!pending.length) return result;

  const { data: profiles } = await client.from('profiles').select('user_id, email')
    .in('user_id', [...new Set(pending.map((item) => item.patient_id as string))]);
  const emailByUser = new Map((profiles ?? []).map((profile) => [profile.user_id as string, profile.email as string | null]));

  for (const appointment of pending) {
    const email = emailByUser.get(appointment.patient_id as string);
    if (!email) continue;
    const { error: claimError } = await client.from('appointment_reminder_deliveries')
      .insert({ appointment_id: appointment.id, starts_at: appointment.starts_at, channel: 'email', status: 'failed' });
    if (claimError) continue;
    const local = localDateAndTime(new Date(appointment.starts_at as string));
    const ok = await sendEmail(
      email,
      'تذكير بموعدك الطبي · Doctor DZ',
      `لديك موعد طبي بتاريخ ${local.date} على الساعة ${local.time} (توقيت الجزائر). افتح التطبيق لمراجعة التفاصيل.\n\n${siteUrl}\n\nDoctor DZ`,
    );
    if (ok) {
      await client.from('appointment_reminder_deliveries').update({ status: 'sent' })
        .eq('appointment_id', appointment.id).eq('starts_at', appointment.starts_at).eq('channel', 'email');
      result.sent += 1;
    } else result.failed += 1;
  }
  return result;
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
  // Web Push is optional here: without VAPID keys only the email channel runs.
  const publicKey = Deno.env.get('VAPID_PUBLIC_KEY');
  const privateKey = Deno.env.get('VAPID_PRIVATE_KEY');
  const subject = Deno.env.get('VAPID_SUBJECT');
  const pushReady = Boolean(publicKey && privateKey && subject);
  if (pushReady) webpush.setVapidDetails(subject as string, publicKey as string, privateKey as string);

  const { date, time } = localDateAndTime(new Date());
  const { data: medications, error: medicationError } = await client.from('patient_medications')
    .select('id, patient_id, reminder_times')
    .eq('is_active', true)
    .eq('reminder_enabled', true)
    .lte('start_date', date)
    .or(`end_date.is.null,end_date.gte.${date}`);
  if (medicationError) return jsonResponse({ error: 'تعذر تحميل التذكيرات.' }, 500);

  const due = (medications ?? []).filter((medication) => Array.isArray(medication.reminder_times) && medication.reminder_times.includes(time));
  const emails = await optedInEmails(client, [...new Set(due.map((medication) => medication.patient_id as string))]);
  const emailedThisSlot = new Set<string>();

  let sent = 0;
  let skipped = 0;
  let failed = 0;
  for (const medication of due) {
    const { data: subscriptions, error: subscriptionError } = pushReady
      ? await client.from('medication_push_subscriptions')
        .select('id, endpoint, p256dh, auth_key').eq('user_id', medication.patient_id)
      : { data: [], error: null };
    if (subscriptionError) { failed += 1; continue; }
    const email = emails.get(medication.patient_id as string);
    if (!subscriptions?.length && !email) { skipped += 1; continue; }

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
    await Promise.all((subscriptions ?? []).map(async (subscription) => {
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
    // One email per patient and slot, however many medicines share the time. Generic text only.
    if (email && !emailedThisSlot.has(medication.patient_id as string)) {
      emailedThisSlot.add(medication.patient_id as string);
      const ok = await sendEmail(
        email,
        'تذكير دوائي · Doctor DZ',
        `حان موعد تذكيرك الدوائي. افتح التطبيق لمراجعة خطتك.\n\n${siteUrl}/medical-file\n\nDoctor DZ`,
      );
      if (!ok) deliveryFailed = true;
    }
    await client.from('medication_reminder_deliveries')
      .update({ status: deliveryFailed ? 'failed' : 'sent' }).eq('id', delivery.id);
    if (deliveryFailed) failed += 1;
    else sent += 1;
  }

  const appointments = await sendAppointmentEmails(client);
  return jsonResponse({ ok: true, scheduled_slot: `${date} ${time}`, sent, skipped, failed, appointment_emails: appointments });
}

Deno.serve(handler);
