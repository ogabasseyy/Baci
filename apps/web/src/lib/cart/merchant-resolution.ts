import {
  isSlugShapedIdentifier,
  isValidMerchantIdentifier,
} from '@/lib/validation';

import { storefrontAuthMerchantRpcRowSchema } from '@/schemas/storefront-auth-merchant';
import { hasRequiredCartEnrollment } from './cart-feature-enrollment';
import { isMerchantEdgeStorefrontEnabled } from './edge-storefront-enabled';

import {
  isHintPlatformHost,
  isSharedPlatformHost,
  normalizeHeader,
  requestHost,
} from './merchant-host';
import type {
  CartRouteMerchant,
  MerchantResolutionError,
  MerchantRpcClient,
  ResolveCartMerchantDeps,
} from './merchant-resolution-types';
import { originMerchantHint } from './origin-merchant-hint';
import { previewOriginMerchantUuid } from './preview-origin-merchant-uuid';

export { createAnonMerchantFeatureLookup } from './anon-merchant-feature-lookup';
export {
  isPrivateLanHost,
  normalizeHeader,
  normalizeHost,
  requestHost,
} from './merchant-host';
export type {
  CartRouteMerchant,
  MerchantResolutionError,
  MerchantRpcClient,
  ResolveCartMerchantDeps,
} from './merchant-resolution-types';

export type ResolveCartMerchantResult =
  | { ok: true; merchant: CartRouteMerchant }
  | { error: MerchantResolutionError; ok: false };

export const MERCHANT_HINT_QUERY_PARAMS = [
  'merchantSlug',
  'merchant_slug',
  'merchant',
] as const;

/**
 * Proxies set merchant headers authoritatively, but a route must still
 * cross-check them against the request Host: a client can send any
 * header to any host. Mirrors the shipping-quote trust rule. Forwarded
 * host headers are never consulted.
 */
export function trustedProxyIdentifier(
  request: Request,
  rootDomain: string
): string | null {
  const host = requestHost(request);
  const slug = normalizeHeader(request.headers.get('x-merchant-slug'));
  const domain = normalizeHeader(
    request.headers.get('x-merchant-domain') ??
      request.headers.get('x-custom-domain')
  );

  if (domain && (host === domain || host === `www.${domain}`)) {
    return domain;
  }
  if (
    slug &&
    (host === `${slug}.${rootDomain}` ||
      host === `${slug}.localhost` ||
      host.startsWith(`${slug}.localhost:`))
  ) {
    return slug;
  }
  return null;
}

export function queryHint(request: Request): string | null {
  const url = new URL(request.url);
  for (const param of MERCHANT_HINT_QUERY_PARAMS) {
    const value = url.searchParams.get(param)?.trim().toLowerCase();
    if (value) return value;
  }
  return null;
}

export async function resolvePublished(
  rpcClient: MerchantRpcClient,
  identifier: string,
  allowUnpublished = false,
  rpcName:
    | 'resolve_storefront_auth_merchant'
    | 'resolve_storefront_cart_preview_merchant' = 'resolve_storefront_auth_merchant'
): Promise<
  | { merchant: CartRouteMerchant; ok: true }
  | { error: 'merchant_unresolved' | 'merchant_unavailable'; ok: false }
> {
  const { data, error } = await rpcClient.rpc(rpcName, {
    p_identifier: identifier,
  });
  if (error) {
    throw new Error('merchant lookup failed', { cause: error });
  }
  const firstRow = Array.isArray(data) ? data[0] : null;
  const parsed = storefrontAuthMerchantRpcRowSchema.safeParse(firstRow);
  if (!parsed.success) {
    return { error: 'merchant_unresolved', ok: false };
  }
  if (!parsed.data.is_published && !allowUnpublished) {
    return { error: 'merchant_unavailable', ok: false };
  }
  return {
    merchant: {
      customDomain: parsed.data.custom_domain,
      id: parsed.data.id,
      slug: parsed.data.slug,
    },
    ok: true,
  };
}

/**
 * Trusted merchant resolution for cart routes. Proxy headers win when
 * they match the request Host; otherwise a slug/domain hint resolves
 * through the published-store mapping plus the retired-slug alias table.
 */
