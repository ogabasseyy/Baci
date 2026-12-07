import { type NextRequest, NextResponse } from 'next/server';
import {
  authenticateApiRequest,
  getMerchantIdForApiUser,
} from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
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

    const merchantId = await getMerchantIdForApiUser(auth.supabase);
    if (!merchantId) {
      return NextResponse.json(
        { error: 'Merchant not found' },
        { status: 403 }
      );
    }

    const summary = await syncLegacyMyCoverPolicies(auth.supabase, merchantId);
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
