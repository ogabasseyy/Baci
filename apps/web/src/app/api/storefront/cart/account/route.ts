import { CART_FULL_SESSION_OPERATIONS } from '@baci/shared/cart';
import type { NextRequest } from 'next/server';
import { getCustomerCart, linkCartToCustomer } from '@/lib/cart/account-link';
import {
  accountRequestUsesDeviceProof,
  resolveAccountCartRequest,
} from '@/lib/cart/account-request';
import { getCartProofEnvironment } from '@/lib/cart/cart-runtime-env';
import {
  checkCartQuota,
  createAnonMerchantFeatureLookup,
  readCartJsonBody,
} from '@/lib/cart/request-context';
import {
  cartErrorResponse,
  cartJsonResponse,
  setCartSessionCookie,
} from '@/lib/cart/response';
import {
  cartSessionCookieMaxAge,
  issueCartSessionProof,
  verifyCartSessionProof,
} from '@/lib/cart/session-proof';
import { checkCsrfProtection } from '@/lib/csrf';
import { appendEdgeAuthOverrideProofCookie } from '@/lib/edge-override-proof';
import { getCurrentSlugForAlias } from '@/lib/slug-alias-cache';
import { createAnonClient } from '@/lib/supabase/anon';
import { cartAccountLinkRequestSchema } from '@/schemas/cart-account';

function context(request: NextRequest) {
  return resolveAccountCartRequest(request, {
    merchant: {
      resolveAlias: getCurrentSlugForAlias,
      rpcClient: createAnonClient(),
      loadMerchantFeatures: createAnonMerchantFeatureLookup(createAnonClient()),
      requiredFeature: 'shared_cart',
    },
    requireScope: 'any',
    wrongScopeError: 'not_found',
    verify: (proof) =>
      verifyCartSessionProof(proof, { environment: getCartProofEnvironment() }),
  });
}
/** Authenticated read only; guest checkout never requires this endpoint. */
export async function GET(request: NextRequest): Promise<Response> {
  try {
    const resolved = await context(request);
    if (!resolved.ok) return cartErrorResponse(resolved.error);
    if (
      !(
        await checkCartQuota({
          operation: 'snapshot',
          merchantId: resolved.principal.merchantId,
          subject: resolved.customer.userId,
        })
      ).allowed
    )
      return cartErrorResponse('quota_exceeded');
    const result = await getCustomerCart(resolved.principal, resolved.customer);
    if (!result.ok) return cartErrorResponse(result.code);
    const response = cartJsonResponse({ cart: result.cart });
    appendEdgeAuthOverrideProofCookie(
      response,
      request.headers,
      resolved.principal.merchantId
    );
    return response;
  } catch {
    return cartErrorResponse('temporarily_unavailable');
  }
}
/** Explicit account choice, never inferred from email or a save-details checkbox. */
export async function POST(request: NextRequest): Promise<Response> {
  try {
    // CSRF first, like every sibling cart mutation route: a cross-site
    // cookie POST must not drive auth, merchant, or customer lookups.
    if (!(await checkCsrfProtection(request)).valid)
      return cartErrorResponse('forbidden');
    // Authenticate the account context before consuming or validating
    // any body: unauthenticated payloads must not drive route work.
    const resolved = await context(request);
    if (!resolved.ok) return cartErrorResponse(resolved.error);
    const body = await readCartJsonBody(request);
    if (!body.ok) return cartErrorResponse('invalid_request');
    const parsed = cartAccountLinkRequestSchema.safeParse(body.body);
    if (!parsed.success) return cartErrorResponse('invalid_request');
    if (
      !(
        await checkCartQuota({
          operation: 'account_link',
          merchantId: resolved.principal.merchantId,
          subject: resolved.customer.userId,
        })
      ).allowed
    )
      return cartErrorResponse('quota_exceeded');
    const result = await linkCartToCustomer(
      resolved.principal,
      resolved.customer,
      parsed.data,
      {
        environment: getCartProofEnvironment(),
        // The internally minted merge handoff carries the caller's
        // destination: native device-proof callers must not be issued
        // a web-caller handoff (SQL derives p_caller from it).
        destination: accountRequestUsesDeviceProof(request)
          ? { type: 'native', app: 'storefront' }
          : { type: 'web' },
      }
    );
    if (!result.ok) return cartErrorResponse(result.code);
    if (!result.grantId) return cartErrorResponse('temporarily_unavailable');
    let proof: string | null = null;
    try {
      proof = issueCartSessionProof(
        {
          // Fresh rotated grant minted by the link RPC with the full
          // session vocabulary (the grants-table default).
          allowedOperations: CART_FULL_SESSION_OPERATIONS,
          merchantId: resolved.principal.merchantId,
          principalId: result.principalId,
          cartId: result.cart.cartId,
          grantId: result.grantId,
          scope: 'session',
          // Cap at the selected grant's expiry, never the cart's: a
          // replayed link can select a grant that expires well before
          // the cart, and a longer proof would only be rejected later.
          grantExpiresAt: result.grantExpiresAt,
        },
        { environment: getCartProofEnvironment() }
      );
    } catch {
      // Preserve the operation id on clients: retry reconciles the committed
      // receipt and re-attempts proof issuance without linking a second time.
      return cartErrorResponse('temporarily_unavailable');
    }
    const response = cartJsonResponse({
      cart: result.cart,
      ...(proof && accountRequestUsesDeviceProof(request) ? { proof } : {}),
      linkedUserId: resolved.customer.userId,
      operationId: result.operationId,
      replayed: result.replayed,
      warnings: result.warnings,
    });
    // The proof is capped at the earlier of cart and grant expiry;
    // the cookie must not outlive it (a non-positive lifetime would
    // delete the cookie, so omit it and let the body proof govern).
    const cookieMaxAge = cartSessionCookieMaxAge(
      Date.parse(result.grantExpiresAt) < Date.parse(result.cart.expiresAt)
        ? result.grantExpiresAt
        : result.cart.expiresAt
    );
    if (proof && cookieMaxAge > 0) {
      setCartSessionCookie(response, resolved.merchant.id, proof, cookieMaxAge);
    }
    appendEdgeAuthOverrideProofCookie(
      response,
      request.headers,
      resolved.principal.merchantId
    );
    return response;
  } catch {
    return cartErrorResponse('temporarily_unavailable');
  }
}
