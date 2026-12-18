import type { NextRequest } from 'next/server';
import { getCartProofEnvironment } from '@/lib/cart/cart-runtime-env';
import { handleCartCorsPreflight } from '@/lib/cart/edge-cart-cors';
import { classifyCartRequestOrigin } from '@/lib/cart/edge-cart-cors-origin';
import { finalizeCartCorsResponse } from '@/lib/cart/finalize-cart-cors-response';
import {
  HandoffConfigError,
  type IssueHandoffResult,
  issueCartHandoff,
} from '@/lib/cart/handoff';
import { resolvePreResolutionQuotaCorsOrigin } from '@/lib/cart/pre-resolution-quota-cors-origin';
import {
  type CartRequestContextDeps,
  checkCartQuota,
  createAnonMerchantFeatureLookup,
  readCartJsonBody,
  requestHost,
  resolveCartRequestContext,
} from '@/lib/cart/request-context';
import { cartErrorResponse, cartJsonResponse } from '@/lib/cart/response';
import { createCartScopedClient } from '@/lib/cart/scoped-client';
import { verifyCartSessionProof } from '@/lib/cart/session-proof';
import { resolveVerifiedCartCorsOrigin } from '@/lib/cart/verify-cart-cors-origin';
import { checkCsrfProtection } from '@/lib/csrf';
import { getCurrentSlugForAlias } from '@/lib/slug-alias-cache';
import { createAnonClient } from '@/lib/supabase/anon';
import { cartHandoffIssueRequestSchema } from '@/schemas/cart';
import { previewCartHandoffResponse } from './preview-handoff';

function rootDomain(): string {
  return process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? 'usebaci.com';
}

export function OPTIONS(request: NextRequest) {
  const anon = createAnonClient();
  return handleCartCorsPreflight(request, ['GET', 'POST'], {
    loadMerchantFeatures: createAnonMerchantFeatureLookup(anon),
    resolveAlias: getCurrentSlugForAlias,
    rpcClient: anon,
  });
}

/**
 * POST /api/storefront/cart/handoff
 *
 * Issues a five-minute single-use handoff grant for the origin session
 * and returns its fragment continuation URL. Custom-code / edge storefronts
 * always force the continuation URL onto `https://<slug>.usebaci.com/cart#handoff=...`
 * so checkout handoff never loops back to an untrusted custom domain or worker.
 */
export async function POST(request: NextRequest) {
  const preCorsOrigin = resolvePreResolutionQuotaCorsOrigin(
    request,
    '/api/storefront/cart/handoff'
  );
  let verifiedCrossOrigin: string | null = null;
  try {
    const csrf = await checkCsrfProtection(request);
    if (!csrf.valid) {
      return finalizeCartCorsResponse(cartErrorResponse('forbidden'), null);
    }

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
      wrongScopeError: 'forbidden',
    } satisfies CartRequestContextDeps);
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
    const parsedBody = cartHandoffIssueRequestSchema.safeParse(rawBody.body);
    if (!parsedBody.success) {
      return finalizeCartCorsResponse(
        cartErrorResponse('invalid_request'),
        verifiedCrossOrigin
      );
    }

    const quota = await checkCartQuota({
      merchantId: context.merchant.id,
      operation: 'handoff_issue',
      subject: context.principal.principalId,
    });
    if (!quota.allowed) {
      return finalizeCartCorsResponse(
        cartErrorResponse('quota_exceeded'),
        verifiedCrossOrigin
      );
    }

    const bareCustom = context.merchant.customDomain
      ?.trim()
      .toLowerCase()
      .replace(/^www\./, '');
    const originInfo = classifyCartRequestOrigin(request);
    const isSameOriginBrowserCustomDomain =
      originInfo.kind === 'same-origin' &&
      Boolean(bareCustom) &&
      requestHost(request).replace(/^www\./, '') === bareCustom;

    let issued: IssueHandoffResult;
    try {
      issued = await issueCartHandoff(
        {
          client: createCartScopedClient(context.principal),
          environment: getCartProofEnvironment(),
          merchant: {
            customDomain: context.merchant.customDomain,
            forceTrustedPlatformHost: Boolean(
              verifiedCrossOrigin ||
                (context.merchant.edgeStorefrontEnabled &&
                  !isSameOriginBrowserCustomDomain)
            ),
            rootDomain: rootDomain(),
            slug: context.merchant.slug,
          },
        },
        context.principal,
        {
          destination: parsedBody.data.destination,
          operationId: parsedBody.data.operationId,
        }
      );
    } catch (error) {
      if (error instanceof HandoffConfigError) {
        return finalizeCartCorsResponse(
          cartErrorResponse('temporarily_unavailable'),
          verifiedCrossOrigin
        );
      }
      throw error;
    }
    if (!issued.ok) {
      return finalizeCartCorsResponse(
        cartErrorResponse(issued.code ?? 'temporarily_unavailable'),
        verifiedCrossOrigin
      );
    }
    return finalizeCartCorsResponse(
      cartJsonResponse(
        {
          continueUrl: issued.continueUrl,
          expiresAt: issued.expiresAt,
          handoffId: issued.handoffId,
          replayed: issued.replayed,
        },
        { status: 201 }
      ),
      verifiedCrossOrigin
    );
  } catch {
    console.error('Unexpected error in POST /api/storefront/cart/handoff');
    return finalizeCartCorsResponse(
      cartErrorResponse('temporarily_unavailable'),
      verifiedCrossOrigin ?? preCorsOrigin
    );
  }
}

/**
 * GET /api/storefront/cart/handoff?handoff_id=<uuid>
 *
 * Unauthenticated continuation preview.
 */
export function GET(request: NextRequest) {
  return previewCartHandoffResponse(request);
}
