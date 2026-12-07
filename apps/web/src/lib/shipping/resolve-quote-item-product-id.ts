import { isValidUuid } from '@baci/shared/lib/uuid';

export interface QuoteCartItemSource {
  id?: unknown;
  product_id?: unknown;
  name: string;
  quantity: number;
  price: number;
  negotiatedPrice?: number;
  quizAwardId?: unknown;
  quizVoucherToken?: unknown;
}

/**
 * Resolve a valid catalog product UUID from a client cart item, avoiding
 * synthetic cart identifiers such as `prod-1` or `offer-...`.
 */
export function resolveQuoteItemProductId(
  item: Pick<QuoteCartItemSource, 'id' | 'product_id'>
): string | undefined {
  const candidate = item.product_id ?? item.id;
  if (typeof candidate !== 'string') return undefined;
  const trimmed = candidate.trim();
  return trimmed && isValidUuid(trimmed) ? trimmed : undefined;
}
