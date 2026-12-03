import type { CartErrorCode } from '@baci/shared/cart';

import { fetchWithCsrf } from '@/lib/api-client';
import type { CartCheckoutLine } from '@/lib/cart/checkout-snapshot';
import { parseSnapshot } from '@/lib/cart/checkout-snapshot';
import { runBoundedCartSessionWrite } from './cart-session-write-fence';
import type { CartItem } from './cart-types';
import { cartClientCredentialHeaders } from './client-credential';
import { cartRoute, failureOf, readBody } from './shared-cart-client';
import {
  ensureCartDeviceRevocationCleared,
  isCartDeviceRevocationPending,
} from './shared-cart-session-revoke-client';

export interface SharedCartCheckoutReview {
  checkoutSessionId: string;
  generation: number;
  cartVersion: number;
  cartId: string;
  merchantId: string;
  subtotalMinor: number;
  currency: string;
  unavailableCount: number;
  lines: CartCheckoutLine[];
}

/**
 * Rebuilds order inputs from the authoritative review: product shells
 * (name, image) stay local, while identity, quantity, price, negotiation
 * and assurance come from the reviewed lines. Returns null when a
 * reviewed line has no display shell, which means the display cart is
 * stale and must refresh instead of submitting.
 */
export function reviewedCheckoutItems(
  display: readonly (CartItem & { serverLineId?: string | null })[],
  review: SharedCartCheckoutReview
): CartItem[] | null {
  if (display.length !== review.lines.length) return null;
  if (display.some((item) => !item.serverLineId)) return null;
  const items: CartItem[] = [];
  for (const line of review.lines) {
    const shell = display.find((item) => item.serverLineId === line.id);
    if (!shell) return null;
    items.push({
      ...shell,
      condition: (line.condition as CartItem['condition']) ?? shell.condition,
      hasAssurance: line.hasAssurance,
      assuranceRate: line.assuranceRate ?? shell.assuranceRate,
      negotiatedPrice:
        line.negotiationStatus === 'accepted' &&
        !line.negotiationInvalidated &&
        line.negotiatedUnitPriceMinor !== null
          ? line.negotiatedUnitPriceMinor / 100
          : undefined,
      negotiationStatus:
        !line.negotiationInvalidated &&
        (line.negotiationStatus === 'accepted' ||
          line.negotiationStatus === 'pending' ||
          line.negotiationStatus === 'rejected')
          ? line.negotiationStatus
          : undefined,
      price: line.validatedUnitPriceMinor / 100,
      quantity: line.quantity,
      // Voucher credentials come exclusively from the reviewed pair:
      // restoring a stale shell credential after the server dropped
      // the award would submit an unverified voucher.
      quizAwardId:
        line.voucherToken && line.voucherAwardId
          ? line.voucherAwardId
          : undefined,
      quizVoucherToken:
        line.voucherToken && line.voucherAwardId
          ? line.voucherToken
          : undefined,
      variantAttributes: { ...line.options },
      variantId: line.variantId ?? shell.variantId,
    });
  }
  return items;
}

export type PrepareSharedCartCheckoutResult =
  | {
      ok: true;
      review: SharedCartCheckoutReview;
      sessionExpiresAtMonotonicMs: number;
      sessionExpiresAtEpochMs: number;
      replayed: boolean;
      sessionReused: boolean;
    }
  | {
      ok: false;
      code: CartErrorCode;
      retryable: boolean;
      currentVersion: number | null;
    };

type SharedCartCheckoutInput = {
  cartId: string;
  expectedVersion: number;
  operationId: string;
  recoveryForRedvault?: boolean;
  selectedLineIds?: string[];
};

export function reviewOf(value: unknown): SharedCartCheckoutReview | null {
  const snapshot = parseSnapshot(value);
  if (!snapshot) return null;
  return {
    cartId: snapshot.cartId,
    cartVersion: snapshot.cartVersion,
    checkoutSessionId: snapshot.checkoutSessionId,
    currency: snapshot.estimates.currency,
    generation: snapshot.generation,
    lines: snapshot.lines,
    merchantId: snapshot.merchantId,
    subtotalMinor: snapshot.estimates.subtotalMinor,
    unavailableCount: snapshot.estimates.unavailableCount,
  };
}

/**
 * Reviews the authoritative cart for checkout. Returns the session
 * reference the order submit binds to; version drift fails with the
 * live version so the caller refreshes instead of submitting stale.
 */
