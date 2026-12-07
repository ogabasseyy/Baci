import { type NextRequest, NextResponse } from 'next/server';
import { checkCsrfProtection } from '@/lib/csrf';
import { getCurrentSlugForAlias } from '@/lib/slug-alias-cache';
import { getAuthenticatedUser } from '@/lib/supabase/mobile-auth';
import {
  payForMeOxygenClaimSchema,
  payForMeTokenParamSchema,
} from '@/schemas/pay-for-me';

function mapOxygenClaimError(message: string): {
  status: number;
  error: string;
  code: string;
} {
  if (message.includes('authentication_required')) {
    return {
      status: 401,
      error: 'Please sign in to continue with Oxygen.',
      code: 'AUTH_REQUIRED',
    };
  }
  if (message.includes('pay_for_me_not_found')) {
    return {
      status: 404,
      error: 'Payment request not found.',
      code: 'NOT_FOUND',
    };
  }
  if (message.includes('pay_for_me_expired')) {
    return {
      status: 410,
      error: 'This payment link has expired.',
      code: 'LINK_EXPIRED',
    };
  }
  if (message.includes('pay_for_me_oxygen_already_claimed')) {
    return {
      status: 409,
      error:
        'Another payer has already started an Oxygen installment plan for this order.',
      code: 'OXYGEN_ALREADY_CLAIMED',
    };
  }
  if (message.includes('pay_for_me_oxygen_ineligible')) {
    return {
      status: 409,
      error:
        'Oxygen financing is unavailable for this order because another payment method or store credit is already active.',
      code: 'OXYGEN_INELIGIBLE',
    };
  }
  if (message.includes('oxygen_unavailable')) {
    return {
      status: 403,
      error: 'Oxygen financing is currently unavailable for this store.',
      code: 'OXYGEN_UNAVAILABLE',
    };
  }
  return {
    status: 500,
    error: 'Could not start Oxygen financing. Please try again.',
    code: 'OXYGEN_CLAIM_FAILED',
  };
}

/**
 * POST /api/storefront/pay-for-me/[token]/oxygen/claim
 *
 * Claims an unpaid NGN Pay-for-Me order for the signed-in borrower so they can
 * complete the audited Oxygen financing workflow without exposing requester PII.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const auth = await getAuthenticatedUser(request);
  if (!auth?.user || !auth.supabase) {
    return NextResponse.json(
      {
        error: 'Please sign in to continue with Oxygen.',
        code: 'AUTH_REQUIRED',
      },
      { status: 401 }
    );
  }

  const csrf = await checkCsrfProtection(request);
  if (!csrf.valid) {
    return (
      csrf.response ??
      NextResponse.json(
        { error: 'Invalid CSRF token', code: 'INVALID_CSRF' },
        { status: 403 }
      )
    );
  }

  const { token: rawToken } = await params;
  const parsedToken = payForMeTokenParamSchema.safeParse(rawToken);
  if (!parsedToken.success) {
    return NextResponse.json(
      { error: 'Payment request not found', code: 'NOT_FOUND' },
      { status: 404 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON body', code: 'INVALID_JSON' },
      { status: 400 }
    );
  }

  const parsedBody = payForMeOxygenClaimSchema.safeParse(body);
  if (!parsedBody.success) {
    return NextResponse.json(
      { error: 'merchant_slug is required', code: 'VALIDATION_ERROR' },
      { status: 400 }
    );
  }

  const merchantSlug =
    (await getCurrentSlugForAlias(parsedBody.data.merchant_slug)) ??
    parsedBody.data.merchant_slug;

  const { data, error } = await auth.supabase.rpc(
    'claim_pay_for_me_for_oxygen',
    {
      p_merchant_slug: merchantSlug,
      p_token: parsedToken.data,
    }
  );

  if (error) {
    const mapped = mapOxygenClaimError(error.message ?? '');
    return NextResponse.json(
      { error: mapped.error, code: mapped.code },
      { status: mapped.status }
    );
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row.order_id !== 'string') {
    return NextResponse.json(
      {
        error: 'Could not claim order for Oxygen.',
        code: 'OXYGEN_CLAIM_FAILED',
      },
      { status: 500 }
    );
  }

  return NextResponse.json(
    {
      orderId: row.order_id,
      merchantId: String(row.merchant_id ?? ''),
      alreadyClaimed: row.already_claimed === true,
    },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}
