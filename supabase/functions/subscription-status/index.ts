import { authorizeRequest, handleOptions, jsonResponse } from '../_shared/platform.ts';

declare const Deno: { serve(handler: (request: Request) => Response | Promise<Response>): void };

async function handler(request: Request) {
  const methodResponse = await handleOptions(request);
  if (methodResponse) return methodResponse;
  try {
    const { decoded, supabase } = await authorizeRequest(request);
    const { data, error } = await supabase
      .from('subscriptions')
      .select('status, source, ends_at, plan:subscription_plans(name, audience)')
      .eq('user_id', decoded.uid)
      .eq('status', 'active')
      .lte('starts_at', new Date().toISOString())
      .gt('ends_at', new Date().toISOString())
      .order('ends_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) return jsonResponse({ error: 'تعذر تحميل حالة الاشتراك.' }, 500);
    return jsonResponse({
      active: Boolean(data),
      subscription: data ? { status: data.status, source: data.source, ends_at: data.ends_at, plan: data.plan } : null,
    });
  } catch (error) {
    if (error instanceof Response) return jsonResponse({ error: await error.text() }, error.status);
    return jsonResponse({ error: 'تعذر التحقق من الاشتراك.' }, 500);
  }
}

Deno.serve(handler);
