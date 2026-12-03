import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { type NextRequest, NextResponse } from 'next/server';
import { flattenError } from 'zod';
import { checkCsrfProtection } from '@/lib/csrf';
import { bindRetainedJumiaWebClient } from '@/lib/jumia/bind-retained-jumia-web-client';
import { JumiaClient } from '@/lib/jumia/client';
import { JumiaApiError } from '@/lib/jumia/helpers';
import { loadJumiaMarketplaceCurrency } from '@/lib/jumia/jumia-marketplace-currency';
import { JumiaRetainedTransportError } from '@/lib/jumia/jumia-retained-transport';
import { loadIntegrationScopedMappings } from '@/lib/jumia/product-mapping-scope';
import { logger } from '@/lib/logger';
import { requireMerchantFeatureAccess } from '@/lib/merchant-feature-gates';
import { createClient } from '@/lib/supabase/server';
import { jumiaProductUpdateSchema } from '@/schemas/jumia-product-update';
import {
  getJumiaPriceOverrideError,
  getJumiaProductUpdateReadiness,
  hasJumiaPriceOverrides,
  pushPriceUpdates,
  pushStatusUpdates,
} from './jumia-product-update-feeds';
import { persistJumiaLocalProductUpdate } from './persist-jumia-local-product-update';
import { persistSubmittedJumiaPriceUpdate } from './persist-submitted-jumia-price-update';
import { verifyJumiaUpdateOAuthScope } from './verify-jumia-update-oauth-scope';

