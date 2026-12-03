import type { NextRequest } from 'next/server';
import { classifyCartRequestOrigin } from '@/lib/cart/edge-cart-cors-origin';
import { finalizeCartCorsResponse } from '@/lib/cart/finalize-cart-cors-response';
import { rpcHandoffMerchantId, rpcPreviewHandoff } from '@/lib/cart/handoff';
import { isMcpWebsiteHandoff } from '@/lib/cart/mcp-handoff-preview';
import { resolvePreResolutionQuotaCorsOrigin } from '@/lib/cart/pre-resolution-quota-cors-origin';
import {
  CART_HANDOFF_PREVIEW_SCOPE,
  checkAnonymousCartQuota,
} from '@/lib/cart/quota-identity';
import {
  createAnonMerchantFeatureLookup,
  resolveCartMerchant,
} from '@/lib/cart/request-context';
import { createCartQuotaRequestContext } from '@/lib/cart/request-quota-context';
import { cartErrorResponse, cartJsonResponse } from '@/lib/cart/response';
import { createCartPreviewClient } from '@/lib/cart/scoped-client';
import { resolveVerifiedCartCorsOrigin } from '@/lib/cart/verify-cart-cors-origin';
import { getCurrentSlugForAlias } from '@/lib/slug-alias-cache';
import { createAnonClient } from '@/lib/supabase/anon';
import {
  cartHandoffPairingTokenSchema,
  cartHandoffPreviewQuerySchema,
} from '@/schemas/cart';

export async function previewCartHandoffResponse(request: NextRequest) {
  const preCorsOrigin = resolvePreResolutionQuotaCorsOrigin(
    request,
    '/api/storefront/cart/handoff'
  );
  let verifiedCrossOrigin: string | null = null;
  try {
    const originInfo = classifyCartRequestOrigin(request);
    if (originInfo.kind === 'invalid') {
      return finalizeCartCorsResponse(cartErrorResponse('forbidden'), null);
    }

    const parsedQuery = cartHandoffPreviewQuerySchema.safeParse({
      handoff_id: request.nextUrl.searchParams.get('handoff_id'),
    });
    if (!parsedQuery.success) {
      return finalizeCartCorsResponse(
        cartErrorResponse('invalid_request'),
        preCorsOrigin
      );
    }
    const handoffId = parsedQuery.data.handoff_id;

    const quotaContext = createCartQuotaRequestContext('required');
    const preQuota = await checkAnonymousCartQuota(
      request,
      {
        merchantId: CART_HANDOFF_PREVIEW_SCOPE,
        operation: 'handoff_preview',
      },
      quotaContext
    );
    if (!preQuota.allowed) {
      return finalizeCartCorsResponse(
        cartErrorResponse('quota_exceeded'),
        preCorsOrigin
      );
    }

    // The pairing secret travels in a dedicated header, never in the URL:
    // application logging must never record request headers for this route
    // (and proxy/APM pipelines must redact x-handoff-token like an
    // Authorization header) so the secret stays out of telemetry.
    // Non-browser requests with no Origin header remain token-gated solely
    // by the handoff id/token pair via rpcHandoffMerchantId.
    const parsedToken = cartHandoffPairingTokenSchema.safeParse(
      request.headers.get('x-handoff-token')
    );
    if (!parsedToken.success) {
      return finalizeCartCorsResponse(
        cartErrorResponse('not_found'),
        preCorsOrigin
      );
    }
    const handoffToken = parsedToken.data;

    const previewClient = createCartPreviewClient(handoffId);
    const merchantId = await rpcHandoffMerchantId(
      previewClient,
      handoffId,
      handoffToken
    );
    if (!merchantId) {
      return finalizeCartCorsResponse(cartErrorResponse('not_found'), null);
    }

    if (originInfo.kind === 'cross-origin') {
      const resolvedMerchant = await resolveCartMerchant(request, {
        loadMerchantFeatures: createAnonMerchantFeatureLookup(
          createAnonClient()
        ),
        resolveAlias: getCurrentSlugForAlias,
        rpcClient: createAnonClient(),
      });
      if (!resolvedMerchant.ok) {
        const isUnavailable =
          resolvedMerchant.error === 'temporarily_unavailable';
        return finalizeCartCorsResponse(
          cartErrorResponse(
            isUnavailable ? 'temporarily_unavailable' : 'forbidden'
          ),
          isUnavailable ? preCorsOrigin : null
        );
      }
      if (resolvedMerchant.merchant.id !== merchantId) {
        return finalizeCartCorsResponse(cartErrorResponse('forbidden'), null);
      }
      const cors = await resolveVerifiedCartCorsOrigin(
        request,
        resolvedMerchant.merchant
      );
      if (!cors.allowed) {
        return finalizeCartCorsResponse(cartErrorResponse('forbidden'), null);
      }
      verifiedCrossOrigin = cors.crossOrigin;
    }

    const quota = await checkAnonymousCartQuota(
      request,
      {
        merchantId,
        operation: 'handoff_preview',
      },
      quotaContext
    );
    if (!quota.allowed) {
      return finalizeCartCorsResponse(
        cartErrorResponse('quota_exceeded'),
        verifiedCrossOrigin
      );
    }

    const preview = await rpcPreviewHandoff(
      previewClient,
      handoffId,
      handoffToken
    );
    if (!preview.ok) {
      return finalizeCartCorsResponse(
        cartErrorResponse(preview.code),
        verifiedCrossOrigin
      );
    }

    return finalizeCartCorsResponse(
      cartJsonResponse({
        ...(isMcpWebsiteHandoff(handoffToken) ? { importMcp: true } : {}),
        expiresAt: preview.expiresAt,
        merchant: preview.merchant,
        snapshot: preview.snapshot,
        status: preview.status,
        warnings: preview.warnings,
      }),
      verifiedCrossOrigin
    );
  } catch {
    console.error('Unexpected error in GET /api/storefront/cart/handoff');
    return finalizeCartCorsResponse(
      cartErrorResponse('temporarily_unavailable'),
      verifiedCrossOrigin ?? preCorsOrigin
    );
  }
}
