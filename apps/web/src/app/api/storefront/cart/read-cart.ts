import type { NextRequest } from 'next/server';
import { applyCartSnapshotCookies } from '@/lib/cart/apply-cart-snapshot-cookies';
import { getCartProofEnvironment } from '@/lib/cart/cart-runtime-env';
import { finalizeCartCorsResponse } from '@/lib/cart/finalize-cart-cors-response';
import { upgradeLegacySessionPrincipal } from '@/lib/cart/grant-operations';
import { resolvePreResolutionQuotaCorsOrigin } from '@/lib/cart/pre-resolution-quota-cors-origin';
import {
  CART_PROBE_REQUEST_HEADER,
  CART_PROBE_STATE_BOOTSTRAP,
  CART_PROBE_VERSION_V1,
  CART_PROBE_VERSION_V2,
} from '@/lib/cart/probe-protocol';
import {
  type CartRequestContextDeps,
  cachedCartMerchantLookups,
  checkCartQuota,
  requestUsesDeviceProof,
  resolveCartRequestContext,
} from '@/lib/cart/request-context';
import {
  cartErrorResponse,
  cartJsonResponse,
  emptyCartProbeResponse,
} from '@/lib/cart/response';
import { createCartScopedClient } from '@/lib/cart/scoped-client';
import type { CartServerTimer } from '@/lib/cart/server-timing';
import { getCart } from '@/lib/cart/service';
import {
  cartSessionCookieMaxAge,
  issueCartSessionProof,
  verifyCartSessionProof,
} from '@/lib/cart/session-proof';
import { resolveVerifiedCartCorsOrigin } from '@/lib/cart/verify-cart-cors-origin';
import { getCurrentSlugForAlias } from '@/lib/slug-alias-cache';
import { createAnonClient } from '@/lib/supabase/anon';

function buildCartRouteContextDeps(
  _request: Request,
  requireScope: CartRequestContextDeps['requireScope'],
  wrongScopeError: CartRequestContextDeps['wrongScopeError'],
  timer?: CartServerTimer
): CartRequestContextDeps {
  const cached = cachedCartMerchantLookups(createAnonClient());
  return {
    merchant: {
      resolveAlias: getCurrentSlugForAlias,
      rpcClient: cached.rpcClient,
      loadMerchantFeatures: timer
        ? (id) => timer.measure('auth-features', () => cached.features(id))
        : cached.features,
    },
    requireScope,
    verify: (proof) =>
      verifyCartSessionProof(proof, { environment: getCartProofEnvironment() }),
    wrongScopeError,
  };
}

export async function readCartSnapshotResponse(
  request: NextRequest,
  timer: CartServerTimer
) {
  const preCorsOrigin = resolvePreResolutionQuotaCorsOrigin(
    request,
    '/api/storefront/cart'
  );
  let verifiedCrossOrigin: string | null = null;
  try {
    const deps = buildCartRouteContextDeps(
      request,
      'session',
      'not_found',
      timer
    );
    const context = await timer.measure('auth', () =>
      resolveCartRequestContext(request, deps)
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
      const probeVersion = request.headers
        .get(CART_PROBE_REQUEST_HEADER)
        ?.trim();
      if (
        context.error === 'missing_proof' &&
        (probeVersion === CART_PROBE_VERSION_V1 ||
          probeVersion === CART_PROBE_VERSION_V2)
      ) {
        return finalizeCartCorsResponse(
          emptyCartProbeResponse(),
          verifiedCrossOrigin
        );
      }
      if (
        context.error === 'not_found' &&
        probeVersion === CART_PROBE_VERSION_V2
      ) {
        return finalizeCartCorsResponse(
          emptyCartProbeResponse(CART_PROBE_STATE_BOOTSTRAP),
          verifiedCrossOrigin
        );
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

    const quota = await timer.measure('quota', () =>
      checkCartQuota({
        merchantId: context.merchant.id,
        operation: 'snapshot',
        subject: context.principal.principalId,
      })
    );
    if (!quota.allowed) {
      return finalizeCartCorsResponse(
        cartErrorResponse('quota_exceeded'),
        verifiedCrossOrigin
      );
    }

    const client = createCartScopedClient(context.principal);
    const result = await timer.measure('cart', () =>
      getCart({ client, principal: context.principal })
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
    let proof: string | null = null;
    const upgraded = await timer.measure('grant', () =>
      upgradeLegacySessionPrincipal(client, context.principal).catch(() => null)
    );
    if (upgraded && upgraded !== context.principal) {
      try {
        proof = issueCartSessionProof(
          {
            allowedOperations: upgraded.allowedOperations,
            cartId: upgraded.cartId,
            grantId: upgraded.grantId,
            grantExpiresAt:
              upgraded.liveGrantExpiresAt ?? result.cart.expiresAt,
            merchantId: context.merchant.id,
            principalId: upgraded.principalId,
            scope: 'session',
          },
          { environment: getCartProofEnvironment() }
        );
      } catch (error) {
        console.error('Legacy cart session proof upgrade failed', {
          message: error instanceof Error ? error.message : 'unknown',
        });
      }
    }
    const response = cartJsonResponse({
      cart: result.cart,
      ...(proof && requestUsesDeviceProof(request) ? { proof } : {}),
      warnings: result.warnings,
    });
    if (!verifiedCrossOrigin) {
      const cookieExpiry =
        upgraded?.liveGrantExpiresAt &&
        Date.parse(upgraded.liveGrantExpiresAt) <
          Date.parse(result.cart.expiresAt)
          ? upgraded.liveGrantExpiresAt
          : result.cart.expiresAt;
      const cookieMaxAge = cartSessionCookieMaxAge(cookieExpiry);
      applyCartSnapshotCookies(response, {
        merchantId: context.merchant.id,
        cart: result.cart,
        proof,
        cookieMaxAge,
      });
    }
    return finalizeCartCorsResponse(response, verifiedCrossOrigin);
  } catch (error) {
    console.error('Unexpected error in GET /api/storefront/cart:', {
      message: error instanceof Error ? error.message : 'unknown',
    });
    return finalizeCartCorsResponse(
      cartErrorResponse('temporarily_unavailable'),
      verifiedCrossOrigin ?? preCorsOrigin
    );
  }
}
