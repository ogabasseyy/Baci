import { randomUUID } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { requestUsesSharedPlatformHost } from '@/lib/cart/body-proof-host';
import { getCartProofEnvironment } from '@/lib/cart/cart-runtime-env';
import { handleCartCorsPreflight } from '@/lib/cart/edge-cart-cors';
import { finalizeCartCorsResponse } from '@/lib/cart/finalize-cart-cors-response';
import { resolvePreResolutionQuotaCorsOrigin } from '@/lib/cart/pre-resolution-quota-cors-origin';
import {
  cartSessionCookieName,
  readCookieFromRequest,
} from '@/lib/cart/principal';
import {
  CART_BOOTSTRAP_STATE_PRESERVED,
  CART_PROBE_STATE_HEADER,
} from '@/lib/cart/probe-protocol';
import {
  CART_BOOTSTRAP_PRE_RESOLUTION_SCOPE,
  checkAnonymousCartQuota,
} from '@/lib/cart/quota-identity';
import {
  createAnonMerchantFeatureLookup,
  readCartJsonBody,
  resolveCartMerchant,
} from '@/lib/cart/request-context';
import { createCartQuotaRequestContext } from '@/lib/cart/request-quota-context';
import {
  cartErrorResponse,
  cartJsonResponse,
  setCartSessionCookie,
} from '@/lib/cart/response';
import { createCartScopedClient } from '@/lib/cart/scoped-client';
import { getCart } from '@/lib/cart/service';
import {
  CART_BOOTSTRAP_PROOF_TTL_SECONDS,
  CartSessionConfigError,
  issueCartSessionProof,
  verifyCartSessionProof,
} from '@/lib/cart/session-proof';
import { resolveVerifiedCartCorsOrigin } from '@/lib/cart/verify-cart-cors-origin';
import { checkCsrfProtection } from '@/lib/csrf';
import { getCurrentSlugForAlias } from '@/lib/slug-alias-cache';
import { createAnonClient } from '@/lib/supabase/anon';
import { cartBootstrapRequestSchema } from '@/schemas/cart';

/**
 * POST /api/storefront/cart/bootstrap
 *
 * Establishes bounded anonymous retry identity for a guest: a
 * short-lived bootstrap proof for exactly one merchant. Creates no
 * cart, no account and no auth session — the follow-up lazy create
 * consumes the proof exactly once per operation id.
 */
export function OPTIONS(request: NextRequest) {
  const anon = createAnonClient();
  return handleCartCorsPreflight(request, ['POST'], {
    loadMerchantFeatures: createAnonMerchantFeatureLookup(anon),
    resolveAlias: getCurrentSlugForAlias,
    rpcClient: anon,
  });
}

