import { cookies } from 'next/headers';
import { type NextRequest, NextResponse } from 'next/server';
import { getSupabaseServiceRoleKey } from '@/env';
import { checkCsrfProtection } from '@/lib/csrf';
import { logger } from '@/lib/logger';
import { createPayForMeClientCompletionProof } from '@/lib/payments/pay-for-me-context-proof';
import { getCurrentSlugForAlias } from '@/lib/slug-alias-cache';
import { createClient } from '@/lib/supabase/server';
import {
  payForMeCreditDirectClientCompletionSchema,
  payForMeTokenParamSchema,
} from '@/schemas/pay-for-me';

const KNOWN_ERRORS = [
  ['unauthorized', 403, 'Unauthorized'],
  ['order_not_found', 404, 'Payment request not found'],
  ['reference_mismatch', 409, 'Payment reference does not match'],
  ['order_not_payable', 409, 'Order is not payable'],
] as const;

/**
 * POST /api/storefront/pay-for-me/[token]/credit-direct/client-completion
 *
 * Records the Credit Direct SDK's untrusted onSuccess evidence for a Pay-for-Me
 * order using the opaque Pay-for-Me token so missing-webhook reconciliation can
 * recover the order without exposing the requester's tracking token.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const csrf = await checkCsrfProtection(request);
  if (!csrf.valid) {
    return NextResponse.json(
      {
        error: csrf.response ? 'Invalid CSRF token' : 'CSRF validation failed',
        code: 'CSRF_VALIDATION_FAILED',
      },
      { status: 403 }
    );
  }

  const { token: rawToken } = await params;
  const parsedToken = payForMeTokenParamSchema.safeParse(rawToken);
  if (!parsedToken.success) {
    return NextResponse.json(
      { error: 'Payment request not found' },
      { status: 404 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = payForMeCreditDirectClientCompletionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid request data' },
      { status: 400 }
    );
  }

  const merchantSlug =
    (await getCurrentSlugForAlias(parsed.data.merchant_slug)) ??
    parsed.data.merchant_slug;

  const cookieStore = await cookies();
  const supabase = createClient(cookieStore);
  const serverProof = createPayForMeClientCompletionProof(
    {
      merchantSlug,
      token: parsedToken.data,
      checkoutTransactionId: parsed.data.checkoutTransactionId ?? null,
      sessionId: parsed.data.sessionId ?? null,
    },
    { secret: getSupabaseServiceRoleKey() }
  );
  const { data, error } = await supabase.rpc(
    'record_pay_for_me_credit_direct_client_completion',
    {
      p_merchant_slug: merchantSlug,
      p_token: parsedToken.data,
      p_checkout_transaction_id: parsed.data.checkoutTransactionId ?? null,
      p_session_id: parsed.data.sessionId ?? null,
      p_server_proof: serverProof,
    }
  );

  if (error) {
    const known = KNOWN_ERRORS.find(([code]) => error.message.includes(code));
    if (known) {
      const [, status, message] = known;
      logger.warn({
        message: 'Pay-for-Me Credit Direct client completion rejected',
        code: error.code,
        reason: known[0],
      });
      return NextResponse.json({ error: message }, { status });
    }

    logger.error({
      message: 'Failed to record Pay-for-Me Credit Direct client completion',
      code: error.code,
    });
    return NextResponse.json(
      { error: 'Failed to record payment confirmation' },
      { status: 500 }
    );
  }

  const result =
    data && typeof data === 'object' && 'status' in data
      ? (data as { status?: unknown })
      : null;
  const status =
    result?.status === 'already_confirmed'
      ? 'already_confirmed'
      : 'pending_confirmation';

  return NextResponse.json(
    { status, success: true },
    { status: status === 'already_confirmed' ? 200 : 202 }
  );
}
