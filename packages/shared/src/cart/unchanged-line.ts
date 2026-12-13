import { cartLineIdentity } from './line-identity';
import type { CartLine, CartSnapshot } from './types';

/** An unrelated cart edit may advance the version without changing this line. */
export function findUnchangedCartLine(
  current: CartSnapshot,
  receipt: CartSnapshot,
  original: CartLine
): CartLine | undefined {
  if (
    current.state !== 'active' ||
    current.cartId !== receipt.cartId ||
    current.merchantId !== receipt.merchantId ||
    current.currency !== receipt.currency ||
    current.checkoutSessionId !== receipt.checkoutSessionId
  ) {
    return undefined;
  }

  const matches = current.lines.filter((line) => line.id === original.id);
  const [line] = matches;
  if (matches.length !== 1 || !line) return undefined;

  if (
    cartLineIdentity(line.item) !== cartLineIdentity(original.item) ||
    line.quantity !== original.quantity ||
    line.unitPriceMinor !== original.unitPriceMinor ||
    line.catalogUnitPriceMinor !== original.catalogUnitPriceMinor ||
    line.lineTotalMinor !== original.lineTotalMinor ||
    line.negotiatedUnitPriceMinor !== original.negotiatedUnitPriceMinor ||
    line.negotiationStatus !== original.negotiationStatus ||
    line.voucherToken !== original.voucherToken ||
    line.voucherAwardId !== original.voucherAwardId ||
    line.hasAssurance !== original.hasAssurance ||
    line.assuranceRate !== original.assuranceRate ||
    line.santaOperationId !== original.santaOperationId ||
    Boolean(line.isSantaOffer) !== Boolean(original.isSantaOffer)
  ) {
    return undefined;
  }
  return line;
}
