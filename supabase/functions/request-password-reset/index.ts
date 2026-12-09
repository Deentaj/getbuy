import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { hashIdentifier } from '../_shared/account-login-throttle.ts';
import {
  INVALID_EMAIL_ADDRESS_MESSAGE,
  isValidEmailAddress,
} from '../_shared/auth-validation.ts';
import { createServerErrorId, logServerError } from '../_shared/server-errors.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

type ThrottleResult = {
  is_allowed?: boolean;
  retry_after_seconds?: number;
};

function respond(body: Record<string, unknown>, status = 200, retryAfter?: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json',
      ...(retryAfter ? { 'Retry-After': String(retryAfter) } : {}),
    },
  });
}

function requiredSetting(key: string) {
  const value = Deno.env.get(key);
  if (!value) throw new Error(`Password reset is not configured. Missing server setting: ${key}.`);
  return value;
}

function getClientIp(request: Request) {
  const cloudflareIp = request.headers.get('cf-connecting-ip')?.trim();
  if (cloudflareIp) return cloudflareIp.toLowerCase();
  const forwardedIps = request.headers.get('x-forwarded-for');
  const gatewayIp = forwardedIps?.split(',').map((ip) => ip.trim()).filter(Boolean).at(-1);
  return gatewayIp?.toLowerCase() || null;
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return respond({ error: 'Method not allowed.' }, 405);

  try {
    const supabaseUrl = requiredSetting('SUPABASE_URL');
    const anonKey = requiredSetting('SUPABASE_ANON_KEY');
    const serviceRoleKey = requiredSetting('SUPABASE_SERVICE_ROLE_KEY');
    const clientIp = getClientIp(request);
    if (!clientIp) {
      return respond({ error: 'Unable to verify this connection. Please try again later.' }, 503);
    }

    let payload: { email?: unknown };
    try {
      payload = await request.json() as { email?: unknown };
    } catch {
      return respond({ error: 'Enter an email address in a valid format.' }, 400);
    }
    if (typeof payload.email !== 'string' || payload.email.trim().length > 320
      || !isValidEmailAddress(payload.email)) {
      return respond({ error: INVALID_EMAIL_ADDRESS_MESSAGE, code: 'invalid_email' }, 400);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const ipHash = await hashIdentifier(serviceRoleKey, `ip:${clientIp}`);
    const { data: throttleData, error: throttleError } = await admin.rpc('password_reset_consume_ip_attempt', {
      p_ip_hash: ipHash,
    });
    if (throttleError) throw throttleError;
    const throttle = (throttleData as ThrottleResult[] | null)?.[0];
    if (!throttle || typeof throttle.is_allowed !== 'boolean') {
      throw new Error('The password reset IP limit returned an invalid response.');
    }
    if (!throttle.is_allowed) {
      const retryAfter = Math.max(1, Number(throttle.retry_after_seconds) || 900);
      return respond({ error: 'Too many password reset attempts. Please try again later.', code: 'rate_limited' }, 429, retryAfter);
    }

    const email = payload.email.trim().toLowerCase();
    const { data: emailExists, error: lookupError } = await admin.rpc('password_reset_email_exists', {
      p_email: email,
    });
    if (lookupError) throw lookupError;
    if (emailExists !== true) {
      return respond({
        error: 'No account is registered with this email address.',
        code: 'email_not_registered',
      }, 404);
    }

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error: sendError } = await authClient.auth.resetPasswordForEmail(email);
    if (sendError?.status === 429) {
      return respond({ error: 'Too many password reset requests. Please try again later.', code: 'rate_limited' }, 429, 60);
    }
    if (sendError) throw sendError;

    return respond({ success: true });
  } catch (error) {
    const errorId = createServerErrorId();
    logServerError(errorId, 'request-password-reset', error);
    return respond({ error: 'Unable to send a password reset email. Please try again.', error_id: errorId }, 500);
  }
});
