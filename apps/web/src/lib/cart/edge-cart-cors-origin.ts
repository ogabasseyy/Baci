import {
  EDGE_PREVIEW_DOMAIN,
  EDGE_STOREFRONT_DOMAIN,
} from '@/lib/proxy/edge-cart-origin';
import { extractSubdomain, RESERVED_SUBDOMAINS } from '@/lib/proxy/host';
import type { CartRouteMerchant } from './merchant-resolution-types';

const PREVIEW_UUID_SUBDOMAIN_RE = /^p-([0-9a-f]{32})-[a-z0-9][a-z0-9-]*$/;

export type CartRequestOriginClassification =
  | { kind: 'none' }
  | { kind: 'same-origin' }
  | { kind: 'invalid' }
  | {
      hostname: string;
      kind: 'cross-origin';
      origin: string;
      port: string;
      protocol: string;
    };

function requestHostWithPort(request: Request): string {
  const header = request.headers.get('host')?.trim().toLowerCase();
  if (header) return header;
  try {
    return new URL(request.url).host.toLowerCase();
  } catch {
    return '';
  }
}

function stripLeadingWww(hostname: string): string {
  return hostname.startsWith('www.') ? hostname.slice('www.'.length) : hostname;
}

export function extractPreviewMerchantUuid(
  previewSubdomain: string
): string | null {
  const match = PREVIEW_UUID_SUBDOMAIN_RE.exec(previewSubdomain);
  if (!match?.[1]) return null;
  const hex = match[1];
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function isBaciPreviewOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:' || parsed.port !== '') return false;
    const hostname = parsed.hostname.replace(/\.+$/, '').toLowerCase();
    const sub = extractSubdomain(hostname, EDGE_PREVIEW_DOMAIN);
    return Boolean(sub && !RESERVED_SUBDOMAINS.has(sub));
  } catch {
    return false;
  }
}

export function classifyCartRequestOrigin(
  request: Request
): CartRequestOriginClassification {
  const rawOrigin = request.headers.get('origin');
  if (rawOrigin === null) {
    return { kind: 'none' };
  }
  const trimmed = rawOrigin.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null') {
    return { kind: 'invalid' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { kind: 'invalid' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { kind: 'invalid' };
  }
  const originHostWithPort = parsed.host.toLowerCase();
  const reqHostWithPort = requestHostWithPort(request);
  if (reqHostWithPort && originHostWithPort === reqHostWithPort) {
    let requestProtocol: string | null = null;
    try {
      requestProtocol = new URL(request.url).protocol;
    } catch {
      requestProtocol = null;
    }
    if (!requestProtocol || parsed.protocol === requestProtocol) {
      return { kind: 'same-origin' };
    }
  }
  return {
    hostname: parsed.hostname.replace(/\.+$/, '').toLowerCase(),
    kind: 'cross-origin',
    origin: `${parsed.protocol}//${originHostWithPort}`,
    port: parsed.port,
    protocol: parsed.protocol,
  };
}

export function isCartCorsOriginBoundToMerchant(
  originInfo: Extract<
    CartRequestOriginClassification,
    { kind: 'cross-origin' }
  >,
  merchant: CartRouteMerchant,
  options?: {
    environment?: string;
    matchedAliasSlug?: string | null;
  }
): boolean {
  const env = options?.environment ?? process.env.NODE_ENV;
  const slug = merchant.slug.toLowerCase();
  const aliasSlug = options?.matchedAliasSlug?.trim().toLowerCase() || null;

  if (originInfo.protocol === 'https:' && originInfo.port === '') {
    const storeSub = extractSubdomain(
      originInfo.hostname,
      EDGE_STOREFRONT_DOMAIN
    );
    if (storeSub && !RESERVED_SUBDOMAINS.has(storeSub)) {
      return (
        storeSub === slug || (aliasSlug !== null && storeSub === aliasSlug)
      );
    }

    const previewSub = extractSubdomain(
      originInfo.hostname,
      EDGE_PREVIEW_DOMAIN
    );
    if (previewSub && !RESERVED_SUBDOMAINS.has(previewSub)) {
      const previewUuid = extractPreviewMerchantUuid(previewSub);
      if (previewUuid) {
        return previewUuid === merchant.id.toLowerCase();
      }
      if (!previewSub.startsWith('p-')) {
        return previewSub === slug;
      }
      return false;
    }

    const customDomain = merchant.customDomain?.trim().toLowerCase();
    if (customDomain) {
      return (
        stripLeadingWww(originInfo.hostname) === stripLeadingWww(customDomain)
      );
    }
  }

  if (env !== 'production') {
    return (
      originInfo.hostname === 'localhost' ||
      originInfo.hostname === '127.0.0.1' ||
      originInfo.hostname === `${slug}.localhost`
    );
  }
  return false;
}

export async function isCartCorsOriginBoundToMerchantWithAlias(
  originInfo: Extract<
    CartRequestOriginClassification,
    { kind: 'cross-origin' }
  >,
  merchant: CartRouteMerchant,
  options?: {
    environment?: string;
    matchedAliasSlug?: string | null;
    resolveAlias?: (slug: string) => Promise<string | null>;
  }
): Promise<boolean> {
  if (isCartCorsOriginBoundToMerchant(originInfo, merchant, options)) {
    return true;
  }
  if (
    !options?.resolveAlias ||
    originInfo.protocol !== 'https:' ||
    originInfo.port !== ''
  ) {
    return false;
  }
  const storeSub = extractSubdomain(
    originInfo.hostname,
    EDGE_STOREFRONT_DOMAIN
  );
  if (!storeSub || RESERVED_SUBDOMAINS.has(storeSub)) {
    return false;
  }
  const aliased = await options.resolveAlias(storeSub);
  return aliased?.toLowerCase() === merchant.slug.toLowerCase();
}
