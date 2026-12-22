import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const MAX_BODY_BYTES = 16 * 1024;
const NONCE_TTL_MS = 2 * 60 * 1000;
const MONNIFY_TIMEOUT_MS = 15 * 1000;
const PAYOUT_REFERENCE = /^GB(?:RIDER|SELLER)-[0-9a-f]{32}$/;

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify(body));
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;

    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      if (!tooLarge) chunks.push(chunk);
    });
    request.on('end', () => resolve(tooLarge ? null : Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

function verifySignature(request, rawBody, secret, nonceCache, now) {
  const timestamp = request.headers['x-getbuy-timestamp'];
  const nonce = request.headers['x-getbuy-nonce'];
  const signature = request.headers['x-getbuy-signature'];
  if (typeof timestamp !== 'string' || !/^\d{13}$/.test(timestamp)
    || typeof nonce !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(nonce)
    || typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature)) {
    return false;
  }

  const currentTime = now();
  if (Math.abs(currentTime - Number(timestamp)) > 60_000) return false;

  for (const [cachedNonce, expiresAt] of nonceCache) {
    if (expiresAt <= currentTime) nonceCache.delete(cachedNonce);
  }
  if (nonceCache.has(nonce) || nonceCache.size >= 10_000) return false;

  const expected = createHmac('sha256', secret)
    .update(`${timestamp}.${nonce}.${rawBody}`)
    .digest();
  const provided = Buffer.from(signature, 'hex');
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return false;

  nonceCache.set(nonce, currentTime + NONCE_TTL_MS);
  return true;
}

function validateCredentials(credentials) {
  return isRecord(credentials)
    && (credentials.environment === 'sandbox' || credentials.environment === 'production')
    && typeof credentials.apiKey === 'string'
    && credentials.apiKey.length > 0
    && credentials.apiKey.length <= 512
    && typeof credentials.secretKey === 'string'
    && credentials.secretKey.length > 0
    && credentials.secretKey.length <= 512;
}

function validatePayload(action, payload) {
  if (!isRecord(payload)) return false;

  if (action === 'banks') return true;
  if (action === 'validate_account') {
    return typeof payload.accountNumber === 'string'
      && /^\d{10}$/.test(payload.accountNumber)
      && typeof payload.bankCode === 'string'
      && /^[A-Za-z0-9]{2,20}$/.test(payload.bankCode);
  }
  if (action === 'transfer_summary') {
    return typeof payload.reference === 'string' && PAYOUT_REFERENCE.test(payload.reference);
  }
  if (action === 'initiate_transfer') {
    return typeof payload.amount === 'number'
      && Number.isFinite(payload.amount)
      && payload.amount > 0
      && typeof payload.reference === 'string'
      && PAYOUT_REFERENCE.test(payload.reference)
      && typeof payload.narration === 'string'
      && payload.narration.length > 0
      && payload.narration.length <= 100
      && typeof payload.destinationBankCode === 'string'
      && /^[A-Za-z0-9]{2,20}$/.test(payload.destinationBankCode)
      && typeof payload.destinationAccountNumber === 'string'
      && /^\d{10}$/.test(payload.destinationAccountNumber)
      && typeof payload.destinationAccountName === 'string'
      && payload.destinationAccountName.trim().length > 0
      && payload.destinationAccountName.length <= 120
      && payload.currency === 'NGN'
      && typeof payload.sourceAccountNumber === 'string'
      && /^\d{10}$/.test(payload.sourceAccountNumber);
  }
  return false;
}

async function parseResponse(response) {
  try {
    const payload = await response.json();
    return isRecord(payload) ? payload : null;
  } catch {
    return null;
  }
}

function monnifyBaseUrl(environment) {
  return environment === 'production'
    ? 'https://api.monnify.com'
    : 'https://sandbox.monnify.com';
}

async function callMonnify(credentials, action, payload, fetchImpl) {
  const baseUrl = monnifyBaseUrl(credentials.environment);
  const authorization = `Basic ${Buffer.from(`${credentials.apiKey}:${credentials.secretKey}`).toString('base64')}`;
  const authResponse = await fetchImpl(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { Authorization: authorization },
    signal: AbortSignal.timeout(MONNIFY_TIMEOUT_MS),
  });
  const authPayload = await parseResponse(authResponse);
  const accessToken = authPayload?.responseBody?.accessToken;
  if (!authResponse.ok || authPayload?.requestSuccessful !== true || typeof accessToken !== 'string') {
    return {
      status: 502,
      body: { requestSuccessful: false, responseMessage: 'Monnify authentication failed.' },
    };
  }

  let url;
  let init = { headers: { Authorization: `Bearer ${accessToken}` } };
  if (action === 'banks') {
    url = `${baseUrl}/api/v1/banks`;
  } else if (action === 'validate_account') {
    const query = new URLSearchParams({
      accountNumber: payload.accountNumber,
      bankCode: payload.bankCode,
    });
    url = `${baseUrl}/api/v1/disbursements/account/validate?${query}`;
  } else if (action === 'transfer_summary') {
    const query = new URLSearchParams({ reference: payload.reference });
    url = `${baseUrl}/api/v2/disbursements/single/summary?${query}`;
  } else {
    url = `${baseUrl}/api/v2/disbursements/single`;
    init = {
      ...init,
      method: 'POST',
      headers: { ...init.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: payload.amount,
        reference: payload.reference,
        narration: payload.narration,
        destinationBankCode: payload.destinationBankCode,
        destinationAccountNumber: payload.destinationAccountNumber,
        destinationAccountName: payload.destinationAccountName,
        currency: payload.currency,
        sourceAccountNumber: payload.sourceAccountNumber,
      }),
    };
  }

  const response = await fetchImpl(url, {
    ...init,
    signal: AbortSignal.timeout(MONNIFY_TIMEOUT_MS),
  });
  const responsePayload = await parseResponse(response);
  if (!responsePayload) {
    return {
      status: 502,
      body: { requestSuccessful: false, responseMessage: 'Monnify returned an invalid response.' },
    };
  }
  return { status: response.status, body: responsePayload };
}

