import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  createAdminClient,
  getEnvironment,
} from '../_shared/monnify.ts';
import { callMonnifyRiderGateway } from '../_shared/rider-payout-gateway.ts';
import { createServerErrorId, logServerError } from '../_shared/server-errors.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

type PayoutBank = { code: string; name: string };

function respond(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function requiredSetting(key: string) {
  const value = Deno.env.get(key);
  if (!value) throw new Error(`Monnify rider payouts are not configured. Missing server setting: ${key}.`);
  return value;
}

async function getBanks(env: ReturnType<typeof getEnvironment>) {
  const response = await callMonnifyRiderGateway(env, 'banks');
  const payload = await response.json();
  if (!response.ok || payload?.requestSuccessful !== true || !Array.isArray(payload.responseBody)) {
    throw new Error('Monnify could not load its supported bank list.');
  }
  const banks = payload.responseBody
    .map((bank: Record<string, unknown>) => {
      const code = bank?.code ?? bank?.bankCode;
      return {
      code: typeof code === 'number' || typeof code === 'string' ? String(code) : null,
      name: typeof bank?.name === 'string' ? bank.name : bank?.bankName,
      };
    })
    .filter((bank: { code: string | null; name: unknown }): bank is PayoutBank =>
      typeof bank.code === 'string' && typeof bank.name === 'string');
  return banks;
}

async function saveTransferStatus(
  admin: ReturnType<typeof createAdminClient>,
  payoutId: string,
  reference: string,
  status: 'processing' | 'failed' | 'paid',
  error?: string,
) {
  const { error: saveError } = await admin.rpc('admin_update_monnify_rider_payout', {
    p_payout_id: payoutId,
    p_transfer_reference: reference,
    p_transfer_status: status,
    p_error: error || null,
  });
  if (saveError) throw saveError;
}

async function refreshTransferStatus(
  env: ReturnType<typeof getEnvironment>,
  admin: ReturnType<typeof createAdminClient>,
  payout: Record<string, unknown>,
) {
  const reference = payout.transfer_reference as string;
  const response = await callMonnifyRiderGateway(env, 'transfer_summary', { reference });
  const payload = await response.json();
  if (!response.ok || payload?.requestSuccessful !== true || !payload.responseBody) {
    return { status: 'processing', reference };
  }

  const transfer = payload.responseBody;
  if (transfer.reference !== reference || Number(transfer.amount) !== Number(payout.amount)) {
    throw new Error('Monnify transfer details did not match the saved rider payout.');
  }
  if (transfer.status === 'SUCCESS') {
    await saveTransferStatus(admin, payout.payout_id as string, reference, 'paid');
    return { status: 'paid', reference };
  }
  if (transfer.status === 'FAILED') {
    await saveTransferStatus(admin, payout.payout_id as string, reference, 'failed', 'Monnify reported that this transfer failed.');
    return { status: 'failed', reference };
  }
  return { status: 'processing', reference };
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return respond({ error: 'Method not allowed.' }, 405);

  try {
    const authorization = request.headers.get('Authorization');
    if (!authorization?.startsWith('Bearer ')) return respond({ error: 'Sign in is required.' }, 401);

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
      account_number?: string;
      bank_code?: string;
      account_name?: string;
    };

    if (payload.action === 'banks') {
      const banks = await getBanks(env);
      return respond({ banks });
    }

    if (payload.action === 'validate_account') {
      const accountNumber = typeof payload.account_number === 'string' ? payload.account_number : '';
      const bankCode = typeof payload.bank_code === 'string' ? payload.bank_code : '';
      const accountName = typeof payload.account_name === 'string' ? payload.account_name : '';
      if (!/^\d{10}$/.test(accountNumber) || !/^[A-Za-z0-9]{2,20}$/.test(bankCode)
        || accountName.length > 120) {
        return respond({ error: 'Enter a valid bank and 10-digit account number.' }, 400);
      }

      const validationResponse = await callMonnifyRiderGateway(env, 'validate_account', {
        accountNumber,
        bankCode,
      });
      const validationPayload = await validationResponse.json();
      const validatedAccountName = validationPayload?.responseBody?.accountName;
      if (!validationResponse.ok || validationPayload?.requestSuccessful !== true
        || typeof validatedAccountName !== 'string') {
        return respond({ error: 'Monnify could not verify this bank account. Check the bank and 10-digit account number, then try again.' }, 422);
      }

      if (accountName.trim()) {
        const normalizeAccountName = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (normalizeAccountName(validatedAccountName) !== normalizeAccountName(accountName)) {
          return respond({
            error: `Monnify found "${validatedAccountName}". Enter the exact account holder name before saving.`,
          }, 422);
        }
      }

      return respond({ account_name: validatedAccountName });
    }

    if (payload.action !== 'process_order' || !payload.order_id) {
      return respond({ error: 'A valid rider payout action and order ID are required.' }, 400);
    }

    const { data: order, error: orderError } = await admin.from('orders')
      .select('id, buyer_id, status, payment_method, payment_status, payment_simulated, buyer_confirmed_at')
      .eq('id', payload.order_id)
      .maybeSingle();
    if (orderError) throw orderError;
    if (!order || order.buyer_id !== userData.user.id) return respond({ error: 'Order not found.' }, 404);
    if (order.status !== 'completed' || !order.buyer_confirmed_at
      || order.payment_method !== 'monnify' || order.payment_status !== 'paid' || order.payment_simulated) {
      return respond({ error: 'Rider payout waits for completed delivery, buyer receipt confirmation, and verified Monnify payment.' }, 409);
    }

    const { data: payouts, error: payoutsError } = await admin.from('marketplace_payouts')
      .select('id, monnify_transfer_status')
      .eq('order_id', order.id)
      .eq('payout_type', 'rider')
      .eq('status', 'due');
    if (payoutsError) throw payoutsError;
    if (!payouts?.length) return respond({ order_id: order.id, transfers: [] });

    const sourceAccountNumber = requiredSetting('MONNIFY_SOURCE_ACCOUNT_NUMBER');
    const transfers = [];
    for (const payoutRow of payouts) {
      if (payoutRow.monnify_transfer_status === 'failed') {
        const { error: retryError } = await admin.rpc('admin_retry_monnify_rider_payout', {
          p_payout_id: payoutRow.id,
        });
        if (retryError) throw retryError;
      }
      const { data: claimedData, error: claimError } = await admin.rpc('admin_claim_monnify_rider_payout', {
        p_payout_id: payoutRow.id,
      });
      if (claimError) throw claimError;
      const payout = claimedData as Record<string, unknown>;
      const reference = payout.transfer_reference as string;
      if (payout.transfer_status === 'processing' && payout.should_initiate !== true) {
        transfers.push(await refreshTransferStatus(env, admin, payout));
        continue;
      }

      const accountNumber = payout.account_number as string;
      const bankCode = payout.bank_code as string;
      const validationResponse = await callMonnifyRiderGateway(env, 'validate_account', {
        accountNumber,
        bankCode,
      });
      const validationPayload = await validationResponse.json();
      const validatedAccountName = validationPayload?.responseBody?.accountName;
      if (!validationResponse.ok || validationPayload?.requestSuccessful !== true
        || typeof validatedAccountName !== 'string') {
        await saveTransferStatus(admin, payout.payout_id as string, reference, 'failed', 'Monnify could not verify the rider bank account.');
        transfers.push({ status: 'failed', reference });
        continue;
      }

      const normalizeAccountName = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (normalizeAccountName(validatedAccountName) !== normalizeAccountName(payout.account_name as string)) {
        await saveTransferStatus(admin, payout.payout_id as string, reference, 'failed', 'The verified bank account name does not match the rider’s saved account name.');
        transfers.push({ status: 'failed', reference });
        continue;
      }

      const transferResponse = await callMonnifyRiderGateway(env, 'initiate_transfer', {
        amount: Number(payout.amount),
        reference,
        narration: `GetBuy rider payout ${String(order.id).slice(0, 8)}`,
        destinationBankCode: bankCode,
        destinationAccountNumber: accountNumber,
        destinationAccountName: validatedAccountName,
        currency: 'NGN',
        sourceAccountNumber,
      });
      const transferPayload = await transferResponse.json();
      if (!transferResponse.ok || transferPayload?.requestSuccessful !== true || !transferPayload.responseBody) {
        if (transferResponse.status >= 500) {
          transfers.push({ status: 'processing', reference });
          continue;
        }
        await saveTransferStatus(admin, payout.payout_id as string, reference, 'failed', 'Monnify did not accept the rider transfer request.');
        transfers.push({ status: 'failed', reference });
        continue;
      }

      const transfer = transferPayload.responseBody;
      if (transfer.reference !== reference || Number(transfer.amount) !== Number(payout.amount)) {
        throw new Error('Monnify returned transfer details that did not match the rider payout.');
      }
      if (transfer.status === 'SUCCESS') {
        await saveTransferStatus(admin, payout.payout_id as string, reference, 'paid');
        transfers.push({ status: 'paid', reference });
      } else if (transfer.status === 'FAILED') {
        await saveTransferStatus(admin, payout.payout_id as string, reference, 'failed', 'Monnify reported that this transfer failed.');
        transfers.push({ status: 'failed', reference });
      } else {
        transfers.push({ status: 'processing', reference });
      }
    }
    return respond({ order_id: order.id, transfers });
  } catch (error) {
    const errorId = createServerErrorId();
    logServerError(errorId, 'monnify-rider-payout', error);
    return respond({ error: 'Unable to process the rider payout. Finance can review the transfer status.', error_id: errorId }, 500);
  }
});
