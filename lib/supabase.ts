import { createClient } from '@supabase/supabase-js';
import { getAuth } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { getFirebaseApp } from '@/lib/firebase';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL ?? '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.SUPABASE_ANON_KEY ?? '';

function createSupabaseClient() {
  return createClient(supabaseUrl, supabaseAnonKey, {
    accessToken: async () => {
      const app = getFirebaseApp();
      const user = app ? getAuth(app).currentUser : null;
      if (!user) {
        throw new Error('سجّل الدخول إلى حساب Firebase قبل استخدام خدمات Doctor DZ.');
      }
      return user.getIdToken();
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

type SupabaseClient = ReturnType<typeof createSupabaseClient>;
let supabaseClient: SupabaseClient | null = null;
let publicSupabaseClient: ReturnType<typeof createClient> | null = null;

export function requireSupabaseClient() {
  if (typeof window === 'undefined') {
    throw new Error('يجب استخدام خدمات Supabase من المتصفح بعد تسجيل الدخول.');
  }
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error('إعداد Supabase غير مكتمل. أضف NEXT_PUBLIC_SUPABASE_URL وNEXT_PUBLIC_SUPABASE_ANON_KEY إلى .env.local.');
  }

  if (!supabaseClient) {
    supabaseClient = createSupabaseClient();
  }

  return supabaseClient;
}

export function requirePublicSupabaseClient() {
  if (typeof window === 'undefined') {
    throw new Error('يجب استخدام الخدمات العامة من المتصفح.');
  }
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error('إعداد Supabase العام غير مكتمل.');
  }
  if (!publicSupabaseClient) {
    publicSupabaseClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
  }
  return publicSupabaseClient;
}
type FunctionInvokeOptions = NonNullable<
  Parameters<ReturnType<typeof requireSupabaseClient>['functions']['invoke']>[1]
>;

export async function invokeFirebaseFunction(
  user: User | null,
  functionName: string,
  options: FunctionInvokeOptions = {},
) {
  if (!user) throw new Error('يلزم تسجيل الدخول إلى حساب Firebase.');

  const token = await user.getIdToken();
  return requireSupabaseClient().functions.invoke(functionName, {
    ...options,
    headers: {
      ...options.headers,
      Authorization: `Bearer ${token}`,
      'x-firebase-token': token,
    },
  });
}
