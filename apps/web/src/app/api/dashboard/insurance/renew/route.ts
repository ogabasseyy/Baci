import { type NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/api-auth';
import { hasPermission } from '@/lib/api-permissions';
import { checkCsrfProtection } from '@/lib/csrf';
import {
  getMerchantForApiRequest,
  toUserAccess,
} from '@/lib/get-merchant-for-api-request';
import { logger } from '@/lib/logger';
import { insuranceRenewSchema } from '@/schemas/insurance-renew';
import {
  InsuranceRenewalError,
  renewMerchantInsurancePolicy,
} from '@/services/insurance-renewal';

/** Quotes or renews a merchant policy before/at expiry via MyCover v2 (orders:edit + CSRF). */
export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request);
    if (auth.error || !auth.user || !auth.supabase) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { valid, response } = await checkCsrfProtection(request);
    if (!valid) return response as NextResponse;

    const merchantContext = await getMerchantForApiRequest(
      auth.supabase,
      auth.user.id
    );
    if (!merchantContext) {
      return NextResponse.json(
        { error: 'Merchant not found' },
        { status: 403 }
      );
    }

    const access = toUserAccess(merchantContext);
    if (!hasPermission(access, 'orders', 'edit')) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const rawBody = await request.json().catch(() => null);
    const headerIdempotencyKey =
      request.headers.get('idempotency-key')?.trim() || undefined;
    const candidateInput =
      rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
        ? {
            ...rawBody,
            idempotencyKey:
              'idempotencyKey' in rawBody &&
              rawBody.idempotencyKey !== undefined
                ? rawBody.idempotencyKey
                : headerIdempotencyKey,
          }
        : rawBody;
    const parsed = insuranceRenewSchema.safeParse(candidateInput);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid renewal request', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const result = await renewMerchantInsurancePolicy(
      auth.supabase,
      merchantContext.merchantId,
      parsed.data
    );
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof InsuranceRenewalError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }
    logger.error({
      message: 'Failed processing assurance policy renewal',
      error,
    });
    return NextResponse.json(
      { error: 'Failed to process policy renewal' },
      { status: 500 }
    );
  }
}