export function prepareSharedCartCheckout(
  input: SharedCartCheckoutInput,
  merchantSlug?: string | null
): Promise<PrepareSharedCartCheckoutResult> {
  return runBoundedCartSessionWrite<PrepareSharedCartCheckoutResult>(
    merchantSlug,
    {
      code: 'temporarily_unavailable',
      currentVersion: null,
      ok: false,
      retryable: true,
    },
    (signal) => requestSharedCartCheckout(input, merchantSlug, signal),
    undefined,
    isCartDeviceRevocationPending(merchantSlug)
      ? (signal) => ensureCartDeviceRevocationCleared(merchantSlug, signal)
      : undefined
  );
}
async function requestSharedCartCheckout(
  input: SharedCartCheckoutInput,
  merchantSlug: string | null | undefined,
  signal: AbortSignal
): Promise<PrepareSharedCartCheckoutResult> {
  if (isCartDeviceRevocationPending(merchantSlug))
    return {
      code: 'temporarily_unavailable',
      currentVersion: null,
      ok: false,
      retryable: true,
    };
  const requestStartedAt = performance.now();
  let response: Response;
  try {
    response = await fetchWithCsrf(
      cartRoute('/api/storefront/cart/checkout', merchantSlug),
      {
        body: JSON.stringify({
          cartId: input.cartId,
          expectedVersion: input.expectedVersion,
          operationId: input.operationId,
          ...(input.recoveryForRedvault ? { recoveryForRedvault: true } : {}),
          ...(input.selectedLineIds && input.selectedLineIds.length > 0
            ? { selectedLineIds: input.selectedLineIds }
            : {}),
        }),
        headers: {
          'Content-Type': 'application/json',
          ...cartClientCredentialHeaders(merchantSlug),
        },
        method: 'POST',
        signal,
      }
    );
  } catch {
    return {
      code: 'temporarily_unavailable',
      currentVersion: null,
      ok: false,
      retryable: true,
    };
  }
  const responseReceivedAt = performance.now();
  const body = await readBody(response);
  if (response.ok && body) {
    const review = reviewOf(body.snapshot);
    // Never bind checkout to a different cart than the one submitted:
    // a stale or cross-tab-switched response must be rejected, not
    // adopted verbatim by the caller.
    if (review && review.cartId !== input.cartId) {
      return {
        code: 'refresh_required',
        currentVersion: null,
        ok: false,
        retryable: false,
      };
    }
    if (review) {
      const sessionExpiresAt = body.sessionExpiresAt;
      const databaseNow = body.databaseNow;
      const requestElapsedMs = responseReceivedAt - requestStartedAt;
      // Both timestamps come from PostgreSQL, so the browser wall clock and
      // app-server clock cannot extend the DB-authoritative expiry. Subtract
      // the full request duration and a conservative one-second margin.
      const sessionExpiresInMs =
        typeof sessionExpiresAt === 'string' &&
        Number.isFinite(Date.parse(sessionExpiresAt)) &&
        typeof databaseNow === 'string' &&
        Number.isFinite(Date.parse(databaseNow)) &&
        Number.isFinite(requestElapsedMs)
          ? Date.parse(sessionExpiresAt) -
            Date.parse(databaseNow) -
            requestElapsedMs -
            1000
          : Number.NaN;
      if (
        !Number.isFinite(sessionExpiresInMs) ||
        sessionExpiresInMs <= 0 ||
        responseReceivedAt + sessionExpiresInMs <= performance.now()
      ) {
        return {
          code: 'temporarily_unavailable',
          currentVersion: null,
          ok: false,
          retryable: true,
        };
      }
      return {
        ok: true,
        replayed: body.replayed === true,
        review,
        sessionExpiresAtMonotonicMs: responseReceivedAt + sessionExpiresInMs,
        sessionExpiresAtEpochMs: Date.now() + sessionExpiresInMs,
        sessionReused: body.sessionReused === true,
      };
    }
    return {
      code: 'temporarily_unavailable',
      currentVersion: null,
      ok: false,
      retryable: true,
    };
  }
  const failure = failureOf(body, response.status);
  return {
    code: failure.code,
    currentVersion:
      body && typeof body.currentVersion === 'number'
        ? body.currentVersion
        : null,
    ok: false,
    retryable: failure.retryable,
  };
}
