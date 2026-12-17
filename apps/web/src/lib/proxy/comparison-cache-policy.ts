import type { NextRequest, NextResponse } from 'next/server';
import { IMEI_DOCUMENT_CACHE_POLICY } from '@/config/imei-document-cache-policy';
import { OGABASSEY_COMPARE_CACHE_PATHS } from '@/config/ogabassey-compare-cache-paths';
import { normalizeHostname } from './host';
import { getNestedProductSubrouteSegment } from './routing-policy';

// The caller also applies the common document, session and metadata-bot gates.
// null leaves the existing nested listing policy in control.
export function getComparisonCachePolicy({
  pathname,
  hostname,
  request,
  response,
  routeType,
}: {
  pathname: string;
  hostname?: string;
  request?: NextRequest;
  response: NextResponse;
  routeType: 'admin' | 'auth' | 'storefront' | 'api';
}): 'private' | 'short' | 'long' | null {
  if (
    getNestedProductSubrouteSegment(pathname, hostname, routeType) !== 'compare'
  ) {
    return null;
  }
  if (
    !request ||
    request.cookies.has('__prerender_bypass') ||
    request.cookies.has('__next_preview_data') ||
    response.headers.has('set-cookie') ||
    IMEI_DOCUMENT_CACHE_POLICY.routerHeaders.some((header) =>
      request.headers.has(header)
    ) ||
    request.headers.get('accept')?.includes('text/x-component')
  )
    return 'private';

  // An absent pair can stream HTTP 200. Only explicit public paths get the
  // longer lifetime. Live routing still determines whether the pair exists.
  return hostname &&
    normalizeHostname(hostname) === 'ogabassey.com' &&
    OGABASSEY_COMPARE_CACHE_PATHS.has(pathname)
    ? 'long'
    : 'short';
}
