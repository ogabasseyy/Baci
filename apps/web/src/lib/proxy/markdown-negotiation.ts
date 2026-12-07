import { type NextRequest, NextResponse } from 'next/server';
import {
  CASE_PRESERVING_PREFIXES,
  STATIC_FILES_REGEX,
  STOREFRONT_METADATA_CACHE_NON_HTML_EXTENSIONS_REGEX,
} from '@/lib/proxy/routing-constants';
import {
  getRouteType,
  isPublicMachineReadablePath,
} from '@/lib/proxy/routing-policy';

const PLATFORM_MARKDOWN_MIRROR_PATHS: Readonly<Record<string, string>> = {
  '/': '/index.html.md',
  '/features': '/features.md',
  '/onboarding': '/onboarding.md',
  '/pricing': '/pricing.md',
};

export const PLATFORM_MARKDOWN_ROUTE_PATHS = new Set<string>(
  Object.values(PLATFORM_MARKDOWN_MIRROR_PATHS)
);

const NEXT_ROUTER_REQUEST_HEADERS = [
  'rsc',
  'next-router-prefetch',
  'next-router-state-tree',
  'next-router-segment-prefetch',
] as const;

function parseQualityValue(params: readonly string[]): number {
  for (const param of params) {
    const trimmed = param.trim().toLowerCase();
    if (!trimmed.startsWith('q=')) {
      continue;
    }

    const parsed = Number.parseFloat(trimmed.slice(2));
    if (!Number.isFinite(parsed)) {
      return 0;
    }
    return Math.max(0, Math.min(1, parsed));
  }

  return 1;
}

/**
 * Returns true when an HTTP Accept header explicitly requests `text/markdown`
 * with a positive quality weight that is not outranked by `text/html`.
 */
export function acceptsMarkdown(acceptHeader: string | null): boolean {
  if (!acceptHeader?.toLowerCase().includes('text/markdown')) {
    return false;
  }

  let markdownQuality = -1;
  let htmlQuality = -1;

  for (const entry of acceptHeader.split(',')) {
    const [rawMediaType, ...params] = entry.split(';');
    const mediaType = rawMediaType?.trim().toLowerCase();
    if (!mediaType) {
      continue;
    }

    const quality = parseQualityValue(params);
    if (mediaType === 'text/markdown') {
      markdownQuality = Math.max(markdownQuality, quality);
    } else if (mediaType === 'text/html') {
      htmlQuality = Math.max(htmlQuality, quality);
    }
  }

  if (markdownQuality <= 0) {
    return false;
  }

  return htmlQuality <= markdownQuality;
}

/**
 * True when an incoming request should negotiate to a route-specific markdown
 * mirror instead of rendering HTML.
 */
export function isMarkdownNegotiableRequest(
  request: NextRequest,
  pathname: string
): boolean {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return false;
  }

  if (!acceptsMarkdown(request.headers.get('accept'))) {
    return false;
  }

  if (
    NEXT_ROUTER_REQUEST_HEADERS.some((header) => request.headers.has(header))
  ) {
    return false;
  }

  const lowerPathname = pathname.toLowerCase();
  if (
    lowerPathname.startsWith('/.well-known/') ||
    lowerPathname === '/llms.txt' ||
    lowerPathname === '/llms-full.txt' ||
    lowerPathname.endsWith('.md') ||
    isPublicMachineReadablePath(pathname) ||
    STATIC_FILES_REGEX.test(lowerPathname) ||
    STOREFRONT_METADATA_CACHE_NON_HTML_EXTENSIONS_REGEX.test(lowerPathname)
  ) {
    return false;
  }

  if (
    lowerPathname !== '/onboarding' &&
    CASE_PRESERVING_PREFIXES.some(
      (prefix) =>
        lowerPathname === prefix || lowerPathname.startsWith(`${prefix}/`)
    )
  ) {
    return false;
  }

  const routeType = getRouteType(pathname);
  if (routeType === 'api' || routeType === 'auth') {
    return false;
  }

  if (routeType === 'admin' && lowerPathname !== '/onboarding') {
    return false;
  }

  return true;
}

export function resolvePlatformMarkdownPath(pathname: string): string | null {
  const normalized = pathname.replace(/\/+$/, '').toLowerCase() || '/';
  return PLATFORM_MARKDOWN_MIRROR_PATHS[normalized] ?? null;
}

export function buildNegotiatedMarkdownNotFoundResponse(
  request: NextRequest
): NextResponse {
  const body =
    request.method === 'HEAD'
      ? null
      : '# Not Found\n\nThe requested page could not be found.\n';

  return new NextResponse(body, {
    status: 404,
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': 'no-store',
      Vary: 'Accept',
      'X-Robots-Tag': 'noindex, noarchive',
    },
  });
}
