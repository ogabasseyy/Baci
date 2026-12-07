import { NextResponse } from 'next/server';
import { AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS } from '@/config/agentic-payment-discovery-cache';
import {
  PLATFORM_AUTH_LINKS,
  PLATFORM_OPTIONAL_LINKS,
  PLATFORM_PRIMARY_LINKS,
} from '@/config/llms-links';
import {
  isPlatformAgentHost,
  resolveStorefrontAgentMerchant,
} from '@/lib/agentic/resolve-storefront-agent-merchant';
import type { CachedMerchant } from '@/lib/cached-data';
import { buildStorefrontLlms, formatLlmsLinkList } from '@/lib/llms-storefront';
import {
  buildAgentDiscoveryDisabledResponse,
  shouldBlockStorefrontAgentDiscovery,
} from '@/lib/storefront-brand-settings';

export type LlmsSurface = 'platform-admin' | 'merchant-storefront';

const DEFAULT_ROOT_DOMAIN = 'usebaci.com';
const CACHE_CONTROL =
  'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400';
const VERCEL_CDN_CACHE_CONTROL =
  'public, s-maxage=86400, stale-while-revalidate=86400';

export function detectLlmsSurface(
  hostname: string,
  rootDomain: string,
  requestHeaders?: Headers
): LlmsSurface {
  return isPlatformAgentHost(hostname, rootDomain, requestHeaders, {
    trustProxyHeaders: true,
  })
    ? 'platform-admin'
    : 'merchant-storefront';
}

function buildPlatformLlms(baseUrl: string, full: boolean): string {
  const details = full
    ? [
        'This file is for the Baci platform domain. It describes the merchant admin, builder, and platform discovery surface.',
        'Authenticated routes such as `/dashboard` and many `/api/*` endpoints require a signed-in merchant session.',
        'Treat the public marketing pages as canonical for pricing, product positioning, and platform capabilities.',
      ]
    : [
        'This file is for the Baci platform domain and focuses on the merchant admin and AI store builder surface.',
      ];

  return [
    '# Baci Admin',
    '',
    '> Baci is an AI-native commerce platform for merchants. This file describes the platform domain used for merchant onboarding, authentication, dashboard operations, and admin tooling.',
    '',
    ...details,
    '',
    '## Primary',
    ...formatLlmsLinkList(baseUrl, PLATFORM_PRIMARY_LINKS),
    '',
    '## Authenticated',
    ...formatLlmsLinkList(
      baseUrl,
      full ? PLATFORM_AUTH_LINKS : PLATFORM_AUTH_LINKS.slice(0, 1)
    ),
    '',
    '## Read-Only Guidance',
    '- Prefer public marketing pages, docs, and `openapi.json` for factual answers.',
    '- Treat `/dashboard`, `/builder`, and non-public `/api/*` routes as auth-gated surfaces.',
    '- Do not attempt mutations, merchant settings changes, payment actions, or staff actions unless explicitly requested by the user.',
    '',
    '## Guidance',
    `- [Robots](${baseUrl}/robots.txt): Crawl policy for the platform domain`,
    `- [Full LLM Context](${baseUrl}/llms-full.txt): Expanded platform/admin guidance`,
    `- [Well-Known Alias](${baseUrl}/.well-known/llms.txt): Compatibility alias for clients that probe under /.well-known`,
    '',
    '## Optional',
    ...formatLlmsLinkList(baseUrl, PLATFORM_OPTIONAL_LINKS),
    '',
  ].join('\n');
}

export function buildLlmsText(
  hostname: string,
  origin: string,
  full: boolean,
  requestHeaders?: Headers,
  merchant?: CachedMerchant | null
): string {
  const surface = detectLlmsSurface(
    hostname,
    process.env.NEXT_PUBLIC_ROOT_DOMAIN || DEFAULT_ROOT_DOMAIN,
    requestHeaders
  );

  if (surface === 'platform-admin') {
    return buildPlatformLlms(origin, full);
  }

  return buildStorefrontLlms(origin, full, hostname, merchant, requestHeaders);
}

export async function createLlmsResponse(
  request: Request,
  full: boolean
): Promise<NextResponse> {
  const url = new URL(request.url);
  // Read strictly from the authoritative Host header (never spoofable
  // x-forwarded-host).
  const hostHeader = request.headers.get('host')?.trim();
  let effectiveHostname = url.hostname;
  let effectiveOrigin = `${url.protocol}//${url.host}`;

  if (hostHeader) {
    try {
      const parsedHost = new URL(`http://${hostHeader}`);
      effectiveHostname = parsedHost.hostname.toLowerCase();
      const protocol =
        effectiveHostname === 'localhost' || effectiveHostname === '127.0.0.1'
          ? url.protocol
          : 'https:';
      const port = parsedHost.port ? `:${parsedHost.port}` : '';
      effectiveOrigin = `${protocol}//${effectiveHostname}${port}`;
    } catch {
      // Fall back to request.url when the Host header is malformed.
    }
  }

  const surface = detectLlmsSurface(
    effectiveHostname,
    process.env.NEXT_PUBLIC_ROOT_DOMAIN || DEFAULT_ROOT_DOMAIN,
    request.headers
  );

  let merchant: CachedMerchant | null = null;
  if (surface === 'merchant-storefront') {
    const resolved = await resolveStorefrontAgentMerchant(request, {
      trustProxyHeaders: true,
    });
    if (shouldBlockStorefrontAgentDiscovery(resolved)) {
      return buildAgentDiscoveryDisabledResponse({
        contentType: 'text/markdown',
      });
    }
    merchant = resolved.merchant;
  }

  const body = buildLlmsText(
    effectiveHostname,
    effectiveOrigin,
    full,
    request.headers,
    merchant
  );

  const negotiatesMarkdown =
    full && (request.headers.get('accept')?.includes('text/markdown') ?? false);
  const cacheHeaders: Record<string, string> =
    surface === 'merchant-storefront'
      ? { ...AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS }
      : negotiatesMarkdown
        ? {
            'Cache-Control': 'private, no-store',
            'CDN-Cache-Control': 'no-store',
            'Vercel-CDN-Cache-Control': 'no-store',
          }
        : {
            'Cache-Control': CACHE_CONTROL,
            'Vercel-CDN-Cache-Control': VERCEL_CDN_CACHE_CONTROL,
          };

  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      ...cacheHeaders,
      Vary: 'Accept',
      'X-Robots-Tag': 'noarchive',
    },
  });
}
