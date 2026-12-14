import {
  authorizeRequest,
  handleOptions,
  jsonResponse,
} from '../_shared/platform.ts';

declare const Deno: {
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const HTTPS_URL = /^https:\/\/[^\s<>]+$/i;

type RpcClient = {
  rpc(name: string, args?: Record<string, unknown>): Promise<{ error: unknown }>;
};

async function markTest(
  userSupabase: RpcClient,
  status: 'connected' | 'test_failed',
  httpStatus: number | null,
  message: string,
) {
  const { error } = await userSupabase.rpc('mark_radiology_pacs_test', {
    p_status: status,
    p_http_status: httpStatus,
    p_message: message,
  });
  return !error;
}

async function handler(request: Request) {
  const methodResponse = await handleOptions(request);
  if (methodResponse) return methodResponse;

  let decoded;
  let userSupabase;
  try {
    ({ decoded, userSupabase } = await authorizeRequest(request));
  } catch (error) {
    if (error instanceof Response) return jsonResponse({ error: await error.text() }, error.status);
    return jsonResponse({ error: 'PACS authentication is unavailable.' }, 500);
  }

  if (decoded.app_role !== 'radiology') {
    return jsonResponse({ error: 'PACS testing is available to verified radiology centers only.' }, 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'A JSON request body is required.' }, 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse({ error: 'Invalid PACS request.' }, 400);
  }
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'p_dicomweb_base_url') {
    return jsonResponse({ error: 'Only p_dicomweb_base_url is accepted.' }, 400);
  }
  const urlValue = (body as Record<string, unknown>).p_dicomweb_base_url;
  if (typeof urlValue !== 'string') {
    return jsonResponse({ error: 'A valid DICOMweb HTTPS URL is required.' }, 400);
  }
  const configuredUrl = urlValue.trim();
  if (
    configuredUrl.length < 8 ||
    configuredUrl.length > 500 ||
    !HTTPS_URL.test(configuredUrl) ||
    configuredUrl.includes('@')
  ) {
    return jsonResponse({ error: 'A valid DICOMweb HTTPS URL is required.' }, 400);
  }

  const { data: config, error: configError } = await userSupabase.rpc(
    'get_radiology_pacs_configuration',
  );
  if (configError || !config || typeof config !== 'object') {
    return jsonResponse({ error: 'PACS configuration could not be verified.' }, 403);
  }
  const savedConfig = config as Record<string, unknown>;
  if (
    savedConfig.dicomweb_base_url !== configuredUrl ||
    savedConfig.status === 'not_configured'
  ) {
    return jsonResponse({ error: 'The requested URL does not match the saved PACS configuration.' }, 409);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  let response: Response;
  try {
    response = await fetch(configuredUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
  } catch (error) {
    clearTimeout(timeout);
    const timedOut = error instanceof DOMException && error.name === 'AbortError';
    const httpStatus = 0;
    const message = timedOut ? 'timeout' : 'network_error';
    await markTest(userSupabase, 'test_failed', httpStatus, message);
    return jsonResponse({ ok: false, http_status: httpStatus, reason: message }, 504);
  } finally {
    clearTimeout(timeout);
  }

  if (response.status >= 300 && response.status < 400) {
    const message = 'redirect_not_allowed';
    await markTest(userSupabase, 'test_failed', response.status, message);
    return jsonResponse({ ok: false, http_status: response.status, reason: message }, 200);
  }
  if (response.status >= 200 && response.status < 300) {
    await markTest(userSupabase, 'connected', response.status, 'endpoint_reachable');
    return jsonResponse({ ok: true, http_status: response.status, reason: 'endpoint_reachable', dicoM_status: 'not_confirmed' }, 200);
  }

  const message = 'http_error';
  await markTest(userSupabase, 'test_failed', response.status, message);
  return jsonResponse({ ok: false, http_status: response.status, reason: message }, 200);
}

Deno.serve(handler);
