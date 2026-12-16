import { cert, getApps, initializeApp } from 'npm:firebase-admin@14.5.0/app';
import { getAuth } from 'npm:firebase-admin@14.5.0/auth';
import { createClient } from 'npm:@supabase/supabase-js@2.58.0';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function requiredEnv(name: string) {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing ${name}. Configure it in the Supabase Edge Function secrets.`);
  return value;
}

function getFirebaseAuth() {
  const projectId = requiredEnv('FIREBASE_PROJECT_ID');
  const clientEmail = requiredEnv('FIREBASE_CLIENT_EMAIL');
  const privateKey = requiredEnv('FIREBASE_PRIVATE_KEY').replace(/\\n/g, '\n');
  const app = getApps().find((candidate) => candidate.name === 'doctor-dz-facility-staff-invitations') ??
    initializeApp(
      { credential: cert({ projectId, clientEmail, privateKey }), projectId },
      'doctor-dz-facility-staff-invitations',
    );
  return getAuth(app);
}

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

async function handler(request: Request) {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return jsonResponse({ error: 'استخدم POST لقبول دعوة موظف الأشعة.' }, 405);

  let body: Record<string, unknown>;
  try {
    body = await request.json() as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'بيانات دعوة الأشعة غير صالحة.' }, 400);
  }
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1] ?? '';
  if (!token) return jsonResponse({ error: 'يلزم تسجيل الدخول إلى حساب Firebase.' }, 401);

  if (typeof body.invitation_token !== 'string' || !/^[a-f0-9]{64}$/i.test(body.invitation_token) ||
      typeof body.full_name !== 'string' || body.full_name.trim().length < 1 ||
      body.full_name.trim().length > 160 || body.consent !== true) {
    return jsonResponse({ error: 'أدخل رمز الدعوة والاسم ووافق على سياسة الخصوصية.' }, 400);
  }

  try {
    const auth = getFirebaseAuth();
    const decoded = await auth.verifyIdToken(token, true);
    const firebaseUser = await auth.getUser(decoded.uid);
    if (firebaseUser.disabled || !firebaseUser.email || !firebaseUser.emailVerified) {
      return jsonResponse({ error: 'تحقق من بريد Firebase المدعو قبل قبول الدعوة.' }, 403);
    }
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isInteger(decoded.auth_time) || decoded.auth_time > now + 30 || now - decoded.auth_time > 300) {
      return jsonResponse({ error: 'سجّل الدخول مجدداً قبل قبول الدعوة.' }, 401);
    }
    const assignedRole = firebaseUser.customClaims?.app_role ?? decoded.app_role;
    if (assignedRole && assignedRole !== 'facility_staff' && assignedRole !== 'doctor') {
      return jsonResponse({ error: 'هذا الحساب مرتبط مسبقاً بفئة Doctor DZ أخرى.' }, 409);
    }

    const supabase = createClient(requiredEnv('SUPABASE_URL'), requiredEnv('SUPABASE_SERVICE_ROLE_KEY'), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await supabase.rpc('accept_facility_staff_invitation', {
      p_user_id: decoded.uid,
      p_email: firebaseUser.email,
      p_full_name: body.full_name.trim(),
      p_invitation_token: body.invitation_token.toLowerCase(),
      p_consent: true,
      p_consent_version: 'facility-staff-invitation-2026-12',
    });
    if (error) {
      if (error.code === '42501') return jsonResponse({ error: 'الدعوة غير صالحة أو منتهية أو لا تطابق بريد الحساب.' }, 403);
      if (error.code === '23505') return jsonResponse({ error: 'هذا الحساب مرتبط مسبقاً بملف Doctor DZ.' }, 409);
      console.error('accept-facility-staff-invitation database error', error);
      return jsonResponse({ error: 'تعذر تسجيل عضوية موظف الأشعة.' }, 500);
    }
    await auth.setCustomUserClaims(decoded.uid, {
      ...(firebaseUser.customClaims ?? {}),
      role: 'authenticated',
      app_role: (data as { keeps_category?: string })?.keeps_category === 'doctor' ? 'doctor' : 'facility_staff',
    });
    return jsonResponse({ ok: true, membership: data });
  } catch (error) {
    console.error('accept-facility-staff-invitation failed', error);
    return jsonResponse({ error: 'تعذر التحقق من الحساب أو قبول الدعوة.' }, 500);
  }
}

Deno.serve(handler);
