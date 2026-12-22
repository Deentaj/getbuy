import type { MonnifyEnvironment } from './monnify.ts';

type GatewayAction = 'banks' | 'validate_account' | 'transfer_summary' | 'initiate_transfer';

export async function callMonnifyRiderGateway(
  env: MonnifyEnvironment,
  action: GatewayAction,
  payload: Record<string, unknown> = {},
) {
  const gatewayUrl = Deno.env.get('MONNIFY_PAYOUT_GATEWAY_URL');
  const sharedSecret = Deno.env.get('MONNIFY_PAYOUT_GATEWAY_SECRET');
  if (!gatewayUrl || !sharedSecret || new TextEncoder().encode(sharedSecret).length < 32) {
    throw new Error('The secure Monnify rider payout gateway is not configured.');
  }

  let url: URL;
  try {
    url = new URL(gatewayUrl);
  } catch {
    throw new Error('MONNIFY_PAYOUT_GATEWAY_URL must be a valid HTTPS URL.');
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('MONNIFY_PAYOUT_GATEWAY_URL must use HTTPS and cannot contain credentials.');
  }
  url.pathname = '/v1/monnify';
  url.search = '';
  url.hash = '';

  const environment = Deno.env.get('MONNIFY_ENVIRONMENT') || 'sandbox';
  if (environment !== 'sandbox' && environment !== 'production') {
    throw new Error('MONNIFY_ENVIRONMENT must be set to sandbox or production.');
  }

  const body = JSON.stringify({
    action,
    credentials: {
      environment,
      apiKey: env.apiKey,
      secretKey: env.secretKey,
    },
    payload,
  });
  const timestamp = String(Date.now());
  const nonce = crypto.randomUUID();
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(sharedSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const digest = new Uint8Array(await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${timestamp}.${nonce}.${body}`),
  ));
  const signature = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');

  return fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-GetBuy-Timestamp': timestamp,
      'X-GetBuy-Nonce': nonce,
      'X-GetBuy-Signature': signature,
    },
    body,
  });
}
