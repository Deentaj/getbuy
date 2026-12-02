import {
  createAdminClient,
  getEnvironment,
  getMonnifyOrder,
  verifyMonnifyPayment,
} from '../_shared/monnify.ts';
import { parseMonnifyReturnTarget } from '../_shared/monnify-return.ts';
import { createServerErrorId, logServerError } from '../_shared/server-errors.ts';

function respond(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (request) => {
  try {
    const env = getEnvironment();
    const admin = createAdminClient(env);

    if (request.method === 'GET') {
      const requestUrl = new URL(request.url);
      const orderId = requestUrl.searchParams.get('order_id');
      if (!orderId) return new Response('Missing order reference.', { status: 400 });
      const order = await getMonnifyOrder(admin, orderId);
      if (!order) return new Response('Order not found.', { status: 404 });
      await verifyMonnifyPayment(env, admin, order);
      const returnTarget = parseMonnifyReturnTarget(
        requestUrl.searchParams.get('return_url') || 'getbuy://monnify-return',
      );
      if (!returnTarget) return new Response('Unsupported app return URL.', { status: 400 });
      if (returnTarget.kind === 'browser') {
        const orderIdJson = JSON.stringify(order.id).replace(/</g, '\\u003c');
        return new Response(
          `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Payment update</title><body style="font-family:system-ui,sans-serif;padding:2rem;color:#143A73"><h1>Payment update received</h1><p>Returning to GetBuy…</p><button onclick="window.close()">Return to GetBuy</button><script>try{window.opener?.postMessage({type:'monnify-payment-return',orderId:${orderIdJson}},'*');setTimeout(()=>window.close(),300)}catch{}</script></body></html>`,
          { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
        );
      }
      const returnUrl = returnTarget.url;
      returnUrl.searchParams.set('order_id', order.id);
      const appReturnUrl = returnUrl.toString();
      const appReturnUrlJson = JSON.stringify(appReturnUrl).replace(/</g, '\\u003c');
      const appReturnUrlHtml = appReturnUrl
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
      return new Response(
        `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Returning to GetBuy</title><body style="font-family:system-ui,sans-serif;padding:2rem;color:#143A73"><h1>Payment update received</h1><p>Returning to GetBuy…</p><a href="${appReturnUrlHtml}">Open GetBuy</a><script>window.location.replace(${appReturnUrlJson})</script></body></html>`,
        { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
      );
    }

    if (request.method !== 'POST') return respond({ error: 'Method not allowed.' }, 405);
    const body = await request.json() as {
      paymentReference?: string;
      eventData?: { paymentReference?: string };
    };
    const paymentReference = body.eventData?.paymentReference || body.paymentReference;
    if (!paymentReference || typeof paymentReference !== 'string') {
      return respond({ error: 'Monnify payment reference is missing.' }, 400);
    }

    const { data: order, error } = await admin.from('orders')
      .select('id, buyer_id, total, payment_method, payment_status, payment_reference, status')
      .eq('payment_reference', paymentReference)
      .maybeSingle();
    if (error) throw error;
    if (!order) return respond({ error: 'GetBuy order not found.' }, 404);

    // The provider event only prompts a server-side status query; its payload is never trusted as proof of payment.
    const paid = await verifyMonnifyPayment(env, admin, order);
    return respond({ received: true, paid });
  } catch (error) {
    const errorId = createServerErrorId();
    logServerError(errorId, 'monnify-webhook', error);
    return respond({ error: 'Webhook processing failed.', error_id: errorId }, 500);
  }
});
