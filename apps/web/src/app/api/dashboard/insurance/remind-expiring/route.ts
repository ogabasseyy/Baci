import { type NextRequest, NextResponse } from 'next/server';
import { env } from '@/env';
import { authenticateApiRequest } from '@/lib/api-auth';
import { hasPermission } from '@/lib/api-permissions';
import { checkCsrfProtection } from '@/lib/csrf';
import {
  getMerchantForApiRequest,
  toUserAccess,
} from '@/lib/get-merchant-for-api-request';
import { logger } from '@/lib/logger';
import {
  PAID_ORDER_EMAIL_FALLBACK_ROOT_DOMAIN,
  resolveMerchantUrl,
} from '@/lib/payments/paid-order-email-utils';
import { sendExpiringAssuranceReminders } from '@/services/insurance-expiry-reminders';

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
    const merchantId = merchantContext.merchantId;

    const { data: merchant, error: merchantError } = await auth.supabase
      .from('merchants')
      .select('business_name, slug, email, support_email')
      .eq('id', merchantId)
      .maybeSingle();

    if (merchantError || !merchant) {
      return NextResponse.json(
        { error: 'Merchant settings unavailable' },
        { status: 404 }
      );
    }

    const rootDomain =
      env.NEXT_PUBLIC_ROOT_DOMAIN || PAID_ORDER_EMAIL_FALLBACK_ROOT_DOMAIN;
    const storeUrl = resolveMerchantUrl({
      merchantDetails: {
        business_name: merchant.business_name,
        cac_rc_number: null,
        email: merchant.email,
        email_sender_name: null,
        slug: merchant.slug,
        support_email: merchant.support_email,
        tax_identification_number: null,
      },
      rootDomain,
    });

    const summary = await sendExpiringAssuranceReminders({
      supabase: auth.supabase,
      merchantId,
      storeUrl,
      merchantName: merchant.business_name || 'Ogabassey',
      supportEmail: merchant.support_email || merchant.email || undefined,
    });

    return NextResponse.json({ success: true, summary });
  } catch (error) {
    logger.error({
      message: 'Failed to send Ogabassey Assurance expiry reminders',
      error,
    });
    return NextResponse.json(
      { error: 'Failed to send expiry reminders' },
      { status: 500 }
    );
  }
}
