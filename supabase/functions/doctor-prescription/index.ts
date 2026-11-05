import { authorizeRequest, handleOptions, jsonResponse } from '../_shared/platform.ts';

declare const Deno: {
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

async function handler(request: Request) {
  const methodResponse = await handleOptions(request);
  if (methodResponse) return methodResponse;
  let decoded;
  let userSupabase;
  try {
    ({ decoded, userSupabase } = await authorizeRequest(request));
  } catch (error) {
    if (error instanceof Response) return jsonResponse({ error: await error.text() }, error.status);
    return jsonResponse({ error: 'تعذر التحقق من الحساب المهني.' }, 500);
  }
  if (decoded.app_role !== 'doctor') return jsonResponse({ error: 'إضافة الوصفة متاحة للطبيب فقط.' }, 403);

  const { data: doctor, error: profileError } = await userSupabase.from('profiles')
    .select('user_id').eq('user_id', decoded.uid).eq('category', 'doctor').eq('status', 'ready').maybeSingle();
  if (profileError || !doctor) return jsonResponse({ error: 'حساب الطبيب غير معتمد.' }, 403);

  let body: Record<string, unknown>;
  try {
    const text = await request.text();
    if (text.length > 16_384) return jsonResponse({ error: 'بيانات الوصفة أكبر من المسموح.' }, 413);
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'بيانات الوصفة غير صالحة.' }, 400);
  }
  if (!body.args || typeof body.args !== 'object' || Array.isArray(body.args)) {
    return jsonResponse({ error: 'حقول الوصفة غير صالحة.' }, 400);
  }
  const { data, error } = await userSupabase.rpc('create_doctor_prescription', body.args as Record<string, unknown>);
  if (error) return jsonResponse({ error: error.message }, error.code === '42501' ? 403 : 400);
  return jsonResponse({ ok: true, medication_id: data });
}

Deno.serve(handler);