export async function POST(request: NextRequest) {
  try {
    const { valid: csrfValid, response: csrfResponse } =
      await checkCsrfProtection(request);
    if (!csrfValid) {
      return (
        csrfResponse ??
        NextResponse.json({ error: 'CSRF validation failed' }, { status: 403 })
      );
    }

    const cookieStore = await cookies();
    const supabase = createClient(cookieStore);
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    const parsed = jumiaProductUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid input', details: flattenError(parsed.error) },
        { status: 400 }
      );
    }

    const { productId, integrationId, overrides } = parsed.data;

    const { data: merchant, error: merchantError } = await supabase
      .from('merchants')
      .select('id')
      .eq('user_id', user.id)
      .single();

    if (merchantError) {
      if (merchantError.code === 'PGRST116') {
        return NextResponse.json(
          { error: 'Merchant not found' },
          { status: 404 }
        );
      }
      logger.error({
        message: 'Failed to query merchant',
        error: merchantError,
      });
      return NextResponse.json(
        { error: 'Failed to look up merchant' },
        { status: 500 }
      );
    }

    const merchantId = merchant.id;
    const featureGateResponse = await requireMerchantFeatureAccess(
      supabase,
      merchantId,
      'marketplace_sync'
    );
    if (featureGateResponse) {
      return featureGateResponse;
    }

    let client: JumiaClient;
    try {
      client = await JumiaClient.forIntegration(
        supabase,
        merchantId,
        integrationId
      );
    } catch (err: unknown) {
      if (err instanceof JumiaApiError && err.status === 404) {
        return NextResponse.json(
          { error: `Jumia integration not found: ${integrationId}` },
          { status: 404 }
        );
      }
      throw err;
    }

    const { mappings, error: mappingError } =
      await loadIntegrationScopedMappings({
        supabase,
        merchantId,
        productId,
        shopId: client.shopId,
        marketplaceKey: client.marketplaceKey,
      });
    if (mappingError) {
      logger.error({
        message: 'Failed to load Jumia mappings',
        error: mappingError,
      });
      return NextResponse.json(
        { error: 'Failed to load Jumia mappings' },
        { status: 500 }
      );
    }
    if (mappings.length === 0) {
      return NextResponse.json(
        { error: 'Jumia mapping not found' },
        { status: 404 }
      );
    }
    const readyMappings = mappings.filter(
      (mapping) => mapping.jumia_product_id
    );
    const needsStatusUpdate = Object.hasOwn(overrides, 'is_active');
    const needsPriceUpdate = hasJumiaPriceOverrides(overrides);
    const readiness = getJumiaProductUpdateReadiness(
      mappings,
      needsStatusUpdate,
      needsPriceUpdate
    );
    if (readiness) {
      return NextResponse.json(
        { success: false, feedIds: [], ...readiness },
        { status: 409 }
      );
    }
    const priceOverrideError = getJumiaPriceOverrideError(
      readyMappings,
      overrides
    );
    if (priceOverrideError) {
      return NextResponse.json({ error: priceOverrideError }, { status: 400 });
    }
    let marketplaceCurrency: string | undefined;
    if (needsPriceUpdate) {
      const currencyResult = await loadJumiaMarketplaceCurrency(
        supabase,
        merchantId,
        integrationId
      );
      if (!currencyResult.ok) {
        return NextResponse.json(
          { error: currencyResult.error },
          { status: currencyResult.status }
        );
      }
      marketplaceCurrency = currencyResult.currency;
    }
    // Verify OAuth shop scope before any local mutation or feed.
    const retained = bindRetainedJumiaWebClient(
      client,
      'product-update',
      request.signal
    );
    if (needsStatusUpdate || (needsPriceUpdate && marketplaceCurrency)) {
      const updateScope = await verifyJumiaUpdateOAuthScope(client);
      if (!updateScope.ok) {
        return NextResponse.json(
          {
            success: false,
            feedIds: [],
            errors: [
              updateScope.reason === 'provider_unavailable'
                ? 'Unable to verify the Jumia shop marketplace scope. Try again.'
                : 'Jumia product update cannot target a selected marketplace when the OAuth shop exposes multiple business clients.',
            ],
          },
          { status: 409 }
        );
      }
    }
    const updatedAt = new Date().toISOString();
    // A timestamp alone would let same-tick saves pass the post-feed guard.
    const updateToken = randomUUID();
    const mappingIds = readyMappings.map((mapping) => mapping.id);
    const writeLocalMapping = (acceptedStatusFeedId?: string) =>
      persistJumiaLocalProductUpdate({
        supabase,
        merchantId,
        mappingIds,
        updatedAt,
        isActive: overrides.is_active,
        acceptedStatusFeedId,
      });
    if (!retained) {
      const failure = await writeLocalMapping();
      if (failure) return failure;
    }

    const feedIds: string[] = [];
    const feedErrors: string[] = [];

    if (needsStatusUpdate) {
      await pushStatusUpdates(
        client,
        mappings,
        overrides.is_active ?? true,
        feedIds,
        feedErrors
      );
      if (retained && feedIds[0]) {
        const failure = await writeLocalMapping(feedIds[0]);
        if (failure) return failure;
      }
    }

    let submittedPriceSkus: string[] = [];
    if (needsPriceUpdate && marketplaceCurrency) {
      const pricePush = await pushPriceUpdates(
        client,
        mappings,
        overrides,
        marketplaceCurrency,
        feedIds,
        feedErrors
      );
      submittedPriceSkus = pricePush.submittedSkus;
    }

    // Persist only what Jumia accepted: committing beforehand would leave
    // local prices ahead of the provider when submission fails, while a
    // partial feed must still persist its submitted subset. A post-push
    // persistence failure keeps the accepted feed ids so the caller can
    // reconcile instead of blindly resubmitting.
    const persistResult = await persistSubmittedJumiaPriceUpdate({
      supabase,
      merchantId,
      mappings: readyMappings,
      overrides,
      submittedSkus: submittedPriceSkus,
      updatedAt,
      updateToken,
    });
    if (!persistResult.ok) {
      return NextResponse.json(
        {
          success: false,
          feedIds,
          errors: [...feedErrors, persistResult.error],
        },
        { status: 200 }
      );
    }

    return NextResponse.json({
      success: feedErrors.length === 0,
      feedIds,
      ...(feedErrors.length > 0 && { errors: feedErrors }),
    });
  } catch (error) {
    if (
      error instanceof JumiaRetainedTransportError &&
      error.phase === 'not-sent'
    ) {
      return NextResponse.json(
        { error: 'Jumia product updates are unavailable. Try again later.' },
        { status: error.status }
      );
    }
    logger.error({ message: 'Update Jumia Product Error', error });
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Failed to update Jumia product',
      },
      { status: 500 }
    );
  }
}
