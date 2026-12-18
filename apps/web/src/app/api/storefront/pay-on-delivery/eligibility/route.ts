import {
  normalizePayOnDeliveryCountryCode,
  payOnDeliveryPolicy,
  resolvePayOnDeliverySubdivisionCode,
} from '@baci/shared/contracts';
import { type NextRequest, NextResponse } from 'next/server';
import { CHECKOUT_RATE_LIMITS } from '@/lib/checkout-rate-limits';
import { logger } from '@/lib/logger';
import { applyRateLimit, getRateLimitBucketKey } from '@/lib/rate-limit';
import { getStorefrontFeatures } from '@/lib/storefront/get-storefront-features';
import { createAnonClient } from '@/lib/supabase/anon';

const ELIGIBILITY_PATH = '/api/storefront/pay-on-delivery/eligibility';

function jsonNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
}

function unavailableResult() {
  return {
    eligible: false,
    reasonCode: 'POD_CONFIGURATION_UNAVAILABLE' as const,
    ineligibleProductIds: [] as string[],
    itemEligibility: {} as Record<string, boolean>,
    podGroupSummary: null,
  };
}

export async function POST(request: NextRequest) {
  try {
    // Every rewrite reaches this fixed policy regardless of its original URL.
    // Keep it independent of ingress so direct calls are never double charged.
    const rateLimit = await applyRateLimit(
      `eligibility-handler:${getRateLimitBucketKey(request)}`,
      ELIGIBILITY_PATH,
      CHECKOUT_RATE_LIMITS[ELIGIBILITY_PATH]
    );
    if (!rateLimit.allowed) {
      return jsonNoStore(
        { error: 'Too many requests. Please try again shortly.' },
        429
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return jsonNoStore({ error: 'Invalid JSON body' }, 400);
    }

    const parsed =
      payOnDeliveryPolicy.eligibilityRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonNoStore(
        {
          error:
            parsed.error.issues[0]?.message ??
            'Invalid Pay on Delivery eligibility request.',
        },
        400
      );
    }

    const {
      merchantId,
      merchantSlug,
      items,
      currency,
      discountAmount,
      destination,
    } = parsed.data;
    if (!merchantId && !merchantSlug) {
      return jsonNoStore(
        { error: 'Either merchantId or merchantSlug is required.' },
        400
      );
    }

    const storefront = await getStorefrontFeatures({
      merchantId,
      slug: merchantSlug,
    });
    if (storefront.status === 404 || !storefront.merchantId) {
      return jsonNoStore({ error: 'Store not found' }, 404);
    }

    const anonClient = createAnonClient();
    let resolvedCountryCode =
      normalizePayOnDeliveryCountryCode(destination?.countryCode) ??
      normalizePayOnDeliveryCountryCode(destination?.country) ??
      null;
    if (destination && !resolvedCountryCode && destination.state) {
      const { data: merchantRow, error: merchantLookupError } = await anonClient
        .from('merchants')
        .select('country')
        .eq('id', storefront.merchantId)
        .maybeSingle();
      if (merchantLookupError) {
        logger.error({
          message: 'Pay on Delivery merchant country lookup failed',
          merchantId: storefront.merchantId,
          error: merchantLookupError,
        });
        return jsonNoStore(unavailableResult(), 200);
      }
      resolvedCountryCode =
        normalizePayOnDeliveryCountryCode(merchantRow?.country) ?? null;
    }
    const resolvedSubdivisionCode =
      destination?.subdivisionCode ??
      resolvePayOnDeliverySubdivisionCode(
        resolvedCountryCode,
        destination?.state
      ) ??
      null;

    const { data, error } = await anonClient.rpc(
      'check_pay_on_delivery_catalog_eligibility_v1',
      {
        p_merchant_id: storefront.merchantId,
        p_items: items.map((item) => ({
          productId: item.productId,
          variantId: item.variantId ?? null,
          offerId: item.offerId ?? null,
          condition: item.condition ?? null,
          quantity: item.quantity,
          negotiatedPrice: item.negotiatedPrice ?? null,
        })),
        p_currency: currency ?? null,
        p_discount_amount: discountAmount,
        ...(destination
          ? {
              p_delivery_method:
                destination.deliveryMethod ??
                (!resolvedCountryCode && !resolvedSubdivisionCode
                  ? 'door'
                  : null),
              p_country_code: resolvedCountryCode,
              p_subdivision_code: resolvedSubdivisionCode,
            }
          : {}),
      }
    );

    if (error) {
      logger.warn({
        message: 'Storefront POD eligibility RPC failed closed',
        merchantId: storefront.merchantId,
        error,
      });
      return jsonNoStore(unavailableResult(), 200);
    }

    const validated =
      payOnDeliveryPolicy.eligibilityResultSchema.safeParse(data);
    if (!validated.success) {
      logger.warn({
        message: 'Storefront POD eligibility RPC returned unexpected shape',
        merchantId: storefront.merchantId,
      });
      return jsonNoStore(unavailableResult(), 200);
    }

    return jsonNoStore(validated.data, 200);
  } catch (error) {
    logger.error({
      message: 'POST /api/storefront/pay-on-delivery/eligibility failed',
      error: error instanceof Error ? error : new Error('Unknown error'),
    });
    return jsonNoStore(unavailableResult(), 200);
  }
}
