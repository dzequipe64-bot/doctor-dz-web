import { cert, getApps, initializeApp } from 'npm:firebase-admin@14.5.0/app';
import { getAuth, type DecodedIdToken } from 'npm:firebase-admin@14.5.0/auth';
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.58.0';

declare const Deno: {
  env: { get(name: string): string | undefined };
};

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-firebase-token',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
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
  const app = getApps().find((candidate) => candidate.name === 'doctor-dz-edge-functions') ??
    initializeApp(
      { credential: cert({ projectId, clientEmail, privateKey }), projectId },
      'doctor-dz-edge-functions',
    );
  return getAuth(app);
}

export function createServiceRoleClient() {
  return createClient(requiredEnv('SUPABASE_URL'), requiredEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function getBearerToken(request: Request) {
  return request.headers.get('x-firebase-token')?.trim() ??
    request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1] ?? '';
}

export async function authorizeRequest(request: Request): Promise<{
  decoded: DecodedIdToken;
  supabase: SupabaseClient;
  userSupabase: SupabaseClient;
}> {
  const token = getBearerToken(request);
  if (!token) throw new Response('يلزم تسجيل الدخول إلى حساب Firebase.', { status: 401 });

  const auth = getFirebaseAuth();
  let decoded: DecodedIdToken;
  try {
    decoded = await auth.verifyIdToken(token, true);
  } catch {
    throw new Response('تعذر التحقق من جلسة Firebase. سجّل الدخول مجدداً.', { status: 401 });
  }
  if (decoded.role !== 'authenticated' || typeof decoded.app_role !== 'string') {
    throw new Response('بيانات صلاحية حساب Doctor DZ غير موجودة.', { status: 403 });
  }

  const supabase = createServiceRoleClient();
  const userSupabase = createClient(requiredEnv('SUPABASE_URL'), requiredEnv('SUPABASE_ANON_KEY'), {
    accessToken: async () => token,
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return { decoded, supabase, userSupabase };
}

export async function handleOptions(request: Request) {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'استخدم طريقة POST لهذه العملية.' }, 405);
  }
  return null;
}
