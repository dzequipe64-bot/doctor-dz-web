export async function verifyChargilySignature(payload, signature, secret) {
  if (!(payload instanceof Uint8Array) || !secret || !/^[a-f0-9]{64}$/i.test(signature ?? '')) {
    return false;
  }

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, payload));
  const normalized = signature.toLowerCase();
  let mismatch = 0;
  for (let index = 0; index < digest.length; index += 1) {
    mismatch |= digest[index] ^ Number.parseInt(normalized.slice(index * 2, index * 2 + 2), 16);
  }
  return mismatch === 0;
}
