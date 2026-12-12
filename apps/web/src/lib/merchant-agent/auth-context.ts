import type { SupabaseClient } from '@supabase/supabase-js';
import { type NextRequest, NextResponse } from 'next/server';
import {
  authenticateApiRequest,
  getBearerTokenFromRequest,
  type UserAccess,
} from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import {
  getMerchantForApiRequest,
  toUserAccess,
} from '@/lib/get-merchant-for-api-request';
import {
  getMerchantAgentRpcSecret,
  isMerchantAgentPilotMerchantAllowed,
} from './env-config';
import { checkMerchantAgentRateLimit } from './rate-limit';

export interface MerchantAgentMerchantMeta {
  currency: string;
  supportEmail: string | null;
  emailSenderName: string | null;
  taxIdentificationNumber: string | null;
  cacRcNumber: string | null;
}

export interface MerchantAgentServerAttestations {
  /** Server-verified epoch ms of the caller's most recent step-up 2FA/biometric verification. */
  stepUpVerifiedAtMs?: number | null;
  /** True only when the call originated from a direct human Baci Admin UI route (never an agent/tool route). */
  humanInteractiveVerified?: boolean;
  /** True only when the server verified a scoped OAuth token for external MCP/automation access. */
  scopedOAuthVerified?: boolean;
  /** True only when the server verified a healthy merchant BYOK credential. */
  byokVerified?: boolean;
}

export interface MerchantAgentAuthContext {
  supabase: SupabaseClient;
  userId: string;
  merchantId: string;
  merchantSlug: string;
  businessName: string;
  access: UserAccess;
  merchantMeta: MerchantAgentMerchantMeta;
  /** Server-derived authentication/billing attestations (never populated from request bodies). */
  attestations?: MerchantAgentServerAttestations;
}

export type ResolveMerchantAgentAuthResult =
  | { ok: true; context: MerchantAgentAuthContext }
  | { ok: false; response: NextResponse };

export interface ResolveMerchantAgentAuthOptions {
  skipRateLimit?: boolean;
}

export async function resolveMerchantAgentAuthContext(
  request: NextRequest,
  options: ResolveMerchantAgentAuthOptions = {}
): Promise<ResolveMerchantAgentAuthResult> {
  const hasBearer = getBearerTokenFromRequest(request) !== null;
  const isReadOnlyMethod =
    request.method === 'GET' || request.method === 'HEAD';

  if (!hasBearer && !isReadOnlyMethod) {
    const { valid, response } = await checkCsrfProtection(request);
    if (!valid) {
      return {
        ok: false,
        response:
          response ??
          NextResponse.json(
            { error: 'CSRF validation failed', code: 'CSRF_FAILED' },
            { status: 403 }
          ),
      };
    }
  }

  const auth = await authenticateApiRequest(request);
  if (auth.error || !auth.user || !auth.supabase) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Unauthorized', code: 'UNAUTHORIZED' },
        { status: 401 }
      ),
    };
  }

  const requestedMerchantId = request.headers.get('x-merchant-id');
  const merchantContext = await getMerchantForApiRequest(
    auth.supabase,
    auth.user.id,
    { requestedMerchantId }
  );

  if (!merchantContext) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Merchant not found', code: 'MERCHANT_NOT_FOUND' },
        { status: 404 }
      ),
    };
  }

  // Fail-closed server pilot allowlist (returns 404 when disabled or outside pilot)
  if (!isMerchantAgentPilotMerchantAllowed(merchantContext.merchantId)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Not found', code: 'PILOT_NOT_ENABLED' },
        { status: 404 }
      ),
    };
  }

  if (!getMerchantAgentRpcSecret()) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: 'Merchant agent is not configured',
          code: 'AGENT_UNAVAILABLE',
        },
        { status: 503 }
      ),
    };
  }

  if (!options.skipRateLimit) {
    const rateLimit = await checkMerchantAgentRateLimit(
      auth.user.id,
      merchantContext.merchantId
    );
    if (!rateLimit.allowed) {
      return {
        ok: false,
        response: NextResponse.json(
          {
            error: 'Too many requests. Please wait a moment.',
            code: 'RATE_LIMITED',
          },
          {
            status: 429,
            headers: {
              'Retry-After': String(
                Math.max(
                  1,
                  Math.ceil((rateLimit.resetTime - Date.now()) / 1000)
                )
              ),
            },
          }
        ),
      };
    }
  }

  const { data: merchantRow } = await auth.supabase
    .from('merchants')
    .select(
      'payout_currency, support_email, email_sender_name, tax_identification_number, cac_rc_number'
    )
    .eq('id', merchantContext.merchantId)
    .maybeSingle();

  const row = merchantRow as {
    payout_currency?: string | null;
    support_email?: string | null;
    email_sender_name?: string | null;
    tax_identification_number?: string | null;
    cac_rc_number?: string | null;
  } | null;

  return {
    ok: true,
    context: {
      supabase: auth.supabase,
      userId: auth.user.id,
      merchantId: merchantContext.merchantId,
      merchantSlug: merchantContext.merchantSlug ?? '',
      businessName: merchantContext.businessName ?? 'Your Store',
      access: toUserAccess(merchantContext),
      merchantMeta: {
        currency: row?.payout_currency?.trim() || 'NGN',
        supportEmail: row?.support_email ?? null,
        emailSenderName: row?.email_sender_name ?? null,
        taxIdentificationNumber: row?.tax_identification_number ?? null,
        cacRcNumber: row?.cac_rc_number ?? null,
      },
    },
  };
}
