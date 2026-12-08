import { type NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/api-auth';
import { hasPermission } from '@/lib/api-permissions';
import { checkCsrfProtection } from '@/lib/csrf';
import {
  getMerchantForApiRequest,
  toUserAccess,
} from '@/lib/get-merchant-for-api-request';
import { logger } from '@/lib/logger';
import {
  LegacySyncUnauthorizedError,
  syncLegacyMyCoverPolicies,
} from '@/services/insurance-legacy-sync';

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request);
    if (auth.error || !auth.user || !auth.supabase) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { valid, response } = await checkCsrfProtection(request);
    if (!valid) {
      return response as NextResponse;
    }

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

    const summary = await syncLegacyMyCoverPolicies(
      auth.supabase,
      merchantContext.merchantId
    );
    return NextResponse.json({ success: true, summary });
  } catch (error) {
    if (error instanceof LegacySyncUnauthorizedError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    logger.error({
      message: 'Failed to sync legacy MyCover policies',
      error,
    });
    return NextResponse.json(
      { error: 'Failed to sync MyCover policies' },
      { status: 500 }
    );
  }
}