export function createPayoutGatewayServer({
  env = process.env,
  fetchImpl = globalThis.fetch,
  now = Date.now,
} = {}) {
  const nonceCache = new Map();
  const secret = env.PAYOUT_GATEWAY_SHARED_SECRET;
  if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32) {
    throw new Error('PAYOUT_GATEWAY_SHARED_SECRET must contain at least 32 bytes.');
  }

  const server = createServer(async (request, response) => {
    if (request.method === 'GET' && request.url === '/healthz') {
      return sendJson(response, 200, { status: 'ok' });
    }
    if (request.method !== 'POST' || request.url !== '/v1/monnify') {
      return sendJson(response, 404, { error: 'Not found.' });
    }

    try {
      const rawBody = await readBody(request);
      if (rawBody === null) return sendJson(response, 413, { error: 'Request body is too large.' });
      if (!verifySignature(request, rawBody, secret, nonceCache, now)) {
        return sendJson(response, 401, { error: 'Invalid gateway authentication.' });
      }

      let body;
      try {
        body = JSON.parse(rawBody);
      } catch {
        return sendJson(response, 400, { error: 'Invalid JSON request.' });
      }
      if (!isRecord(body) || !['banks', 'validate_account', 'transfer_summary', 'initiate_transfer'].includes(body.action)
        || !validateCredentials(body.credentials) || !validatePayload(body.action, body.payload)) {
        return sendJson(response, 400, { error: 'Invalid Monnify gateway request.' });
      }

      const result = await callMonnify(body.credentials, body.action, body.payload, fetchImpl);
      return sendJson(response, result.status, result.body);
    } catch {
      return sendJson(response, 502, {
        requestSuccessful: false,
        responseMessage: 'The payout gateway could not reach Monnify.',
      });
    }
  });
  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
  server.keepAliveTimeout = 5_000;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createPayoutGatewayServer();
  const port = Number(process.env.PORT || 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('PORT must be a valid TCP port.');
  }
  server.listen(port, '127.0.0.1');
}
