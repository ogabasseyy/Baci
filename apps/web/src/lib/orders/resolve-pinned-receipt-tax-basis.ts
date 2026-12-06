export function resolvePinnedReceiptTaxBasis(input: {
  taxBasis?: 'exclusive' | 'inclusive' | null;
  total: number;
  subtotal: number;
  shippingFee: number;
  giftWrappingFee?: number;
  discountAmount: number;
  taxAmount: number;
}): 'exclusive' | 'inclusive' | undefined {
  if (input.taxBasis) {
    return input.taxBasis;
  }
  if (!Number.isFinite(input.taxAmount) || input.taxAmount <= 0) {
    return undefined;
  }
  const pretax =
    input.subtotal +
    input.shippingFee +
    (input.giftWrappingFee ?? 0) -
    input.discountAmount;
  if (!Number.isFinite(input.total) || !Number.isFinite(pretax)) {
    return undefined;
  }
  const totalMinor = Math.round(input.total * 100);
  const pretaxMinor = Math.round(pretax * 100);
  const exclusiveMinor = Math.round((pretax + input.taxAmount) * 100);
  const isInclusive = totalMinor === pretaxMinor;
  const isExclusive = totalMinor === exclusiveMinor;
  if (isInclusive && !isExclusive) {
    return 'inclusive';
  }
  if (isExclusive && !isInclusive) {
    return 'exclusive';
  }
  return undefined;
}
