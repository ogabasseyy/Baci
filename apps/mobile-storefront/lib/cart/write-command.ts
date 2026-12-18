import type {
  CartCommand,
  CartInputLine,
  CartSnapshot,
} from '@baci/shared/cart';
import { exactSantaMinorUnits } from '@baci/shared/lib';
import { isNativeLineAssuranceEligible } from '@/stores/cart-assurance-default';
import type { SharedCartWrite } from '@/stores/shared-cart-writer';
import { nativeCartInput } from './display';
import { NativeCartError } from './shared-cart-client';
export function snapshotInputLines(snapshot: CartSnapshot): CartInputLine[] {
  return snapshot.lines.map((line) => ({
    item: line.item,
    quantity: line.quantity,
    voucherToken: line.voucherToken,
    voucherAwardId: line.voucherAwardId,
    ...(line.isSantaOffer ? { isSantaOffer: true } : {}),
    negotiatedUnitPriceMinor: line.negotiatedUnitPriceMinor,
    negotiationStatus: line.negotiationStatus,
    hasAssurance: line.hasAssurance,
  }));
}
export function nativeWriteCommand(
  action: SharedCartWrite,
  snapshot: CartSnapshot,
  pinnedSantaLineIds?: ReadonlySet<string>
): CartCommand | null {
  if (action.type === 'add') {
    const offer = action.exclusiveOffer;
    if (
      offer &&
      (snapshot.currency !== offer.currency ||
        !(Date.parse(offer.expiresAt) > Date.now()) ||
        action.item.quantity !== 1 ||
        exactSantaMinorUnits(action.item.price) === null ||
        exactSantaMinorUnits(
          action.item.negotiatedPrice ?? action.item.price
        ) === null ||
        snapshot.lines.some(
          (line) => line.item.productId === action.item.product_id
        ))
    ) {
      throw new NativeCartError('invalid_item');
    }
    const line = nativeCartInput(action.item);
    return offer
      ? { type: 'add', ...line, isSantaOffer: true }
      : { type: 'add', ...line };
  }
  if (action.type === 'clear') return { type: 'clear' };
  if (action.type === 'assurance') {
    const line = snapshot.lines.find((entry) => entry.id === action.id);
    if (!line) return null;
    if (
      action.expectedNegotiatedUnitPriceMinor !== undefined &&
      line.negotiatedUnitPriceMinor !== action.expectedNegotiatedUnitPriceMinor
    ) {
      return null;
    }
    const nextHasAssurance =
      action.hasAssurance !== undefined
        ? action.hasAssurance
        : !line.hasAssurance;
    if (Boolean(line.hasAssurance) === nextHasAssurance) return null;
    return {
      type: 'set_assurance',
      lineId: action.id,
      hasAssurance: nextHasAssurance,
    };
  }
  if (action.type === 'remove' || action.type === 'quantity') {
    const existingLine = snapshot.lines.find((line) => line.id === action.id);
    if (!existingLine) return null;
    if (action.type === 'remove' || action.quantity <= 0)
      return { type: 'remove', lineId: action.id };
    if (
      action.quantity > 1 &&
      (existingLine.isSantaOffer || pinnedSantaLineIds?.has(action.id))
    )
      return null;
    return {
      type: 'set_quantity',
      lineId: action.id,
      quantity: action.quantity,
    };
  }
  if (action.type === 'negotiate' || action.type === 'clear_negotiation') {
    const index = snapshot.lines.findIndex((line) => line.id === action.id);
    if (index < 0) return null;
    const price =
      action.type === 'negotiate' ? Math.round(action.price * 100) : null;
    if (price !== null && (!Number.isSafeInteger(price) || price < 0))
      throw new NativeCartError('invalid_request');
    return {
      type: 'set_negotiated_price',
      lineId: action.id,
      negotiatedUnitPriceMinor: price,
    };
  }
  if (action.type === 'negotiate_group') {
    const total = Math.round(action.total * 100);
    const original = snapshot.lines.reduce(
      (sum, line) => sum + line.lineTotalMinor,
      0
    );
    if (!Number.isSafeInteger(total) || total < 0 || original <= 0)
      throw new NativeCartError('invalid_request');
    return {
      type: 'replace',
      lines: snapshotInputLines(snapshot).map((line, index) => {
        const snapshotLine = snapshot.lines[index];
        const nextNegotiatedUnitPriceMinor = Math.round(
          ((snapshotLine.negotiatedUnitPriceMinor ??
            snapshotLine.unitPriceMinor) *
            total) /
            original
        );
        const nextHasAssurance = line.hasAssurance
          ? isNativeLineAssuranceEligible(
              {
                ...action.lineAssuranceMeta?.[snapshotLine.id],
                price: snapshotLine.unitPriceMinor / 100,
                voucher_token: snapshotLine.voucherToken,
                voucher_award_id: snapshotLine.voucherAwardId,
              },
              nextNegotiatedUnitPriceMinor / 100
            )
          : line.hasAssurance;
        return {
          ...line,
          negotiatedUnitPriceMinor: nextNegotiatedUnitPriceMinor,
          negotiationStatus: 'accepted',
          ...(nextHasAssurance !== undefined
            ? { hasAssurance: nextHasAssurance }
            : {}),
        };
      }),
    };
  }
  return null;
}
