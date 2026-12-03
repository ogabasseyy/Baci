import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticateApiRequest } from '@/lib/api-auth';
import { getCartProofEnvironment } from '@/lib/cart/cart-runtime-env';
import { checkoutRecoveryAudience } from '@/lib/cart/checkout-recovery-proof';
import { prepareCartCheckout } from '@/lib/cart/checkout-transition';
import { upgradeLegacySessionPrincipal } from '@/lib/cart/grant-operations';
import {
  checkCartQuota,
  createAnonMerchantFeatureLookup,
  readCartJsonBody,
  requestUsesDeviceProof,
  resolveCartRequestContext,
} from '@/lib/cart/request-context';
import {
  cartErrorResponse,
  cartJsonResponse,
  setCartSessionCookie,
  setCheckoutReconciliationCookie,
  setCheckoutRecoveryCookie,
} from '@/lib/cart/response';
import { createCartScopedClient } from '@/lib/cart/scoped-client';
import {
  CART_REVOCATION_GRACE_SECONDS,
  cartSessionCookieMaxAge,
  issueCartSessionProof,
  verifyCartSessionProof,
} from '@/lib/cart/session-proof';
import { checkCsrfProtection } from '@/lib/csrf';
import { getCurrentSlugForAlias } from '@/lib/slug-alias-cache';
import { createAnonClient } from '@/lib/supabase/anon';
import { sharedCartPrepareRequestSchema } from '@/schemas/cart';

/**
 * POST /api/storefront/cart/checkout
 *
 * Reviews the current authoritative cart for checkout: validated lines,
 * estimates and one active session reference. Never submits an order or
 * starts payment. Version drift fails with the live version so the
 * client reconciles instead of submitting stale lines.
 */
