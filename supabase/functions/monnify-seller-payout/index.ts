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

function respond(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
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
    const payload = await request.json() as { split_id?: string };
    if (!payload.split_id) return respond({ error: 'A vendor payout split is required.' }, 400);

    const { data: split, error: splitError } = await admin.from('monnify_order_splits')
      .select('id, beneficiary_id, order_id')
      .eq('id', payload.split_id)
      .maybeSingle();
    if (splitError) throw splitError;
    if (!split || split.beneficiary_id !== userData.user.id) {
      return respond({ error: 'Vendor payout not found.' }, 404);
    }

    const { data: claimedData, error: claimError } = await admin.rpc(
      'admin_claim_monnify_vendor_payout',
      { p_split_id: payload.split_id },
    );
    if (claimError) throw claimError;
    const payout = claimedData as Record<string, unknown>;
    if (payout.payout_status === 'paid') {
      return respond({ status: 'paid', split_id: payload.split_id });
    }

    const accountName = String(payout.account_name);
    const bankCode = String(payout.bank_code);
    const accountNumber = String(payout.account_number);
    const reference = String(payout.payout_reference);
    const amount = Number(payout.amount);

    const validationResponse = await callMonnifyRiderGateway(env, 'validate_account', {
      accountNumber,
      bankCode,
    });
    const validationPayload = await validationResponse.json();
    const validatedName = validationPayload?.responseBody?.accountName;
    if (!validationResponse.ok || validationPayload?.requestSuccessful !== true
      || typeof validatedName !== 'string') {
      await admin.rpc('admin_update_monnify_vendor_payout', {
        p_split_id: payload.split_id,
        p_status: 'failed',
        p_error: 'Monnify could not verify the vendor bank account.',
      });
      return respond({ status: 'failed', error: 'Monnify could not verify the vendor bank account.' }, 422);
    }

    const normalizeName = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (normalizeName(validatedName) !== normalizeName(accountName)) {
      await admin.rpc('admin_update_monnify_vendor_payout', {
        p_split_id: payload.split_id,
        p_status: 'failed',
        p_error: 'The verified vendor account name does not match the saved account name.',
      });
      return respond({ status: 'failed', error: 'The verified vendor account name does not match the saved account name.' }, 422);
    }

    if (amount <= 0) {
      await admin.rpc('admin_update_monnify_vendor_payout', {
        p_split_id: payload.split_id,
        p_status: 'failed',
        p_error: 'No payable vendor earnings remain after refund liabilities.',
      });
      return respond({ status: 'failed', error: 'No payable vendor earnings remain after refund liabilities.' }, 422);
    }

    const sourceAccountNumber = Deno.env.get('MONNIFY_SOURCE_ACCOUNT_NUMBER');
    if (!sourceAccountNumber) {
      throw new Error('MONNIFY_SOURCE_ACCOUNT_NUMBER is not configured.');
    }

    const transferResponse = await callMonnifyRiderGateway(env, 'initiate_transfer', {
      amount,
      reference,
      narration: `GetBuy vendor payout ${String(split.order_id).slice(0, 8)}`,
      destinationBankCode: bankCode,
      destinationAccountNumber: accountNumber,
      destinationAccountName: validatedName,
      currency: 'NGN',
      sourceAccountNumber,
    });
    const transferPayload = await transferResponse.json();
    if (!transferResponse.ok || transferPayload?.requestSuccessful !== true || !transferPayload.responseBody) {
      await admin.rpc('admin_update_monnify_vendor_payout', {
        p_split_id: payload.split_id,
        p_status: 'failed',
        p_error: 'Monnify did not accept the vendor transfer request.',
      });
      return respond({ status: 'failed', error: 'Monnify did not accept the vendor transfer request.' }, 422);
    }

    const transfer = transferPayload.responseBody;
    if (transfer.status === 'SUCCESS') {
      await admin.rpc('admin_update_monnify_vendor_payout', {
        p_split_id: payload.split_id,
        p_status: 'paid',
        p_error: null,
      });
      return respond({ status: 'paid', split_id: payload.split_id, amount });
    }
    if (transfer.status === 'FAILED') {
      await admin.rpc('admin_update_monnify_vendor_payout', {
        p_split_id: payload.split_id,
        p_status: 'failed',
        p_error: 'Monnify reported that this vendor transfer failed.',
      });
      return respond({ status: 'failed', error: 'Monnify reported that this vendor transfer failed.' }, 422);
    }
    return respond({ status: 'processing', split_id: payload.split_id, amount });
  } catch (error) {
    const errorId = createServerErrorId();
    logServerError(errorId, 'monnify-seller-payout', error);
    return respond({ error: 'Unable to process the vendor payout.', error_id: errorId }, 500);
  }
});
