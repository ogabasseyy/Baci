import { isValidUuid } from '@/lib/sanitize-core';

export interface QuoteCartItemSource {
  id?: string | number;
  product_id?: string | number;
  name: string;
  quantity: number;
  price: number;
  negotiatedPrice?: number;
  quizAwardId?: string;
  quizVoucherToken?: string;
}

export interface ClientQuoteItemPayload {
  product_id?: string;
  name: string;
  quantity: number;
  weight: number;
  value: number;
}

/** Return the item product UUID when valid so quote schemas never reject synthetic client ids. */
export function resolveQuoteItemProductId(
  item: Pick<QuoteCartItemSource, 'id' | 'product_id'>
): string | undefined {
  const candidate = item.product_id ?? item.id;
  if (candidate === undefined || candidate === null) return undefined;
  const trimmed = String(candidate).trim();
  return trimmed && isValidUuid(trimmed) ? trimmed : undefined;
}

/** Match order-time item valuation, including zero-valued quiz vouchers. */
export function resolveQuoteItemValue(
  item: Pick<
    QuoteCartItemSource,
    'price' | 'negotiatedPrice' | 'quizAwardId' | 'quizVoucherToken'
  >
): number {
  const hasQuizVoucher = Boolean(item.quizAwardId && item.quizVoucherToken);
  return hasQuizVoucher ? 0 : (item.negotiatedPrice ?? item.price);
}

/** Map a storefront cart item to the quote-request item payload expected by `/api/shipping/quotes`. */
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
