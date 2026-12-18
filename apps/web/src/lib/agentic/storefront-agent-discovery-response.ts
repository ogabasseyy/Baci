import { NextResponse } from 'next/server';
import { AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS } from '@/config/agentic-payment-discovery-cache';
import {
  isStorefrontAgentDiscoveryAllowed,
  type shouldBlockStorefrontAgentDiscovery,
} from '@/lib/storefront-brand-settings';

export function buildAgentDiscoveryDisabledResponse(options?: {
  contentType?: 'application/json' | 'text/markdown' | 'text/plain';
}): NextResponse {
  const headers = {
    ...AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS,
    Vary: 'Accept',
    'X-Robots-Tag': 'noindex, noarchive',
  };

  if (options?.contentType === 'application/json') {
    return NextResponse.json(
      { error: 'Agent discovery is disabled for this storefront.' },
      { status: 404, headers }
    );
  }

  const isMarkdown = options?.contentType === 'text/markdown';
  const body = isMarkdown
    ? '# Agent Discovery Disabled\n\nAgent discovery is disabled for this storefront.\n'
    : 'Agent discovery is disabled for this storefront.';

  return new NextResponse(body, {
    status: 404,
    headers: {
      ...headers,
      'Content-Type': isMarkdown
        ? 'text/markdown; charset=utf-8'
        : 'text/plain; charset=utf-8',
    },
  });
}

export function buildAgentDiscoveryUnavailableResponse(options?: {
  contentType?: 'application/json' | 'text/markdown' | 'text/plain';
}): NextResponse {
  const headers = {
    ...AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS,
    'Retry-After': '60',
    Vary: 'Accept',
    'X-Robots-Tag': 'noarchive',
  };

  if (options?.contentType === 'application/json') {
    return NextResponse.json(
      { error: 'Storefront discovery is temporarily unavailable.' },
      { status: 503, headers }
    );
  }

  const isMarkdown = options?.contentType === 'text/markdown';
  const body = isMarkdown
    ? '# Temporarily Unavailable\n\nStorefront discovery is temporarily unavailable.\n'
    : 'Storefront discovery is temporarily unavailable.';

  return new NextResponse(body, {
    status: 503,
    headers: {
      ...headers,
      'Content-Type': isMarkdown
        ? 'text/markdown; charset=utf-8'
        : 'text/plain; charset=utf-8',
    },
  });
}

/**
 * Returns the appropriate fail-closed response for storefront agent-discovery
 * endpoints, distinguishing retryable transient lookup failures (503 no-store)
 * from permanent unpublished/opted-out blocks (404 no-store).
 */
export function buildStorefrontAgentDiscoveryGateResponse(
  context: Parameters<typeof shouldBlockStorefrontAgentDiscovery>[0],
  options?: {
    contentType?: 'application/json' | 'text/markdown' | 'text/plain';
  }
): NextResponse | null {
  if (!context.isStorefrontHost) {
    return null;
  }
  if (context.lookupFailed) {
    return buildAgentDiscoveryUnavailableResponse(options);
  }
  if (
    !context.merchant ||
    !isStorefrontAgentDiscoveryAllowed(context.merchant)
  ) {
    return buildAgentDiscoveryDisabledResponse(options);
  }
  return null;
}
