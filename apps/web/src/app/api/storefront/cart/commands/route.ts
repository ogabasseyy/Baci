import type { NextRequest } from 'next/server';
import { applyCartSnapshotCookies } from '@/lib/cart/apply-cart-snapshot-cookies';
import { getCartProofEnvironment } from '@/lib/cart/cart-runtime-env';
import { handleCartCorsPreflight } from '@/lib/cart/edge-cart-cors';
import { finalizeCartCorsResponse } from '@/lib/cart/finalize-cart-cors-response';
import {
  loadLiveGrantOperations,
  upgradeLegacySessionPrincipal,
} from '@/lib/cart/grant-operations';
import { resolvePreResolutionQuotaCorsOrigin } from '@/lib/cart/pre-resolution-quota-cors-origin';
import {
  cachedCartMerchantLookups,
  checkCartQuota,
  readCartJsonBody,
  requestUsesDeviceProof,
  resolveCartRequestContext,
} from '@/lib/cart/request-context';
import { cartErrorResponse, cartJsonResponse } from '@/lib/cart/response';
import { createCartScopedClient } from '@/lib/cart/scoped-client';
import {
  type CartServerTimer,
  createCartServerTimer,
} from '@/lib/cart/server-timing';
import { mutateCart } from '@/lib/cart/service';
import {
  cartSessionCookieMaxAge,
  issueCartSessionProof,
  verifyCartSessionProof,
} from '@/lib/cart/session-proof';
import { resolveVerifiedCartCorsOrigin } from '@/lib/cart/verify-cart-cors-origin';
import {
  commandVoucherLines,
  voucherAttachmentsValid,
} from '@/lib/cart/voucher-attachments';
import { checkCsrfProtection } from '@/lib/csrf';
import { getCurrentSlugForAlias } from '@/lib/slug-alias-cache';
import { createAnonClient } from '@/lib/supabase/anon';
import { sharedCartMutationRequestSchema } from '@/schemas/cart';

export function OPTIONS(request: NextRequest) {
  const cached = cachedCartMerchantLookups(createAnonClient());
  return handleCartCorsPreflight(request, ['POST'], {
    loadMerchantFeatures: cached.features,
    resolveAlias: getCurrentSlugForAlias,
    rpcClient: cached.rpcClient,
  });
}

/**
 * POST /api/storefront/cart/commands
 *
 * Applies one versioned, idempotent command for a session proof.
 * Stale versions fail with the current cart so the client reconciles
 * instead of overwriting newer state; operation-id retries converge.
 */
export async function POST(request: NextRequest) {
  const timer = createCartServerTimer();
  return timer.apply(await applyCommand(request, timer));
}

async function applyCommand(
  request: NextRequest,
  timer: CartServerTimer
): Promise<Response> {
  const preCorsOrigin = resolvePreResolutionQuotaCorsOrigin(
    request,
    '/api/storefront/cart/commands'
  );
  let verifiedCrossOrigin: string | null = null;
  try {
    const csrf = await timer.measure('csrf', () =>
      checkCsrfProtection(request)
    );
    if (!csrf.valid) {
      return finalizeCartCorsResponse(cartErrorResponse('forbidden'), null);
    }

    const cached = cachedCartMerchantLookups(createAnonClient());
    const context = await timer.measure('auth', () =>
      resolveCartRequestContext(request, {
        merchant: {
          resolveAlias: getCurrentSlugForAlias,
          rpcClient: cached.rpcClient,
          loadMerchantFeatures: (id) =>
            timer.measure('auth-features', () => cached.features(id)),
        },
        requireScope: 'session',
        verify: (proof) =>
          verifyCartSessionProof(proof, {
            environment: getCartProofEnvironment(),
          }),
        wrongScopeError: 'not_found',
      })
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
    const parsedBody = sharedCartMutationRequestSchema.safeParse(rawBody.body);
    if (!parsedBody.success) {
      return finalizeCartCorsResponse(
        cartErrorResponse('invalid_request'),
        verifiedCrossOrigin
      );
    }
    if (
      !voucherAttachmentsValid(commandVoucherLines(parsedBody.data.command))
    ) {
      return finalizeCartCorsResponse(
        cartErrorResponse('invalid_request'),
        verifiedCrossOrigin
      );
    }

    const quota = await timer.measure('quota', () =>
      checkCartQuota({
        merchantId: context.merchant.id,
        operation: 'commands',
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
    const principal = await timer.measure('grant', () =>
      upgradeLegacySessionPrincipal(client, context.principal)
    );
    if (!principal) {
      return finalizeCartCorsResponse(
        cartErrorResponse('temporarily_unavailable'),
        verifiedCrossOrigin
      );
    }

    const result = await timer.measure('cart', () =>
      mutateCart(
        {
          client,
          principal,
        },
        {
          command: parsedBody.data.command,
          expectedVersion: parsedBody.data.expectedVersion,
          operationId: parsedBody.data.operationId,
        }
      )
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

    const liveGrant = await timer.measure('renew', () =>
      loadLiveGrantOperations(client, principal).catch(() => null)
    );
    const proofGrantExpiry = liveGrant
      ? Date.parse(liveGrant.grantExpiresAt) < Date.parse(result.cart.expiresAt)
        ? liveGrant.grantExpiresAt
        : result.cart.expiresAt
      : principal.expiresAt;
    let proof: string | null = null;
    try {
      if (!liveGrant) {
        throw new Error('live grant unavailable');
      }
      proof = issueCartSessionProof(
        {
          allowedOperations: liveGrant.allowedOperations,
          cartId: principal.cartId,
          grantId: principal.grantId,
          grantExpiresAt: proofGrantExpiry,
          merchantId: context.merchant.id,
          principalId: principal.principalId,
          scope: 'session',
        },
        { environment: getCartProofEnvironment() }
      );
    } catch (error) {
      console.error('Cart session proof reissue failed after commit', {
        message: error instanceof Error ? error.message : 'unknown',
      });
    }
    const response = cartJsonResponse({
      ...(proof && requestUsesDeviceProof(request) ? { proof } : {}),
      cart: result.cart,
      operationId: result.operationId,
      replayed: result.replayed,
      warnings: result.warnings,
    });
    if (!verifiedCrossOrigin) {
      const cookieExpiry =
        Date.parse(proofGrantExpiry) < Date.parse(result.cart.expiresAt)
          ? proofGrantExpiry
          : result.cart.expiresAt;
      const maxAge = cartSessionCookieMaxAge(cookieExpiry);
      applyCartSnapshotCookies(response, {
        merchantId: context.merchant.id,
        cart: result.cart,
        proof,
        cookieMaxAge: maxAge,
      });
    }
    return finalizeCartCorsResponse(response, verifiedCrossOrigin);
  } catch (error) {
    console.error('Unexpected error in POST /api/storefront/cart/commands:', {
      message: error instanceof Error ? error.message : 'unknown',
    });
    return finalizeCartCorsResponse(
      cartErrorResponse('temporarily_unavailable'),
      verifiedCrossOrigin ?? preCorsOrigin
    );
  }
}
