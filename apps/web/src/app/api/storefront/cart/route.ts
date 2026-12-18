import { CART_FULL_SESSION_OPERATIONS } from '@baci/shared/cart';
import type { NextRequest } from 'next/server';
import { applyCartSnapshotCookies } from '@/lib/cart/apply-cart-snapshot-cookies';
import { getCartProofEnvironment } from '@/lib/cart/cart-runtime-env';
import { handleCartCorsPreflight } from '@/lib/cart/edge-cart-cors';
import { finalizeCartCorsResponse } from '@/lib/cart/finalize-cart-cors-response';
import { resolvePreResolutionQuotaCorsOrigin } from '@/lib/cart/pre-resolution-quota-cors-origin';
import { checkAnonymousCartQuota } from '@/lib/cart/quota-identity';
import {
  type CartRequestContextDeps,
  cachedCartMerchantLookups,
  checkCartQuota,
  readCartJsonBody,
  requestUsesDeviceProof,
  resolveCartRequestContext,
} from '@/lib/cart/request-context';
import { createCartQuotaRequestContext } from '@/lib/cart/request-quota-context';
import { cartErrorResponse, cartJsonResponse } from '@/lib/cart/response';
import { createCartScopedClient } from '@/lib/cart/scoped-client';
import { createCartServerTimer } from '@/lib/cart/server-timing';
import { createCart } from '@/lib/cart/service';
import {
  cartSessionCookieMaxAge,
  issueCartSessionProof,
  verifyCartSessionProof,
} from '@/lib/cart/session-proof';
import { resolveVerifiedCartCorsOrigin } from '@/lib/cart/verify-cart-cors-origin';
import { voucherAttachmentsValid } from '@/lib/cart/voucher-attachments';
import { checkCsrfProtection } from '@/lib/csrf';
import { getCurrentSlugForAlias } from '@/lib/slug-alias-cache';
import { createAnonClient } from '@/lib/supabase/anon';
import { createCartRequestSchema } from '@/schemas/cart';
import { readCartSnapshotResponse } from './read-cart';

function buildPostContextDeps(): CartRequestContextDeps {
  const cached = cachedCartMerchantLookups(createAnonClient());
  return {
    merchant: {
      loadMerchantFeatures: cached.features,
      resolveAlias: getCurrentSlugForAlias,
      rpcClient: cached.rpcClient,
    },
    requireScope: 'bootstrap',
    verify: (proof) =>
      verifyCartSessionProof(proof, { environment: getCartProofEnvironment() }),
    wrongScopeError: 'unauthorized',
  };
}

export function OPTIONS(request: NextRequest) {
  const cached = cachedCartMerchantLookups(createAnonClient());
  return handleCartCorsPreflight(request, ['GET', 'POST'], {
    loadMerchantFeatures: cached.features,
    resolveAlias: getCurrentSlugForAlias,
    rpcClient: cached.rpcClient,
  });
}

/**
 * GET /api/storefront/cart
 *
 * Returns the authorized snapshot for a session proof. Preview-safe: creates
 * no cart and mints no session.
 */
export async function GET(request: NextRequest) {
  const timer = createCartServerTimer();
  return timer.apply(await readCartSnapshotResponse(request, timer));
}

/**
 * POST /api/storefront/cart
 *
 * Lazily creates one guest cart for a bootstrap proof and returns the upgraded
 * session proof (body plus merchant-namespaced cookie on same-origin hosts).
 */
