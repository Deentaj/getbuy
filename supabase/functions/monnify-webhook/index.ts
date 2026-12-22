import {
  createAdminClient,
  getAccessToken,
  getEnvironment,
  getMonnifyBaseUrl,
  getMonnifyOrder,
  verifyMonnifyAdjustmentPayment,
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

async function dispatchSellerOrderPush(env: ReturnType<typeof getEnvironment>, orderId: string) {
  const response = await fetch(`${env.supabaseUrl}/functions/v1/notify-order-event`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.serviceRoleKey}`,
      apikey: env.anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ event_type: 'new_order', order_id: orderId }),
  });
  if (!response.ok) throw new Error('The seller notification function rejected the verified order event.');
  const result = await response.json() as { sent?: unknown };
  if (typeof result.sent !== 'number') throw new Error('The seller notification function returned an invalid result.');
  return result.sent;
}

Deno.serve(async (request) => {
  try {
    const env = getEnvironment();
    const admin = createAdminClient(env);

    if (request.method === 'GET') {
      const requestUrl = new URL(request.url);
      const orderId = requestUrl.searchParams.get('order_id');
      if (!orderId) return new Response('Missing order reference.', { status: 400 });
      const adjustmentId = requestUrl.searchParams.get('adjustment_id');
      if (adjustmentId) {
        const { data: payment, error: paymentError } = await admin.from('order_adjustment_payments')
          .select('id, order_id, buyer_id, amount, payment_reference, status')
          .eq('id', adjustmentId)
          .eq('order_id', orderId)
          .maybeSingle();
        if (paymentError) throw paymentError;
        if (!payment) return new Response('Order adjustment not found.', { status: 404 });
        await verifyMonnifyAdjustmentPayment(env, admin, payment);
        const returnTarget = parseMonnifyReturnTarget(
          requestUrl.searchParams.get('return_url') || 'getbuy://monnify-return',
        );
        if (!returnTarget) return new Response('Unsupported app return URL.', { status: 400 });
        if (returnTarget.kind === 'browser') {
          const orderIdJson = JSON.stringify(orderId).replace(/</g, '\\u003c');
          const adjustmentIdJson = JSON.stringify(adjustmentId).replace(/</g, '\\u003c');
          return new Response(
            `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Payment update</title><body style="font-family:system-ui,sans-serif;padding:2rem;color:#143A73"><h1>Payment update received</h1><p>Returning to GetBuy…</p><button onclick="window.close()">Return to GetBuy</button><script>try{window.opener?.postMessage({type:'monnify-payment-return',orderId:${orderIdJson},adjustmentId:${adjustmentIdJson}},'*');setTimeout(()=>window.close(),300)}catch{}</script></body></html>`,
            { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
          );
        }
        const returnUrl = returnTarget.url;
        returnUrl.searchParams.set('order_id', orderId);
        returnUrl.searchParams.set('adjustment_id', adjustmentId);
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
      const order = await getMonnifyOrder(admin, orderId);
      if (!order) return new Response('Order not found.', { status: 404 });
      const paid = await verifyMonnifyPayment(env, admin, order);
      const returnTarget = parseMonnifyReturnTarget(
        requestUrl.searchParams.get('return_url') || 'getbuy://monnify-return',
      );
      if (!returnTarget) return new Response('Unsupported app return URL.', { status: 400 });
      if (returnTarget.kind === 'browser') {
        const orderIdJson = JSON.stringify(order.id).replace(/</g, '\\u003c');
        const title = paid ? 'Order placed successfully' : 'Payment update received';
        const message = paid
          ? 'Your payment is confirmed and your order has been placed.'
          : 'Your payment is still processing. GetBuy will confirm it shortly.';
        return new Response(
          `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><body style="font-family:system-ui,sans-serif;padding:2rem;color:#143A73;text-align:center"><div style="width:72px;height:72px;border-radius:50%;background:#27D6A4;color:white;font-size:44px;line-height:72px;margin:2rem auto">✓</div><h1>${title}</h1><p>${message}</p><p>Returning to GetBuy…</p><button onclick="window.close()">Return to GetBuy</button><script>try{window.opener?.postMessage({type:'monnify-payment-return',orderId:${orderIdJson},paid:${paid}},'*');setTimeout(()=>window.close(),300)}catch{}</script></body></html>`,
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
      reference?: string;
      transactionReference?: string;
      eventData?: {
        paymentReference?: string;
        reference?: string;
        transactionReference?: string;
      };
    };
    const transferReference = body.eventData?.reference
      || body.eventData?.transactionReference
      || body.reference
      || body.transactionReference;
    if (transferReference?.startsWith('GBRIDER-')) {
      const { data: payout, error: payoutError } = await admin.from('marketplace_payouts')
        .select('id, amount, order_id')
        .eq('monnify_transfer_reference', transferReference)
        .eq('payout_type', 'rider')
        .maybeSingle();
      if (payoutError) throw payoutError;
      if (!payout) return respond({ error: 'Rider payout not found.' }, 404);

      const accessToken = await getAccessToken(env);
      const statusUrl = new URL(`${getMonnifyBaseUrl()}/api/v2/disbursements/single/summary`);
      statusUrl.searchParams.set('reference', transferReference);
      const statusResponse = await fetch(statusUrl, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const statusPayload = await statusResponse.json();
      if (!statusResponse.ok || statusPayload?.requestSuccessful !== true || !statusPayload.responseBody) {
        return respond({ error: 'Monnify transfer status is not available yet.' }, 502);
      }

      const transfer = statusPayload.responseBody;
      if (transfer.reference !== transferReference || Number(transfer.amount) !== Number(payout.amount)) {
        throw new Error('Monnify rider transfer details did not match the saved payout.');
      }
      if (transfer.status === 'SUCCESS' || transfer.status === 'FAILED') {
        const { error: updateError } = await admin.rpc('admin_update_monnify_rider_payout', {
          p_payout_id: payout.id,
          p_transfer_reference: transferReference,
          p_transfer_status: transfer.status === 'SUCCESS' ? 'paid' : 'failed',
          p_error: transfer.status === 'FAILED' ? 'Monnify reported that this transfer failed.' : null,
        });
        if (updateError) throw updateError;
      }
      return respond({ received: true, transfer_status: transfer.status });
    }

    const paymentReference = body.eventData?.paymentReference || body.paymentReference;
    if (!paymentReference || typeof paymentReference !== 'string') {
      return respond({ error: 'Monnify payment reference is missing.' }, 400);
    }

    const { data: adjustmentPayment, error: adjustmentPaymentError } = await admin.from('order_adjustment_payments')
      .select('id, order_id, buyer_id, amount, payment_reference, status')
      .eq('payment_reference', paymentReference)
      .maybeSingle();
    if (adjustmentPaymentError) throw adjustmentPaymentError;
    if (adjustmentPayment) {
      const paid = await verifyMonnifyAdjustmentPayment(env, admin, adjustmentPayment);
      return respond({ received: true, paid, order_id: adjustmentPayment.order_id });
    }

    const { data: order, error } = await admin.from('orders')
      .select('id, buyer_id, total, payment_method, payment_status, payment_reference, status')
      .eq('payment_reference', paymentReference)
      .maybeSingle();
    if (error) throw error;
    if (!order) return respond({ error: 'GetBuy order not found.' }, 404);

    // The provider event only prompts a server-side status query; its payload is never trusted as proof of payment.
    const paid = await verifyMonnifyPayment(env, admin, order);
    if (paid && order.status === 'pending') {
      try {
        const sent = await dispatchSellerOrderPush(env, order.id);
        if (sent === 0) console.warn('Verified order has no active seller push endpoint yet.');
      } catch (notificationError) {
        console.error('Payment was verified, but seller push notification dispatch failed.', notificationError);
      }
    }
    return respond({ received: true, paid });
  } catch (error) {
    const errorId = createServerErrorId();
    logServerError(errorId, 'monnify-webhook', error);
    return respond({ error: 'Webhook processing failed.', error_id: errorId }, 500);
  }
});
