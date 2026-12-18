/**
 * Resolve the effective unit Naira value for a quote item, matching server
 * checkout semantics for quiz vouchers (`0`) and negotiated prices.
 */
export function resolveQuoteItemValue(item: {
  price: number;
  negotiatedPrice?: number;
  quizAwardId?: unknown;
  quizVoucherToken?: unknown;
}): number {
  if (item.quizAwardId && item.quizVoucherToken) {
    return 0;
  }
  return item.negotiatedPrice ?? item.price;
}
