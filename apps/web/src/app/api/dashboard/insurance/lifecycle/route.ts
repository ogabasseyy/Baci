import { type NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/api-auth';
import { hasPermission } from '@/lib/api-permissions';
import {
  getMerchantForApiRequest,
  toUserAccess,
} from '@/lib/get-merchant-for-api-request';
import { isMyCoverTestMode } from '@/lib/insurance/config';
import { logger } from '@/lib/logger';
import { getMerchantAssuranceLifecycleSnapshot } from '@/services/assurance-lifecycle-query';

/** Returns full merchant Assurance lifecycle snapshot (RLS-scoped, orders:view). */
export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request);
    if (auth.error || !auth.user || !auth.supabase) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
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
    if (!hasPermission(access, 'orders', 'view')) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const snapshot = await getMerchantAssuranceLifecycleSnapshot(
      auth.supabase,
      merchantContext.merchantId
    );

    return NextResponse.json({
      success: true,
      isTestMode: isMyCoverTestMode(),
      ...snapshot,
    });
  } catch (error) {
    logger.error({
      message: 'Failed to load merchant Assurance lifecycle snapshot',
      error,
    });
    return NextResponse.json(
      { error: 'Failed to load Assurance lifecycle data' },
      { status: 500 }
    );
  }
}
