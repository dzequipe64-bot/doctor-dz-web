import { cert, getApps, initializeApp } from 'npm:firebase-admin@14.5.0/app';
import { getAuth } from 'npm:firebase-admin@14.5.0/auth';
import { createClient } from 'npm:@supabase/supabase-js@2.58.0';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const allowedRoles = new Set(['patient', 'doctor', 'lab', 'pharmacy', 'doctor_staff', 'radiology', 'radiology_staff', 'clinic', 'hospital', 'facility_staff']);
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-firebase-token',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function requiredEnv(name: string) {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing ${name}. Configure it in the Supabase Edge Function secrets.`);
  return value;
}

function getFirebaseAuth() {
  const projectId = requiredEnv('FIREBASE_PROJECT_ID');
  const clientEmail = requiredEnv('FIREBASE_CLIENT_EMAIL');
  const privateKey = requiredEnv('FIREBASE_PRIVATE_KEY').replace(/\\n/g, '\n');
  const app = getApps().find((candidate) => candidate.name === 'doctor-dz-claim-sync') ??
    initializeApp(
      { credential: cert({ projectId, clientEmail, privateKey }), projectId },
      'doctor-dz-claim-sync',
    );
  return getAuth(app);
}

async function handler(request: Request) {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'استخدم طريقة POST لتحديث صلاحيات الحساب.' }, 405);
  }

  const token = request.headers.get('x-firebase-token') ??
    request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return jsonResponse({ error: 'يلزم تسجيل الدخول إلى حساب Firebase.' }, 401);

  try {
    const auth = getFirebaseAuth();
    const decoded = await auth.verifyIdToken(token, true);
    const firebaseUser = await auth.getUser(decoded.uid);
    if (firebaseUser.disabled) {
      return jsonResponse({ error: 'هذا الحساب معطّل. تواصل مع الدعم.' }, 403);
    }

    const supabase = createClient(requiredEnv('SUPABASE_URL'), requiredEnv('SUPABASE_SERVICE_ROLE_KEY'), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: profile, error } = await supabase
      .from('profiles')
      .select('category, app_role')
      .eq('user_id', decoded.uid)
      .maybeSingle();

    if (error) {
      return jsonResponse({ error: 'تعذر التحقق من ملف الحساب في قاعدة البيانات.' }, 500);
    }
    if (!profile) {
      return jsonResponse({ error: 'لم يُعثر على ملف Doctor DZ لهذا الحساب. تواصل مع الدعم.' }, 404);
    }
    if (!allowedRoles.has(profile.category) || profile.app_role !== profile.category) {
      return jsonResponse({ error: 'بيانات فئة الحساب غير متطابقة. تواصل مع الدعم.' }, 403);
    }

    await auth.setCustomUserClaims(decoded.uid, {
      ...(firebaseUser.customClaims ?? {}),
      role: 'authenticated',
      app_role: profile.category,
    });

    return jsonResponse({ ok: true, uid: decoded.uid, app_role: profile.category });
  } catch (error) {
    console.error('sync-profile-claims failed', error);
    return jsonResponse({ error: 'تعذر تحديث صلاحيات الجلسة. سجّل الدخول مجدداً أو تواصل مع الدعم.' }, 500);
  }
}

Deno.serve(handler);
