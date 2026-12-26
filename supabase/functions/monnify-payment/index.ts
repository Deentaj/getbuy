import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { createServerErrorId, logServerError } from '../_shared/server-errors.ts';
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

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function respond(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

type StoreSplit = {
  storeId: string;
  beneficiaryId: string;
  subAccountCode: string;
  amount: number;
};

async function prepareStoreSplits(
  admin: ReturnType<typeof createAdminClient>,
  orderId: string,
  orderTotal: number,
  promoStoreId: string | null,
  promoDiscount: number,
) {
  const { data: items, error: itemsError } = await admin.from('order_items')
    .select('product_id, quantity, unit_price')
    .eq('order_id', orderId);
  if (itemsError) throw itemsError;
  if (!items?.length) throw new Error('The order does not contain any seller items.');

  const productIds = [...new Set(items.map((item) => item.product_id as string))];
  const { data: products, error: productsError } = await admin.from('products')
    .select('id, store_id')
    .in('id', productIds);
  if (productsError) throw productsError;
  const productsById = new Map((products || []).map((product) => [product.id as string, product]));
  if (productsById.size !== productIds.length) {
    throw new Error('One or more order items are no longer linked to a store.');
  }

  const storeIds = [...new Set((products || []).map((product) => product.store_id as string))];
  if (!storeIds.length) throw new Error('The order does not contain any seller items.');
  const [
    { data: stores, error: storesError },
    { data: subaccounts, error: subaccountsError },
  ] = await Promise.all([
    admin.from('stores').select('id, name, owner_id').in('id', storeIds),
    admin.from('store_monnify_subaccounts').select('store_id, sub_account_code').in('store_id', storeIds),
  ]);
  if (storesError) throw storesError;
  if (subaccountsError) throw subaccountsError;
  const storesById = new Map((stores || []).map((store) => [store.id as string, store]));
  const subaccountsByStore = new Map((subaccounts || []).map((subaccount) => [
    subaccount.store_id as string,
    subaccount.sub_account_code as string,
  ]));
  const amountsByStore = new Map<string, number>();

  for (const item of items) {
    const product = productsById.get(item.product_id as string);
    if (!product) throw new Error('An order item is no longer linked to a product.');
    const storeId = product.store_id as string;
    const lineAmount = Number(item.quantity) * Number(item.unit_price);
    if (!Number.isFinite(lineAmount) || lineAmount < 0) {
      throw new Error('An order item has an invalid seller amount.');
    }
    amountsByStore.set(storeId, (amountsByStore.get(storeId) || 0) + lineAmount);
  }

  const missingStores: string[] = [];
  const splits: StoreSplit[] = [];
  for (const [storeId, subtotal] of amountsByStore.entries()) {
    const store = storesById.get(storeId);
    if (!store?.owner_id) throw new Error('A store is missing its seller account.');
    const amount = Math.round(Math.max(
      0,
      subtotal - (storeId === promoStoreId ? promoDiscount : 0),
    ) * 100) / 100;
    if (amount === 0) continue;

    const subAccountCode = subaccountsByStore.get(storeId);
    if (!subAccountCode) {
      missingStores.push(store.name as string || storeId);
      continue;
    }
    splits.push({
      storeId,
      beneficiaryId: store.owner_id as string,
      subAccountCode,
      amount,
    });
  }
  if (missingStores.length) {
    throw new Error(`Monnify seller subaccounts are not configured for: ${missingStores.join(', ')}.`);
  }

  const totalSplit = splits.reduce((sum, split) => sum + split.amount, 0);
  if (totalSplit <= 0 || totalSplit > orderTotal + 0.01) {
    throw new Error('Seller split amounts do not match the order total.');
  }

  const { error: saveError } = await admin.from('monnify_order_splits').upsert(
    splits.map((split) => ({
      order_id: orderId,
      store_id: split.storeId,
      beneficiary_id: split.beneficiaryId,
      sub_account_code: split.subAccountCode,
      amount: split.amount,
    })),
    { onConflict: 'order_id,store_id' },
  );
  if (saveError) throw saveError;

  return splits.map((split) => ({
    subAccountCode: split.subAccountCode,
    splitAmount: split.amount,
    feeBearer: false,
  }));
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return respond({ error: 'Method not allowed.' }, 405);

  const authorization = request.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return respond({ error: 'Sign in is required.' }, 401);

  try {
    const env = getEnvironment();
    const token = authorization.slice('Bearer '.length);
    const userClient = createClient(env.supabaseUrl, env.anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser(token);
    if (userError || !userData.user) return respond({ error: 'Your session is invalid. Sign in again.' }, 401);
    const admin = createAdminClient(env);
    const payload = await request.json() as {
      action?: string;
      order_id?: string;
      payment_id?: string;
      delivery_address?: string;
      product_ids?: string[];
      cart_items?: Array<{
        product_id: string;
        variant_id?: string | null;
        quantity: number;
        blending_requested?: boolean;
        blending_note?: string;
      }>;
      delivery_latitude?: number | null;
      delivery_longitude?: number | null;
      payment_method?: string;
      delivery_slot?: string;
      promo_code?: string | null;
      delivery_date?: string;
      loyalty_points?: number;
      return_url?: string;
    };

    if (payload.action === 'checkout') {
      const cartItems = Array.isArray(payload.cart_items)
        ? payload.cart_items
        : (Array.isArray(payload.product_ids) ? payload.product_ids : [])
          .map((product_id) => ({ product_id, variant_id: null, quantity: 1 }));
      if (!payload.delivery_address?.trim() || cartItems.length === 0) {
        return respond({ error: 'A delivery address and at least one product are required.' }, 400);
      }
      const hasDeliveryCoordinates = payload.delivery_latitude != null || payload.delivery_longitude != null;
      if (hasDeliveryCoordinates
        && (typeof payload.delivery_latitude !== 'number'
          || !Number.isFinite(payload.delivery_latitude)
          || payload.delivery_latitude < -90
          || payload.delivery_latitude > 90
          || typeof payload.delivery_longitude !== 'number'
          || !Number.isFinite(payload.delivery_longitude)
          || payload.delivery_longitude < -180
          || payload.delivery_longitude > 180)) {
        return respond({ error: 'Choose a valid address suggestion before placing your order.' }, 400);
      }
      if (cartItems.some((item) => !item || typeof item.product_id !== 'string'
        || (item.variant_id !== undefined && item.variant_id !== null && typeof item.variant_id !== 'string')
        || typeof item.quantity !== 'number' || !Number.isFinite(item.quantity) || item.quantity <= 0)) {
        return respond({ error: 'One or more cart quantities are invalid.' }, 400);
      }
      if (!userData.user.email) return respond({ error: 'Your account needs a confirmed email address for Monnify checkout.' }, 400);
      if (payload.payment_method !== 'bank_transfer' && payload.payment_method !== 'card') {
        return respond({ error: 'Choose a supported Monnify payment method.' }, 400);
      }
      const returnUrl = payload.return_url || 'getbuy://monnify-return';
      if (!parseMonnifyReturnTarget(returnUrl)) {
        return respond({ error: 'The payment return link is not supported. Update GetBuy and try again.' }, 400);
      }
      if (cartItems.length > 100) return respond({ error: 'This cart has too many items.' }, 400);
      if (!['morning', 'afternoon', 'evening'].includes(payload.delivery_slot || '')) {
        return respond({ error: 'Choose a valid delivery time window.' }, 400);
      }
      if (!payload.delivery_date || typeof payload.loyalty_points !== 'number'
        || !Number.isInteger(payload.loyalty_points) || payload.loyalty_points < 0) {
        return respond({ error: 'Choose a delivery date and a valid rewards amount.' }, 400);
      }
      const { data: orderId, error: orderError } = await userClient.rpc('create_marketplace_order_with_blending_options', {
        p_delivery_address: payload.delivery_address.trim(),
        p_payment_method: 'monnify',
        p_cart_items: cartItems,
        p_delivery_slot: payload.delivery_slot,
        p_promo_code: payload.promo_code?.trim() || null,
        p_delivery_date: payload.delivery_date,
        p_loyalty_points: payload.loyalty_points,
      });
      if (orderError) throw orderError;
      if (typeof orderId !== 'string' || !orderId) throw new Error('GetBuy could not create the order.');
      if (hasDeliveryCoordinates) {
        const { error: coordinatesError } = await admin.from('orders').update({
          delivery_latitude: payload.delivery_latitude,
          delivery_longitude: payload.delivery_longitude,
        }).eq('id', orderId).eq('buyer_id', userData.user.id);
        if (coordinatesError) {
          const { error: cancelError } = await admin.rpc('admin_cancel_unpaid_monnify_order', { p_order_id: orderId });
          if (cancelError) console.error('Unable to release stock after delivery location save failed.', cancelError);
          throw coordinatesError;
        }
      }
      return respond({ order_id: orderId });
    }

    if (payload.action === 'start_payment') {
      if (!payload.order_id) return respond({ error: 'An order ID is required.' }, 400);
      const { data: fulfillmentRows, error: fulfillmentError } = await admin.from('order_delivery_fulfillments')
        .select('id, status')
        .eq('order_id', payload.order_id);
      if (fulfillmentError) throw fulfillmentError;
      if (!fulfillmentRows?.length || fulfillmentRows.some((row) => row.status !== 'approved')) {
        return respond({ error: 'Approve each rider’s delivery amount before starting payment.' }, 409);
      }

      const order = await getMonnifyOrder(admin, payload.order_id);
      if (!order || order.buyer_id !== userData.user.id || !order.payment_reference
        || order.status !== 'pending' || order.payment_status !== 'pending') {
        return respond({ error: 'This order is not ready for payment.' }, 409);
      }
      if (payload.payment_method !== 'bank_transfer' && payload.payment_method !== 'card') {
        return respond({ error: 'Choose a supported Monnify payment method.' }, 400);
      }
      const returnUrl = payload.return_url || 'getbuy://monnify-return';
      if (!parseMonnifyReturnTarget(returnUrl)) {
        return respond({ error: 'The payment return link is not supported. Update GetBuy and try again.' }, 400);
      }

      try {
        const incomeSplitConfig = await prepareStoreSplits(
          admin,
          order.id,
          Number(order.total),
          order.promo_store_id,
          Number(order.promo_discount || 0),
        );
        const { data: profile, error: profileError } = await admin.from('profiles')
          .select('full_name').eq('id', userData.user.id).maybeSingle();
        if (profileError) throw profileError;
        const accessToken = await getAccessToken(env);
        const redirectUrl = new URL(`${env.supabaseUrl}/functions/v1/monnify-webhook`);
        redirectUrl.searchParams.set('order_id', order.id);
        redirectUrl.searchParams.set('return_url', returnUrl);
        const response = await fetch(`${getMonnifyBaseUrl()}/api/v1/merchant/transactions/init-transaction`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount: Number(order.total),
            customerName: profile?.full_name || userData.user.email || 'GetBuy customer',
            customerEmail: userData.user.email,
            paymentReference: order.payment_reference,
            paymentDescription: `GetBuy order ${order.id.slice(0, 8)}`,
            currencyCode: 'NGN',
            contractCode: env.contractCode,
            redirectUrl: redirectUrl.toString(),
            paymentMethods: [payload.payment_method === 'bank_transfer' ? 'ACCOUNT_TRANSFER' : 'CARD'],
            incomeSplitConfig,
          }),
        });
        const transaction = await response.json();
        const checkoutUrl = transaction?.responseBody?.checkoutUrl;
        if (!response.ok || transaction.requestSuccessful !== true || typeof checkoutUrl !== 'string') {
          const providerMessage = [transaction?.responseMessage, transaction?.responseBody?.message]
            .filter((message): message is string => typeof message === 'string' && message.trim().length > 0)
            .join(': ');
          throw new Error(`Monnify checkout initialization failed (${response.status})${providerMessage ? `: ${providerMessage}` : '.'}`);
        }
        return respond({ order_id: order.id, payment_reference: order.payment_reference, checkout_url: checkoutUrl });
      } catch (error) {
        const { error: cancelError } = await admin.rpc('admin_cancel_unpaid_monnify_order', { p_order_id: order.id });
        if (cancelError) console.error('Unable to release stock for failed Monnify checkout.', cancelError);
        throw error;
      }
    }

    if (payload.action === 'verify') {
      if (!payload.order_id) return respond({ error: 'An order ID is required.' }, 400);
      const order = await getMonnifyOrder(admin, payload.order_id);
      if (!order || order.buyer_id !== userData.user.id) return respond({ error: 'Order not found.' }, 404);
      const paid = await verifyMonnifyPayment(env, admin, order);
      return respond({ paid, order_id: order.id, cancelled: order.status === 'cancelled' });
    }

    if (payload.action === 'start_adjustment_payment') {
      if (!payload.payment_id) return respond({ error: 'An order adjustment payment ID is required.' }, 400);
      if (payload.payment_method !== 'bank_transfer' && payload.payment_method !== 'card') {
        return respond({ error: 'Choose a supported Monnify payment method.' }, 400);
      }
      const returnUrl = payload.return_url || 'getbuy://monnify-return';
      if (!parseMonnifyReturnTarget(returnUrl)) {
        return respond({ error: 'The payment return link is not supported. Update GetBuy and try again.' }, 400);
      }
      const { data: payment, error: paymentError } = await admin.from('order_adjustment_payments')
        .select('id, order_id, order_item_id, buyer_id, store_id, amount, payment_reference, status')
        .eq('id', payload.payment_id)
        .maybeSingle();
      if (paymentError) throw paymentError;
      if (!payment || payment.buyer_id !== userData.user.id) {
        return respond({ error: 'Order adjustment payment not found.' }, 404);
      }
      if (payment.status === 'paid') {
        return respond({ payment_id: payment.id, order_id: payment.order_id, paid: true });
      }
      if (await verifyMonnifyAdjustmentPayment(env, admin, payment)) {
        return respond({ payment_id: payment.id, order_id: payment.order_id, paid: true });
      }
      const { data: offer, error: offerError } = await admin.from('order_item_substitutions')
        .select('order_item_id')
        .eq('order_item_id', payment.order_item_id)
        .eq('adjustment_payment_id', payment.id)
        .eq('status', 'pending_payment')
        .maybeSingle();
      if (offerError) throw offerError;
      const order = await getMonnifyOrder(admin, payment.order_id);
      if (!offer || !order || order.buyer_id !== userData.user.id
        || order.payment_status !== 'paid' || !['pending', 'accepted', 'preparing'].includes(order.status)) {
        return respond({ error: 'This order adjustment is not ready for payment.' }, 409);
      }
      if (!userData.user.email) {
        return respond({ error: 'Your account needs a confirmed email address for Monnify checkout.' }, 400);
      }
      const { data: subaccount, error: subaccountError } = await admin.from('store_monnify_subaccounts')
        .select('sub_account_code')
        .eq('store_id', payment.store_id)
        .maybeSingle();
      if (subaccountError) throw subaccountError;
      if (!subaccount?.sub_account_code) {
        return respond({ error: 'The seller payment account is not configured for this order adjustment.' }, 409);
      }
      const { data: profile, error: profileError } = await admin.from('profiles')
        .select('full_name').eq('id', userData.user.id).maybeSingle();
      if (profileError) throw profileError;
      const accessToken = await getAccessToken(env);
      const redirectUrl = new URL(`${env.supabaseUrl}/functions/v1/monnify-webhook`);
      redirectUrl.searchParams.set('order_id', order.id);
      redirectUrl.searchParams.set('adjustment_id', payment.id);
      redirectUrl.searchParams.set('return_url', returnUrl);
      const response = await fetch(`${getMonnifyBaseUrl()}/api/v1/merchant/transactions/init-transaction`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: Number(payment.amount),
          customerName: profile?.full_name || userData.user.email,
          customerEmail: userData.user.email,
          paymentReference: payment.payment_reference,
          paymentDescription: `GetBuy order adjustment ${order.id.slice(0, 8)}`,
          currencyCode: 'NGN',
          contractCode: env.contractCode,
          redirectUrl: redirectUrl.toString(),
          paymentMethods: [payload.payment_method === 'bank_transfer' ? 'ACCOUNT_TRANSFER' : 'CARD'],
          incomeSplitConfig: [{
            subAccountCode: subaccount.sub_account_code,
            splitAmount: Number(payment.amount),
            feeBearer: false,
          }],
        }),
      });
      const transaction = await response.json();
      const checkoutUrl = transaction?.responseBody?.checkoutUrl;
      if (!response.ok || transaction.requestSuccessful !== true || typeof checkoutUrl !== 'string') {
        const providerMessage = [transaction?.responseMessage, transaction?.responseBody?.message]
          .filter((message): message is string => typeof message === 'string' && message.trim().length > 0)
          .join(': ');
        throw new Error(`Monnify adjustment checkout failed (${response.status})${providerMessage ? `: ${providerMessage}` : '.'}`);
      }
      return respond({
        payment_id: payment.id,
        order_id: order.id,
        amount: Number(payment.amount),
        checkout_url: checkoutUrl,
      });
    }

    if (payload.action === 'verify_adjustment') {
      if (!payload.payment_id) return respond({ error: 'An order adjustment payment ID is required.' }, 400);
      const { data: payment, error: paymentError } = await admin.from('order_adjustment_payments')
        .select('id, order_id, buyer_id, amount, payment_reference, status')
        .eq('id', payload.payment_id)
        .maybeSingle();
      if (paymentError) throw paymentError;
      if (!payment || payment.buyer_id !== userData.user.id) {
        return respond({ error: 'Order adjustment payment not found.' }, 404);
      }
      const paid = await verifyMonnifyAdjustmentPayment(env, admin, payment);
      return respond({ paid, order_id: payment.order_id, payment_id: payment.id });
    }
    return respond({ error: 'A valid payment action is required.' }, 400);
  } catch (error) {
    const errorId = createServerErrorId();
    logServerError(errorId, 'monnify-payment', error);
    return respond({ error: 'Unable to process this payment. Please try again.', error_id: errorId }, 500);
  }
});