export async function POST(request: NextRequest) {
  const preCorsOrigin = resolvePreResolutionQuotaCorsOrigin(
    request,
    '/api/storefront/cart'
  );
  let verifiedCrossOrigin: string | null = null;
  try {
    const csrf = await checkCsrfProtection(request);
    if (!csrf.valid) {
      return finalizeCartCorsResponse(cartErrorResponse('forbidden'), null);
    }

    const context = await resolveCartRequestContext(
      request,
      buildPostContextDeps()
    );
    if (!context.ok) {
      if (context.merchant) {
        const cors = await resolveVerifiedCartCorsOrigin(
          request,
          context.merchant
        );
        if (!cors.allowed) {
          return finalizeCartCorsResponse(cartErrorResponse('forbidden'), null);
        }
        verifiedCrossOrigin = cors.crossOrigin;
      }
      return finalizeCartCorsResponse(
        cartErrorResponse(context.error),
        verifiedCrossOrigin ??
          (context.error === 'temporarily_unavailable' ? preCorsOrigin : null)
      );
    }

    const cors = await resolveVerifiedCartCorsOrigin(request, context.merchant);
    if (!cors.allowed) {
      return finalizeCartCorsResponse(cartErrorResponse('forbidden'), null);
    }
    verifiedCrossOrigin = cors.crossOrigin;

    const rawBody = await readCartJsonBody(request);
    if (!rawBody.ok) {
      return finalizeCartCorsResponse(
        cartErrorResponse('invalid_request'),
        verifiedCrossOrigin
      );
    }
    const parsedBody = createCartRequestSchema.safeParse(rawBody.body);
    if (!parsedBody.success) {
      return finalizeCartCorsResponse(
        cartErrorResponse('invalid_request'),
        verifiedCrossOrigin
      );
    }
    if (!voucherAttachmentsValid(parsedBody.data.lines ?? [])) {
      return finalizeCartCorsResponse(
        cartErrorResponse('invalid_request'),
        verifiedCrossOrigin
      );
    }

    const quotaContext = createCartQuotaRequestContext('required');
    const quota = await checkCartQuota(
      {
        merchantId: context.merchant.id,
        operation: 'create',
        subject: context.principal.principalId,
      },
      quotaContext
    );
    if (!quota.allowed) {
      return finalizeCartCorsResponse(
        cartErrorResponse('quota_exceeded'),
        verifiedCrossOrigin
      );
    }
    const clientQuota = await checkAnonymousCartQuota(
      request,
      {
        merchantId: context.merchant.id,
        operation: 'create',
      },
      quotaContext
    );
    if (!clientQuota.allowed) {
      return finalizeCartCorsResponse(
        cartErrorResponse('quota_exceeded'),
        verifiedCrossOrigin
      );
    }

    const result = await createCart(
      {
        client: createCartScopedClient(context.principal),
        principal: context.principal,
      },
      {
        currency: parsedBody.data.currency,
        lines: parsedBody.data.lines,
        operationId: parsedBody.data.operationId,
      }
    );
    if (!result.ok) {
      return finalizeCartCorsResponse(
        cartErrorResponse(
          result.code,
          result.cart ? { cart: result.cart } : undefined
        ),
        verifiedCrossOrigin
      );
    }
    if (!result.grantId) {
      return finalizeCartCorsResponse(
        cartErrorResponse('temporarily_unavailable'),
        verifiedCrossOrigin
      );
    }

    let proof: string | null = null;
    try {
      proof = issueCartSessionProof(
        {
          allowedOperations: CART_FULL_SESSION_OPERATIONS,
          cartId: result.cart.cartId,
          grantId: result.grantId,
          grantExpiresAt: result.cart.expiresAt,
          merchantId: context.merchant.id,
          principalId: context.principal.principalId,
          scope: 'session',
        },
        { environment: getCartProofEnvironment() }
      );
    } catch (error) {
      console.error('Cart session proof issue failed after create commit', {
        message: error instanceof Error ? error.message : 'unknown',
      });
      return finalizeCartCorsResponse(
        cartErrorResponse('temporarily_unavailable'),
        verifiedCrossOrigin
      );
    }

    const response = cartJsonResponse(
      {
        cart: result.cart,
        operationId: result.operationId,
        ...(proof && requestUsesDeviceProof(request) ? { proof } : {}),
        replayed: result.replayed,
        warnings: result.warnings,
      },
      { status: 201 }
    );
    if (!verifiedCrossOrigin) {
      const cookieMaxAge = cartSessionCookieMaxAge(result.cart.expiresAt);
      applyCartSnapshotCookies(response, {
        merchantId: context.merchant.id,
        cart: result.cart,
        proof,
        cookieMaxAge,
      });
    }
    return finalizeCartCorsResponse(response, verifiedCrossOrigin);
  } catch (error) {
    console.error('Unexpected error in POST /api/storefront/cart:', {
      message: error instanceof Error ? error.message : 'unknown',
    });
    return finalizeCartCorsResponse(
      cartErrorResponse('temporarily_unavailable'),
      verifiedCrossOrigin ?? preCorsOrigin
    );
  }
}
