import { cookies } from 'next/headers';
import { type NextRequest, NextResponse } from 'next/server';
import {
  generateSessionId,
  getPrivateKey,
  getPublicKey,
  isLiveMode,
  signTransaction,
} from '@/lib/credit-direct';
import { checkCsrfProtection } from '@/lib/csrf';
import { resolveCreditDirectRpcError } from '@/lib/payments/credit-direct-checkout-token';
import { getCurrentSlugForAlias } from '@/lib/slug-alias-cache';
import { createClient } from '@/lib/supabase/server';
import {
  payForMeCreditDirectSignSchema,
  payForMeTokenParamSchema,
} from '@/schemas/pay-for-me';

/**
 * POST /api/storefront/pay-for-me/[token]/credit-direct/sign
 *
 * Signs a Credit Direct BNPL session for a third-party payer using the opaque
 * Pay-for-Me token (no requester tracking token or email needed) and the
 * server-derived net payable amount.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const csrf = await checkCsrfProtection(request);
    if (!csrf.valid) {
      return NextResponse.json(
        {
          error: csrf.response
            ? 'Invalid CSRF token'
            : 'CSRF validation failed',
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

    const parsedBody = payForMeCreditDirectSignSchema.safeParse(body);
    if (!parsedBody.success) {
      return NextResponse.json(
        {
          error: 'Invalid request',
          details: parsedBody.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const { merchant_slug: rawSlug, payer_email: payerEmail } = parsedBody.data;
    const merchantSlug = (await getCurrentSlugForAlias(rawSlug)) ?? rawSlug;

    const cookieStore = await cookies();
    const supabase = createClient(cookieStore);

    const sessionId = generateSessionId(15);
    const { data: issuedRows, error: issueError } = await supabase.rpc(
      'issue_pay_for_me_credit_direct_token',
      {
        p_merchant_slug: merchantSlug,
        p_token: parsedToken.data,
        p_session_id: sessionId,
      }
    );

    if (issueError) {
      const mapped = resolveCreditDirectRpcError(issueError.message);
      return NextResponse.json(mapped.body, { status: mapped.status });
    }

    const issued = Array.isArray(issuedRows) ? issuedRows[0] : issuedRows;
    if (
      !issued ||
      typeof issued.checkout_token !== 'string' ||
      typeof issued.order_id !== 'string' ||
      typeof issued.merchant_id !== 'string'
    ) {
      return NextResponse.json(
        { error: 'Failed to initialize Credit Direct checkout' },
        { status: 500 }
      );
    }

    const signedAmount = Number(issued.signed_amount);
    if (!Number.isFinite(signedAmount) || signedAmount <= 0) {
      return NextResponse.json(
        { error: 'Invalid order total' },
        { status: 400 }
      );
    }

    let privateKey: string;
    let publicKey: string;
    try {
      privateKey = getPrivateKey();
      publicKey = getPublicKey();
    } catch {
      return NextResponse.json(
        { error: 'Credit Direct is not configured. Please contact support.' },
        { status: 500 }
      );
    }

    const signature = signTransaction(
      sessionId,
      payerEmail,
      signedAmount,
      privateKey
    );

    const { error: sessionError } = await supabase.rpc(
      'set_credit_direct_session',
      {
        p_checkout_token: issued.checkout_token,
        p_order_id: issued.order_id,
        p_merchant_id: issued.merchant_id,
        p_session_id: sessionId,
        p_signed_amount: signedAmount,
      }
    );

    if (sessionError) {
      const mapped = resolveCreditDirectRpcError(sessionError.message);
      return NextResponse.json(mapped.body, { status: mapped.status });
    }

    return NextResponse.json(
      {
        signature,
        publicKey,
        sessionId,
        isLive: isLiveMode(),
        amount: signedAmount,
        orderId: issued.order_id,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    console.error('Pay for Me Credit Direct sign error:', error);
    return NextResponse.json(
      { error: 'Failed to sign transaction' },
      { status: 500 }
    );
  }
}
