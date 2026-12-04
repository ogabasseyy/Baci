import type z from 'zod';
import {
  eventSchema,
  MAX_PRODUCT_SLUG_LENGTH,
  productSchema,
  responseSchema,
} from '../schemas/storefront-agent-ui';

/**
 * Versioned, allowlisted contract between the storefront chat runtime and its
 * trusted renderer. The model never supplies component names, URLs, or event
 * actions directly; server-owned commerce tool results are mapped into this
 * bounded contract first.
 */
export const storefrontAgentUiContract = {
  eventSchema,
  maxEvents: 3,
  maxProductSlugLength: MAX_PRODUCT_SLUG_LENGTH,
  maxProductsPerEvent: 6,
  productSchema,
  mediaType: 'application/vnd.baci.storefront-agent-ui+json',
  viewOnlyCartHeader: 'x-baci-chat-view-only-cart',
  responseSchema,
} as const;

export type StorefrontAgentUiEvent = z.infer<typeof eventSchema>;
export type StorefrontAgentUiProduct = z.infer<typeof productSchema>;
export type StorefrontAgentUiResponse = z.infer<typeof responseSchema>;