export async function POST(request: NextRequest) {
  const preCorsOrigin = resolvePreResolutionQuotaCorsOrigin(
    request,
    '/api/storefront/cart/bootstrap'
  );
  let verifiedCrossOrigin: string | null = null;
  try {
    const csrf = await checkCsrfProtection(request);
    if (!csrf.valid) {
      return finalizeCartCorsResponse(cartErrorResponse('forbidden'), null);
    }

    // Cheap pre-resolution quota keyed only by the quota client
    // identity (client credential when present, backed by a
    // non-rotatable network bound; else the trusted network
    // identity): unauthenticated callers must not drive merchant
    // resolution DB work unbounded before the merchant-scoped
    // bootstrap budget below can apply.
    const quotaContext = createCartQuotaRequestContext('available');
    const preQuota = await checkAnonymousCartQuota(
      request,
      {
        merchantId: CART_BOOTSTRAP_PRE_RESOLUTION_SCOPE,
        operation: 'bootstrap',
      },
      quotaContext
    );
    if (!preQuota.allowed) {
      return finalizeCartCorsResponse(
        cartErrorResponse('quota_exceeded'),
        preCorsOrigin
      );
    }

    const rawBody = await readCartJsonBody(request);
    if (!rawBody.ok) {
      return finalizeCartCorsResponse(
        cartErrorResponse('invalid_request'),
        preCorsOrigin
      );
    }
    const parsedBody = cartBootstrapRequestSchema.safeParse(rawBody.body);
    if (!parsedBody.success) {
      return finalizeCartCorsResponse(
        cartErrorResponse('invalid_request'),
        preCorsOrigin
      );
    }

    const merchant = await resolveCartMerchant(request, {
      bodyHint: parsedBody.data.merchantSlug ?? null,
      resolveAlias: getCurrentSlugForAlias,
      rpcClient: createAnonClient(),
      loadMerchantFeatures: createAnonMerchantFeatureLookup(createAnonClient()),
    });
    if (!merchant.ok) {
      return finalizeCartCorsResponse(
        cartErrorResponse(merchant.error),
        merchant.error === 'temporarily_unavailable' ? preCorsOrigin : null
      );
    }

    const cors = await resolveVerifiedCartCorsOrigin(
      request,
      merchant.merchant
    );
    if (!cors.allowed) {
      return finalizeCartCorsResponse(cartErrorResponse('forbidden'), null);
    }
    verifiedCrossOrigin = cors.crossOrigin;

    const quota = await checkAnonymousCartQuota(
      request,
      {
        merchantId: merchant.merchant.id,
        operation: 'bootstrap',
      },
      quotaContext
    );
    if (!quota.allowed) {
      return finalizeCartCorsResponse(
        cartErrorResponse('quota_exceeded'),
        verifiedCrossOrigin
      );
    }

    let proof: string;
    try {
      proof = issueCartSessionProof(
        {
          cartId: null,
          grantId: null,
          merchantId: merchant.merchant.id,
          principalId: randomUUID(),
          scope: 'bootstrap',
        },
        { environment: getCartProofEnvironment() }
      );
    } catch (error) {
      if (error instanceof CartSessionConfigError) {
        return finalizeCartCorsResponse(
          cartErrorResponse('temporarily_unavailable'),
          verifiedCrossOrigin
        );
      }
      throw error;
    }

    const response = cartJsonResponse(
      {
        expiresAt: new Date(
          Date.now() + CART_BOOTSTRAP_PROOF_TTL_SECONDS * 1000
        ).toISOString(),
        merchant: {
          id: merchant.merchant.id,
          slug: merchant.merchant.slug,
        },
        // The proof leaves in the body only on shared platform hosts
        // (the native/programmatic surface, which cannot rely on
        // cookies). Storefront-host web callers receive it exclusively
        // via the httpOnly cookie below, so response-reading script
        // cannot lift a replayable credential and upgrade it into a
        // session proof through the create route.
        ...(requestUsesSharedPlatformHost(request) ? { proof } : {}),
      },
      { status: 201 }
    );
    // Never downgrade a live session cookie to a cart-less bootstrap
    // proof: a stale tab re-provisioning would make the shopper's live
    // cart look lost in this browser.
    const existingProof = readCookieFromRequest(
      request,
      cartSessionCookieName(merchant.merchant.id)
    );
    let hasLiveSessionCookie = false;
    if (existingProof) {
      const verified = verifyCartSessionProof(existingProof, {
        environment: getCartProofEnvironment(),
      });
      hasLiveSessionCookie =
        verified.ok &&
        verified.session.merchantId === merchant.merchant.id &&
        verified.session.cartId !== null;
      if (hasLiveSessionCookie && verified.ok) {
        // Preserve a usable live cart, but let a completed/retired cart
        // relinquish its cookie so subsequent writes can start afresh.
        try {
          const principal = { ...verified.session, scope: 'session' as const };
          const current = await getCart({
            principal,
            client: createCartScopedClient(principal),
          });
          if (current.ok)
            hasLiveSessionCookie =
              current.cart.state === 'active' ||
              current.cart.state === 'checkout';
          else if (
            current.code === 'expired' ||
            current.code === 'not_found' ||
            // A revoked grant reads as unauthorized forever; keeping
            // the flag would strand the shopper on the dead proof
            // until it expires instead of installing the fresh one.
            current.code === 'unauthorized'
          )
            hasLiveSessionCookie = false;
        } catch {
          /* An indeterminate read must not discard a potentially live cart. */
        }
      }
    }
    // The browser cannot inspect the HttpOnly cookie. Tell it to read the
    // preserved session through the authenticated snapshot route before writing.
    if (
      hasLiveSessionCookie &&
      !verifiedCrossOrigin &&
      !requestUsesSharedPlatformHost(request)
    ) {
      response.headers.set(
        CART_PROBE_STATE_HEADER,
        CART_BOOTSTRAP_STATE_PRESERVED
      );
    }
    if (!hasLiveSessionCookie && !verifiedCrossOrigin) {
      setCartSessionCookie(
        response,
        merchant.merchant.id,
        proof,
        CART_BOOTSTRAP_PROOF_TTL_SECONDS
      );
    }
    return finalizeCartCorsResponse(response, verifiedCrossOrigin);
  } catch (error) {
    console.error('Unexpected error in POST /api/storefront/cart/bootstrap:', {
      message: error instanceof Error ? error.message : 'unknown',
    });
    return finalizeCartCorsResponse(
      cartErrorResponse('temporarily_unavailable'),
      verifiedCrossOrigin ?? preCorsOrigin
    );
  }
}
