import { authorizeRequest, handleOptions, jsonResponse } from '../_shared/platform.ts';

declare const Deno: {
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const rpcByAction: Record<string, string> = {
  save_profile: 'save_patient_health_profile',
  add_measurement: 'add_patient_measurement',
  add_medication: 'add_patient_medication',
  record_taken: 'record_medication_taken',
  set_active: 'set_patient_medication_active',
  configure_reminder: 'configure_patient_medication_reminder',
  issue_authorization: 'create_patient_medication_authorization',
  revoke_authorization: 'revoke_patient_prescription_authorization',
  issue_workspace_consent: 'create_doctor_patient_consent',
  revoke_workspace_consent: 'revoke_doctor_patient_consent',
  issue_referral_consent: 'create_doctor_referral_consent',
  list_referral_consents: 'get_patient_doctor_referral_consents',
  revoke_referral_consent: 'revoke_patient_doctor_referral_consent',
  start_conversation: 'start_doctor_conversation',
  list_conversations: 'get_patient_doctor_conversations',
  get_messages: 'get_doctor_patient_messages',
  send_message: 'send_doctor_patient_message',
  close_conversation: 'close_doctor_patient_conversation',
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
    return jsonResponse({ error: 'تعذر التحقق من الحساب.' }, 500);
  }
  if (decoded.app_role !== 'patient') return jsonResponse({ error: 'العملية متاحة للمريض فقط.' }, 403);

  const { data: patient, error: profileError } = await userSupabase.from('profiles')
    .select('user_id').eq('user_id', decoded.uid).eq('category', 'patient').eq('status', 'ready').maybeSingle();
  if (profileError || !patient) return jsonResponse({ error: 'حساب المريض غير نشط.' }, 403);

  let body: Record<string, unknown>;
  try {
    const text = await request.text();
    if (text.length > 32_768) return jsonResponse({ error: 'حجم الطلب أكبر من المسموح.' }, 413);
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'بيانات الطلب غير صالحة.' }, 400);
  }

  const rpcName = typeof body.action === 'string' ? rpcByAction[body.action] : undefined;
  if (!rpcName) return jsonResponse({ error: 'العملية المطلوبة غير معروفة.' }, 400);
  const args = body.args;
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return jsonResponse({ error: 'حقول العملية غير صالحة.' }, 400);
  }
  const { data, error } = await userSupabase.rpc(rpcName, args as Record<string, unknown>);
  if (error) return jsonResponse({ error: error.message }, error.code === '42501' ? 403 : 400);
  return jsonResponse({ ok: true, data });
}

Deno.serve(handler);
