declare const Deno: { env: { get(name: string): string | undefined } };

// Sends a plain-text email through Resend. It is strictly best effort: when the sender is not
// configured (RESEND_API_KEY / EMAIL_FROM secrets) or the provider fails, it returns false and
// never throws, so a platform action is never blocked or rolled back because of a notification.
export async function sendEmail(to: string | null | undefined, subject: string, text: string): Promise<boolean> {
  const apiKey = Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('EMAIL_FROM');
  if (!apiKey || !from || !to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return false;
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, text }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) console.error('Email provider refused the message', { status: response.status });
    return response.ok;
  } catch {
    console.error('Email delivery failed');
    return false;
  }
}

export function emailConfigured() {
  return Boolean(Deno.env.get('RESEND_API_KEY') && Deno.env.get('EMAIL_FROM'));
}

export const siteUrl = 'https://doctordz-2d35f.web.app';
