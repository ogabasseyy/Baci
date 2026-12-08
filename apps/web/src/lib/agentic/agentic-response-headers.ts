import { AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS } from '@/config/agentic-payment-discovery-cache';
import {
  AGENTIC_API_VERSION,
  SUPPORTED_AGENTIC_API_VERSIONS,
} from '@/lib/agentic/api-versions';
import { buildRouteRateLimitHeaders } from '@/lib/rate-limit-headers';

export const AGENTIC_DEPRECATION_POLICY_URL =
  'https://usebaci.com/developers#versioning-and-deprecation';
export const AGENTIC_DEPRECATION_MINIMUM_NOTICE_DAYS = 90;

const SUPPORTED_VERSION_SET = new Set<string>(SUPPORTED_AGENTIC_API_VERSIONS);

export function resolveNegotiatedAgenticApiVersion(
  request?: Request | null
): string | null {
  const raw = request?.headers.get('api-version');
  if (raw === null || raw === undefined || raw.trim() === '') {
    return AGENTIC_API_VERSION;
  }
  const requested = raw.trim();
  return SUPPORTED_VERSION_SET.has(requested) ? requested : null;
}

function resolveRequestPathname(requestOrPathname: Request | string): string {
  if (typeof requestOrPathname === 'string') {
    return requestOrPathname;
  }
  const maybeNextRequest = requestOrPathname as Request & {
    nextUrl?: { pathname?: string };
  };
  if (maybeNextRequest.nextUrl?.pathname) {
    return maybeNextRequest.nextUrl.pathname;
  }
  try {
    return new URL(requestOrPathname.url).pathname;
  } catch {
    return '/api/agentic';
  }
}

export function buildAgenticRestHeaders(
  pathname: string,
  options: { apiVersion?: string | null } = {}
): Record<string, string> {
  const resolvedVersion =
    options.apiVersion === undefined ? AGENTIC_API_VERSION : options.apiVersion;
  return {
    ...buildRouteRateLimitHeaders(pathname),
    ...(resolvedVersion ? { 'Api-Version': resolvedVersion } : {}),
  };
}

export function buildAgenticDiscoveryHeaders(
  pathname: string,
  extra: Record<string, string> = {}
): Record<string, string> {
  return {
    ...AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS,
    ...buildRouteRateLimitHeaders(pathname),
    ...extra,
  };
}

export function withDiscoveryRateLimitHeaders<T extends Response>(
  response: T,
  pathname: string
): T {
  const headers = buildRouteRateLimitHeaders(pathname);
  for (const [key, value] of Object.entries(headers)) {
    if (!response.headers.has(key)) {
      response.headers.set(key, value);
    }
  }
  return response;
}

export function withAgenticRestHeaders<T extends Response>(
  response: T,
  requestOrPathname: Request | string
): T {
  const pathname = resolveRequestPathname(requestOrPathname);
  const apiVersion =
    typeof requestOrPathname === 'string'
      ? AGENTIC_API_VERSION
      : resolveNegotiatedAgenticApiVersion(requestOrPathname);
  const headers = buildAgenticRestHeaders(pathname, { apiVersion });

  for (const [key, value] of Object.entries(headers)) {
    if (!response.headers.has(key)) {
      response.headers.set(key, value);
    }
  }
  return response;
}
