import type { ProductConditionLabelPreset } from '@baci/shared/lib/product-condition';
import {
  normalizeStorefrontBrandSettings,
  type SeoTitleSeparator,
  type StorefrontBrandSettings,
} from '@baci/shared/lib/storefront-brand-settings';
import { NextResponse } from 'next/server';
import { AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS } from '@/config/agentic-payment-discovery-cache';

export interface StorefrontBrandSettingsMerchantLike {
  business_name?: string | null;
  is_published?: boolean | null;
  slug?: string | null;
  storefront_brand_settings?: StorefrontBrandSettings | null;
}

export function getNormalizedStorefrontBrandSettings(
  merchant?: StorefrontBrandSettingsMerchantLike | null
): StorefrontBrandSettings {
  return normalizeStorefrontBrandSettings(merchant?.storefront_brand_settings);
}

/**
 * Resolves the storefront condition display preset. Explicit merchant
 * overrides always win; Ogabassey defaults to `'nigerian_electronics'`, while
 * all other merchants default to `'standard'`.
 */
export function resolveStorefrontConditionLabelPreset(
  merchant?: Pick<
    StorefrontBrandSettingsMerchantLike,
    'slug' | 'storefront_brand_settings'
  > | null
): ProductConditionLabelPreset {
  const settings = getNormalizedStorefrontBrandSettings(merchant);
  if (settings.condition_label_preset) {
    return settings.condition_label_preset;
  }
  return merchant?.slug?.trim().toLowerCase() === 'ogabassey'
    ? 'nigerian_electronics'
    : 'standard';
}

/**
 * Resolves the configured SEO title separator (`'|'`, `'—'`, or `'-'`),
 * defaulting to `'|'` when the merchant has not chosen one.
 */
export function resolveStorefrontSeoTitleSeparator(
  merchant?: StorefrontBrandSettingsMerchantLike | null
): SeoTitleSeparator {
  return (
    getNormalizedStorefrontBrandSettings(merchant).seo_title_separator ?? '|'
  );
}

/**
 * Returns only an explicit merchant-authored SEO title separator, allowing
 * homepage fallbacks to keep their default `'—'` separator unless overridden.
 */
export function resolveExplicitStorefrontSeoTitleSeparator(
  merchant?: StorefrontBrandSettingsMerchantLike | null
): SeoTitleSeparator | undefined {
  return getNormalizedStorefrontBrandSettings(merchant).seo_title_separator;
}

export function resolveStorefrontChatBrandSettings(
  merchant?: StorefrontBrandSettingsMerchantLike | null
): {
  assistantName?: string;
  errorFallback?: string;
  greeting?: string;
  merchantName?: string;
} {
  const settings = getNormalizedStorefrontBrandSettings(merchant);
  return {
    assistantName: settings.assistant_name,
    errorFallback: settings.chat_fallback_copy,
    greeting: settings.chat_greeting,
    merchantName: merchant?.business_name?.trim() || undefined,
  };
}

export function resolveStorefrontZeroResultCopy(
  merchant?: StorefrontBrandSettingsMerchantLike | null
): {
  body?: string;
  heading?: string;
  merchantName?: string;
} {
  const settings = getNormalizedStorefrontBrandSettings(merchant);
  return {
    body: settings.zero_result_body,
    heading: settings.zero_result_heading,
    merchantName: merchant?.business_name?.trim() || undefined,
  };
}

export function resolveStorefrontNegotiationBrandCopy(
  merchant?: Pick<
    StorefrontBrandSettingsMerchantLike,
    'storefront_brand_settings'
  > | null
): {
  nonNegotiableMessage?: string;
  processingMessage?: string;
} {
  const settings = getNormalizedStorefrontBrandSettings(merchant);
  return {
    nonNegotiableMessage: settings.negotiation_non_negotiable_copy,
    processingMessage: settings.negotiation_processing_copy,
  };
}

export function resolveStorefrontLlmsSummary(
  merchant?: Pick<
    StorefrontBrandSettingsMerchantLike,
    'storefront_brand_settings'
  > | null
): string | undefined {
  return getNormalizedStorefrontBrandSettings(merchant).llms_summary;
}

export function isStorefrontAgentDiscoveryAllowed(
  merchant?: Pick<
    StorefrontBrandSettingsMerchantLike,
    'is_published' | 'storefront_brand_settings'
  > | null
): boolean {
  if (merchant?.is_published !== true) {
    return false;
  }

  const rawSettings = merchant.storefront_brand_settings as unknown;
  if (
    rawSettings &&
    typeof rawSettings === 'object' &&
    !Array.isArray(rawSettings) &&
    'allow_agent_discovery' in rawSettings
  ) {
    const rawFlag = (rawSettings as Record<string, unknown>)
      .allow_agent_discovery;
    if (rawFlag !== undefined && rawFlag !== true) {
      return false;
    }
  }

  return (
    getNormalizedStorefrontBrandSettings(merchant).allow_agent_discovery !==
    false
  );
}

/**
 * Fail-closed gate for storefront agent-discovery endpoints:
 * - Platform hosts (`isStorefrontHost === false`) have no tenant opt-out.
 * - Storefront hosts fail closed whenever tenant lookup fails, resolves to no
 *   merchant, or resolves to an unpublished storefront (whose brand settings
 *   are redacted by snapshot normalization).
 * - Published storefront merchants are gated on `allow_agent_discovery !== false`.
 */
export function shouldBlockStorefrontAgentDiscovery(context: {
  isStorefrontHost: boolean;
  lookupFailed?: boolean;
  merchant?: Pick<
    StorefrontBrandSettingsMerchantLike,
    'is_published' | 'storefront_brand_settings'
  > | null;
}): boolean {
  if (!context.isStorefrontHost) {
    return false;
  }

  if (context.lookupFailed || !context.merchant) {
    return true;
  }

  return !isStorefrontAgentDiscoveryAllowed(context.merchant);
}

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
