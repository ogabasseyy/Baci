import {
  EDGE_PREVIEW_DOMAIN,
  isAllowedEdgeCartOriginShape,
} from '@/lib/proxy/edge-cart-origin';
import { extractSubdomain, RESERVED_SUBDOMAINS } from '@/lib/proxy/host';
import { isWarmMappedCustomDomain } from '@/lib/proxy/is-warm-mapped-custom-domain';
import { requestUsesSharedPlatformHost } from './body-proof-host';
import { classifyCartRequestOrigin } from './edge-cart-cors-origin';
import { extractPreviewMerchantUuid } from './extract-preview-merchant-uuid';

/**
 * Synchronous, zero-I/O CORS origin admission for pre-resolution 429 quota
 * responses so cross-origin edge, preview, and warm custom-domain clients can
 * read `quota_exceeded` and back off without triggering database lookups.
 */
export function resolvePreResolutionQuotaCorsOrigin(
  request: Request,
  pathname: string,
  environment?: string
): string | null {
  const originInfo = classifyCartRequestOrigin(request);
  if (
    originInfo.kind !== 'cross-origin' ||
    !requestUsesSharedPlatformHost(request, undefined, environment)
  ) {
    return null;
  }
  const env = environment ?? process.env.NODE_ENV;
  if (originInfo.protocol === 'https:' && originInfo.port === '') {
    if (isAllowedEdgeCartOriginShape(originInfo.origin, pathname)) {
      const previewSub = extractSubdomain(
        originInfo.hostname,
        EDGE_PREVIEW_DOMAIN
      );
      if (
        previewSub &&
        !RESERVED_SUBDOMAINS.has(previewSub) &&
        previewSub.startsWith('p-') &&
        !extractPreviewMerchantUuid(previewSub)
      ) {
        return null;
      }
      return originInfo.origin;
    }
    if (isWarmMappedCustomDomain(originInfo.hostname)) {
      return originInfo.origin;
    }
  }
  if (
    env !== 'production' &&
    (originInfo.hostname === 'localhost' ||
      originInfo.hostname === '127.0.0.1' ||
      originInfo.hostname.endsWith('.localhost'))
  ) {
    return originInfo.origin;
  }
  return null;
}
