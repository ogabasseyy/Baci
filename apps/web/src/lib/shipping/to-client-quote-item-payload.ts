import {
  type QuoteCartItemSource,
  resolveQuoteItemProductId,
} from './resolve-quote-item-product-id';
import { resolveQuoteItemValue } from './resolve-quote-item-value';

export type { QuoteCartItemSource } from './resolve-quote-item-product-id';

export interface ClientQuoteItemPayload {
  product_id?: string;
  name: string;
  quantity: number;
  weight: number;
  value: number;
}

/**
 * Map a storefront cart item to the quote-request item payload expected by
 * `/api/shipping/quotes`.
 */
export function toClientQuoteItemPayload(
  item: QuoteCartItemSource
): ClientQuoteItemPayload {
  const productId = resolveQuoteItemProductId(item);
  return {
    ...(productId ? { product_id: productId } : {}),
    name: item.name,
    quantity: item.quantity,
    weight: 1,
    value: resolveQuoteItemValue(item),
  };
}