export async function POST(request: NextRequest) {
  try {
    const csrf = await checkCsrfProtection(request);
    if (!csrf.valid) {
      return cartErrorResponse('forbidden');
    }

    // Authenticate before reading the body: protected-route work and
    // response selection must not be driven by unauthenticated payloads.
    const context = await resolveCartRequestContext(request, {
      merchant: {
        resolveAlias: getCurrentSlugForAlias,
        rpcClient: createAnonClient(),
        loadMerchantFeatures: createAnonMerchantFeatureLookup(
          createAnonClient()
        ),
      },
      requireScope: 'session',
      verify: (proof) =>
        verifyCartSessionProof(proof, {
          environment: getCartProofEnvironment(),
        }),
      wrongScopeError: 'not_found',
    });
    if (!context.ok) {
      return cartErrorResponse(context.error);
    }

    const rawBody = await readCartJsonBody(request);
    if (!rawBody.ok) {
      return cartErrorResponse('invalid_request');
    }
    const parsedBody = sharedCartPrepareRequestSchema.safeParse(rawBody.body);
    if (!parsedBody.success) {
      return cartErrorResponse('invalid_request');
    }

    // Browser checkouts can request recovery authority after a
    // lost order response. Bind that authority to the server-verified
    // customer session as well as the reviewed cart and checkout.
    let recoveryUserId: string | null | undefined;
    if (
      (parsedBody.data.recoveryForRedvault ||
        parsedBody.data.recoveryForBankTransfer) &&
      !requestUsesDeviceProof(request)
    ) {
      const auth = await authenticateApiRequest(request, {
        requireVerifiedGuest: true,
      });
      if (
        (auth.error && auth.error !== 'Not authenticated') ||
        (auth.user && !z.uuid().safeParse(auth.user.id).success)
      ) {
        return cartErrorResponse('temporarily_unavailable');
      }
      recoveryUserId = auth.user?.id ?? null;
    }

    const quota = await checkCartQuota({
      merchantId: context.merchant.id,
      operation: 'checkout_prepare',
      subject: context.principal.principalId,
    });
    if (!quota.allowed) {
      return cartErrorResponse('quota_exceeded');
    }

    const client = createCartScopedClient(context.principal);
    const principal = await upgradeLegacySessionPrincipal(
      client,
      context.principal
    );
    if (!principal) {
      return cartErrorResponse('temporarily_unavailable');
    }

    const result = await prepareCartCheckout(
      {
        client,
        principal,
      },
      {
        cartId: parsedBody.data.cartId,
        expectedVersion: parsedBody.data.expectedVersion,
        operationId: parsedBody.data.operationId,
        ...(parsedBody.data.selectedLineIds
          ? { selectedLineIds: parsedBody.data.selectedLineIds }
          : {}),
      }
    );
    if (!result.ok) {
      return cartErrorResponse(
        result.code,
        result.currentVersion === null
          ? undefined
          : { currentVersion: result.currentVersion }
      );
    }
    // Renew the session proof bound to the prepared session's actual
    // expiry, but never shorten the credential the shopper already
    // holds: a longer-lived incoming proof stays authoritative so an
    // abandoned checkout does not strand a still-active cart. The
    // renewal is still capped at the live grant expiry returned by the
    // prepare RPC (which extends the grant to cover the session, up to
    // the absolute cart lifetime), so a proof never outlives the grant
    // it authenticates.
    const desiredProofExpiry =
      Date.parse(result.sessionExpiresAt) > Date.parse(principal.expiresAt)
        ? result.sessionExpiresAt
        : context.principal.expiresAt;
    const proofExpiresAt =
      Date.parse(result.grantExpiresAt) < Date.parse(desiredProofExpiry)
        ? result.grantExpiresAt
        : desiredProofExpiry;
    let proof: string;
    try {
      proof = issueCartSessionProof(
        {
          allowedOperations: principal.allowedOperations,
          cartId: principal.cartId,
          grantId: principal.grantId,
          grantExpiresAt: proofExpiresAt,
          merchantId: context.merchant.id,
          principalId: principal.principalId,
          scope: 'session',
        },
        { environment: getCartProofEnvironment() }
      );
    } catch (error) {
      // Preparation is idempotent on operationId, so fail retryably:
      // reporting success without the renewed proof would strand the
      // shopper once the incoming proof expires, while a replay can
      // mint the proof against the already-committed session.
      console.error('Cart session proof reissue failed after prepare', {
        message: error instanceof Error ? error.message : 'unknown',
      });
      return cartErrorResponse('temporarily_unavailable');
    }
    let recoveryProof: string | undefined;
    let recoveryMaxAge = 0;
    if (recoveryUserId !== undefined) {
      try {
        const expiry = Math.min(
          Date.parse(result.sessionExpiresAt),
          Date.parse(result.grantExpiresAt)
        );
        if (
          !Number.isFinite(expiry) ||
          expiry <= Date.now() ||
          result.snapshot.cartId !== principal.cartId ||
          result.snapshot.merchantId !== context.merchant.id ||
          !z.uuid().safeParse(result.snapshot.checkoutSessionId).success
        ) {
          return cartErrorResponse('temporarily_unavailable');
        }
        const expiryIso = new Date(expiry).toISOString();
        recoveryProof = issueCartSessionProof(
          {
            allowedOperations: principal.allowedOperations,
            cartId: principal.cartId,
            grantId: principal.grantId,
            grantExpiresAt: expiryIso,
            merchantId: context.merchant.id,
            principalId: principal.principalId,
            scope: 'session',
          },
          {
            environment: getCartProofEnvironment(),
            audience: checkoutRecoveryAudience(
              result.snapshot.checkoutSessionId,
              recoveryUserId
            ),
          }
        );
        recoveryMaxAge = cartSessionCookieMaxAge(expiryIso);
        if (recoveryMaxAge <= 0)
          return cartErrorResponse('temporarily_unavailable');
      } catch {
        return cartErrorResponse('temporarily_unavailable');
      }
    }
    const response = cartJsonResponse({
      ...(requestUsesDeviceProof(request) ? { proof } : {}),
      replayed: result.replayed,
      sessionReused: result.sessionReused,
      snapshot: result.snapshot,
      sessionExpiresAt: result.sessionExpiresAt,
      databaseNow: result.databaseNow,
    });
    const cookieMaxAge = cartSessionCookieMaxAge(proofExpiresAt);
    if (proof && cookieMaxAge > 0) {
      setCartSessionCookie(response, context.merchant.id, proof, cookieMaxAge);
    }
    if (recoveryProof) {
      setCheckoutRecoveryCookie(
        response,
        context.merchant.id,
        recoveryProof,
        recoveryMaxAge
      );
      setCheckoutReconciliationCookie(
        response,
        context.merchant.id,
        recoveryProof,
        recoveryMaxAge + CART_REVOCATION_GRACE_SECONDS
      );
    }
    return response;
  } catch (error) {
    console.error('Unexpected error in POST /api/storefront/cart/checkout:', {
      message: error instanceof Error ? error.message : 'unknown',
    });
    return cartErrorResponse('temporarily_unavailable');
  }
}
