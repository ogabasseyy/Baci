import type z from 'zod';
import { MAX_PRODUCT_SLUG_LENGTH } from '../constants/max-product-slug-length';
import { responseSchema } from '../schemas/storefront-agent-ui';
import { eventSchema } from '../schemas/storefront-agent-ui-event';
import { productSchema } from '../schemas/storefront-agent-ui-product';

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
  actionHeader: 'x-baci-chat-action',
  santaLetterHeader: 'x-baci-santa-letter',
  writeSantaLetter: 'write_santa_letter',
  verifiedSourcesHeader: 'x-baci-chat-verified-sources',
  productSelectionHeader: 'x-baci-chat-product-selection',
  viewOnlyCartHeader: 'x-baci-chat-view-only-cart',
  responseSchema,
} as const;

export type StorefrontAgentUiEvent = z.infer<typeof eventSchema>;
export type StorefrontAgentUiProduct = z.infer<typeof productSchema>;
export type StorefrontAgentUiResponse = z.infer<typeof responseSchema>;
