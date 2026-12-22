import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { createPayoutGatewayServer } from './server.mjs';

const secret = 'test-secret-'.repeat(4);
const servers = [];

async function startServer(fetchImpl) {
  const server = createPayoutGatewayServer({
    env: { PAYOUT_GATEWAY_SHARED_SECRET: secret },
    fetchImpl,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}

async function signedRequest(url, body, nonce = randomUUID()) {
  const rawBody = JSON.stringify(body);
  const timestamp = String(Date.now());
  const signature = createHmac('sha256', secret)
    .update(`${timestamp}.${nonce}.${rawBody}`)
    .digest('hex');
  return fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-getbuy-timestamp': timestamp,
      'x-getbuy-nonce': nonce,
      'x-getbuy-signature': signature,
    },
    body: rawBody,
  });
}

after(async () => {
  await Promise.all(servers.map((server) => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  })));
});

test('rejects unsigned requests before making Monnify calls', async () => {
  let upstreamCalls = 0;
  const url = await startServer(async () => {
    upstreamCalls += 1;
    throw new Error('Unexpected upstream request');
  });

  const response = await fetch(`${url}/v1/monnify`, { method: 'POST', body: '{}' });
  assert.equal(response.status, 401);
  assert.equal(upstreamCalls, 0);
});

test('forwards a signed bank-list request and rejects a replay', async () => {
  const upstreamCalls = [];
  const url = await startServer(async (input, init) => {
    const requestUrl = String(input);
    upstreamCalls.push({ url: requestUrl, init });
    if (requestUrl.endsWith('/api/v1/auth/login')) {
      return Response.json({ requestSuccessful: true, responseBody: { accessToken: 'monnify-token' } });
    }
    return Response.json({
      requestSuccessful: true,
      responseBody: [{ code: '058', name: 'Bank' }],
    });
  });
  const body = {
    action: 'banks',
    credentials: { environment: 'sandbox', apiKey: 'key', secretKey: 'secret' },
    payload: {},
  };
  const nonce = randomUUID();

  const response = await signedRequest(`${url}/v1/monnify`, body, nonce);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    requestSuccessful: true,
    responseBody: [{ code: '058', name: 'Bank' }],
  });
  assert.equal(upstreamCalls.length, 2);
  assert.equal(upstreamCalls[0].init.headers.Authorization, `Basic ${Buffer.from('key:secret').toString('base64')}`);
  assert.equal(upstreamCalls[1].init.headers.Authorization, 'Bearer monnify-token');

  const replay = await signedRequest(`${url}/v1/monnify`, body, nonce);
  assert.equal(replay.status, 401);
  assert.equal(upstreamCalls.length, 2);
});

test('rejects invalid rider transfer references before calling Monnify', async () => {
  let upstreamCalls = 0;
  const url = await startServer(async () => {
    upstreamCalls += 1;
    throw new Error('Unexpected upstream request');
  });
  const response = await signedRequest(`${url}/v1/monnify`, {
    action: 'initiate_transfer',
    credentials: { environment: 'production', apiKey: 'key', secretKey: 'secret' },
    payload: {
      amount: 100,
      reference: 'untrusted-reference',
      narration: 'GetBuy rider payout',
      destinationBankCode: '058',
      destinationAccountNumber: '0123456789',
      destinationAccountName: 'Rider',
      currency: 'NGN',
      sourceAccountNumber: '0123456789',
    },
  });
  assert.equal(response.status, 400);
  assert.equal(upstreamCalls, 0);
});

test('forwards a valid rider transfer through the production Monnify endpoint', async () => {
  const upstreamCalls = [];
  const url = await startServer(async (input, init) => {
    upstreamCalls.push({ url: String(input), init });
    if (String(input).endsWith('/api/v1/auth/login')) {
      return Response.json({ requestSuccessful: true, responseBody: { accessToken: 'live-token' } });
    }
    return Response.json({
      requestSuccessful: true,
      responseBody: { reference: 'GBRIDER-0123456789abcdef0123456789abcdef', amount: 250, status: 'PENDING' },
    });
  });
  const transfer = {
    amount: 250,
    reference: 'GBRIDER-0123456789abcdef0123456789abcdef',
    narration: 'GetBuy rider payout 12345678',
    destinationBankCode: '058',
    destinationAccountNumber: '0123456789',
    destinationAccountName: 'Rider Name',
    currency: 'NGN',
    sourceAccountNumber: '9876543210',
  };
  const response = await signedRequest(`${url}/v1/monnify`, {
    action: 'initiate_transfer',
    credentials: { environment: 'production', apiKey: 'key', secretKey: 'secret' },
    payload: transfer,
  });

  assert.equal(response.status, 200);
  assert.equal(upstreamCalls.length, 2);
  assert.equal(upstreamCalls[1].url, 'https://api.monnify.com/api/v2/disbursements/single');
  assert.equal(upstreamCalls[1].init.method, 'POST');
  assert.equal(upstreamCalls[1].init.headers.Authorization, 'Bearer live-token');
  assert.deepEqual(JSON.parse(upstreamCalls[1].init.body), transfer);
});
