import type { CartLine, CartSnapshot } from '@baci/shared/cart';
import { santaMinorUnits } from '@baci/shared/lib';
import type { PersistedWebSantaSent } from './santa-recovery-validation';

const SENT_IN_FLIGHT_GRACE_MS = 60_000;

function isSentFenceExpired(
  record: PersistedWebSantaSent,
  now = Date.now()
): boolean {
  const offerExpiresAt = Date.parse(record.offer.expiresAt);
  if (
    Number.isFinite(offerExpiresAt) &&
    now > offerExpiresAt + SENT_IN_FLIGHT_GRACE_MS
  ) {
    return true;
  }
  return (
    typeof record.sentAt === 'number' &&
    now > record.sentAt + SENT_IN_FLIGHT_GRACE_MS
  );
}

function findOwnAddedLine(
  snapshot: CartSnapshot,
  productId: string,
  beforeLineIds: readonly string[],
  hasProduct: boolean
): CartLine | null {
  if (hasProduct) return null;
  const matching = snapshot.lines.filter(
    (line) => line.item.productId === productId
  );
  const added = matching[0];
  if (
    matching.length !== 1 ||
    !added ||
    beforeLineIds.includes(added.id) ||
    snapshot.lines.filter((line) => line.id === added.id).length !== 1
  ) {
    return null;
  }
  return added;
}

function isProvenSentSantaLine(
  added: CartLine,
  record: PersistedWebSantaSent
): boolean {
  if (
    added.isSantaOffer !== true ||
    added.santaOperationId !== record.operationId ||
    added.quantity !== 1 ||
    added.voucherToken !== undefined ||
    added.voucherAwardId !== undefined
  ) {
    return false;
  }
  const isDiscounted = record.offer.grantedPrice < record.offer.catalogPrice;
  return isDiscounted
    ? added.negotiatedUnitPriceMinor ===
        santaMinorUnits(record.offer.grantedPrice)
    : added.negotiatedUnitPriceMinor === undefined;
}

/**
 * A persisted send is not a receipt. After the grace period another tab
 * may have added the same product, even with the same reusable grant.
 * Discard only the old send, never the shopper's current line.
 */
export function resolveSentSantaRecovery(
  snapshot: CartSnapshot,
  record: PersistedWebSantaSent
): CartLine | 'wait' | null {
  if (snapshot.version < record.before.version) return 'wait';
  if (isSentFenceExpired(record)) return null;
  if (snapshot.version === record.before.version) return 'wait';
  if (snapshot.currency !== record.offer.currency) return null;
  const line = findOwnAddedLine(
    snapshot,
    record.offer.productId,
    record.before.lineIds,
    record.before.hasProduct
  );
  if (!line || !isProvenSentSantaLine(line, record)) return null;
  if (
    line.santaOfferId !== undefined &&
    line.santaOfferId !== record.offer.santaOfferId
  )
    return null;
  // Committed snapshots omit the grant. A full-price line has no
  // negotiated amount to distinguish it from a newer offer.
  const catalog = line.catalogUnitPriceMinor ?? line.unitPriceMinor;
  if (
    line.santaOfferId === undefined &&
    catalog !== santaMinorUnits(record.offer.catalogPrice)
  )
    return null;
  return line;
}