export async function resolveCartMerchant(
  request: Request,
  deps: ResolveCartMerchantDeps
): Promise<ResolveCartMerchantResult> {
  const rootDomain = (
    deps.rootDomain ??
    process.env.NEXT_PUBLIC_ROOT_DOMAIN ??
    'usebaci.com'
  ).toLowerCase();
  const trusted = trustedProxyIdentifier(request, rootDomain);
  const host = requestHost(request);
  const sharedHost = isSharedPlatformHost(host, rootDomain);
  const hostIdentifier = sharedHost
    ? null
    : host.endsWith(`.${rootDomain}`)
      ? host.slice(0, -rootDomain.length - 1)
      : host.endsWith('.localhost')
        ? host.slice(0, -'.localhost'.length)
        : host.replace(/^www\./, '');
  const resolveForHost = async (
    identifier: string,
    requestedIdentifier?: string
  ): Promise<ResolveCartMerchantResult> => {
    const resolved = await resolvePublished(
      deps.rpcClient,
      identifier,
      deps.allowUnpublished
    );
    const withAlias =
      resolved.ok &&
      requestedIdentifier !== undefined &&
      requestedIdentifier !== resolved.merchant.slug
        ? {
            merchant: {
              ...resolved.merchant,
              matchedAliasSlug: requestedIdentifier,
            },
            ok: true as const,
          }
        : resolved;
    if (!withAlias.ok || sharedHost) return withAlias;
    const merchant = withAlias.merchant;
    const domain = merchant.customDomain?.toLowerCase();
    if (
      host === `${merchant.slug}.${rootDomain}` ||
      host === `${merchant.slug}.localhost` ||
      (domain && (host === domain || host === `www.${domain}`))
    )
      return withAlias;
    // A retired slug still routes to this merchant (the alias table is
    // merchant-owned server data recorded at rename time), and shoppers
    // may still be on the old host: cookies are namespaced by merchant
    // id, so the rename must not orphan their carts. The alias host is
    // therefore as authoritative as the canonical one — but only the
    // identifier that actually resolved through the alias may vouch
    // for the host, never an arbitrary hint.
    if (
      requestedIdentifier !== undefined &&
      requestedIdentifier !== merchant.slug &&
      (host === `${requestedIdentifier}.${rootDomain}` ||
        host === `${requestedIdentifier}.localhost`)
    )
      return withAlias;
    return { error: 'merchant_unresolved', ok: false };
  };
  const withEnrollment = async (
    result: ResolveCartMerchantResult
  ): Promise<ResolveCartMerchantResult> => {
    if (!result.ok || !deps.loadMerchantFeatures) return result;
    const features = await deps.loadMerchantFeatures(result.merchant.id);
    if (!features) return { error: 'temporarily_unavailable', ok: false };
    if (!hasRequiredCartEnrollment(features, deps.requiredFeature)) {
      return { error: 'merchant_unavailable', ok: false };
    }
    return isMerchantEdgeStorefrontEnabled(features)
      ? {
          merchant: { ...result.merchant, edgeStorefrontEnabled: true },
          ok: true,
        }
      : result;
  };
  // Hints select a tenant only on native API hosts (or dev hosts); on
  // shared hosts the host identifies the merchant, except path-routed
  // storefronts where a same-host Referer slug is the (unauthenticated,
  // selection-only) signal. Forging it gains no cross-tenant authority.
  const explicitHint =
    queryHint(request) ?? deps.bodyHint?.trim().toLowerCase() ?? null;
  const hintPlatform = isHintPlatformHost(host, rootDomain);
  const previewUuid = hintPlatform ? previewOriginMerchantUuid(request) : null;
  const hintCandidate =
    explicitHint ?? (hintPlatform ? originMerchantHint(request) : null);
  let hintAllowed = hintPlatform;
  if (!hintAllowed && hintCandidate && isSharedPlatformHost(host, rootDomain)) {
    const referer = request.headers.get('referer');
    if (referer) {
      try {
        const refererUrl = new URL(referer);
        const refererSlug = refererUrl.pathname
          .split('/')
          .filter(Boolean)[0]
          ?.toLowerCase();
        hintAllowed =
          refererUrl.host.toLowerCase() ===
            (request.headers.get('host') ?? new URL(request.url).host)
              .trim()
              .toLowerCase() && refererSlug === hintCandidate;
      } catch {
        hintAllowed = false;
      }
    }
  }
  const hint =
    trusted ?? hostIdentifier ?? (hintAllowed ? hintCandidate : null);
  if (!hint) {
    return { error: 'merchant_unresolved', ok: false };
  }

  try {
    if (trusted) {
      const direct = await resolveForHost(trusted);
      if (direct.ok || direct.error === 'merchant_unavailable') {
        return await withEnrollment(direct);
      }
      // The proxy header may carry a retired slug (it mirrors the host
      // the shopper actually used); fall through the alias table just
      // like the host-derived path below.
      if (isSlugShapedIdentifier(trusted)) {
        const current = await deps.resolveAlias(trusted);
        if (current && current !== trusted) {
          return await withEnrollment(await resolveForHost(current, trusted));
        }
      }
      return await withEnrollment(direct);
    }
    if (sharedHost && previewUuid && hint === previewUuid) {
      return await withEnrollment(
        await resolvePublished(
          deps.rpcClient,
          previewUuid,
          false,
          'resolve_storefront_cart_preview_merchant'
        )
      );
    }
    if (!isValidMerchantIdentifier(hint)) {
      if (isSlugShapedIdentifier(hint)) {
        const current = await deps.resolveAlias(hint);
        if (current && current !== hint) {
          return await withEnrollment(await resolveForHost(current, hint));
        }
      }
      return { error: 'merchant_unresolved', ok: false };
    }
    const resolved = await withEnrollment(await resolveForHost(hint));
    if (resolved.ok || resolved.error === 'merchant_unavailable') {
      return resolved;
    }
    const current = await deps.resolveAlias(hint);
    if (current && current !== hint) {
      return await withEnrollment(await resolveForHost(current, hint));
    }
    return { error: 'merchant_unresolved', ok: false };
  } catch {
    return { error: 'temporarily_unavailable', ok: false };
  }
}
