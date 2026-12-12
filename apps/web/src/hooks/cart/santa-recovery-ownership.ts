import type { CartLine, CartSnapshot } from '@baci/shared/cart';
import type { PersistedWebSantaSent } from './santa-recovery-validation';

const SENT_IN_FLIGHT_GRACE_MS = 60_000;

export function isSentFenceExpired(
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

/**
 * The grace period applies while the add has no receipt. A committed
 * operation belongs to the same principal and line even when the price has
 * since changed. The caller validates its price before keeping it.
 */
export function resolveSentSantaRecovery(
  snapshot: CartSnapshot,
  record: PersistedWebSantaSent
): CartLine | 'wait' | null {
  const { before, offer, operationId } = record;
  if (snapshot.version < before.version) return 'wait';
  if (snapshot.version === before.version)
    return isSentFenceExpired(record) ? null : 'wait';
  if (before.hasProduct || snapshot.currency !== offer.currency) return null;
  const matching = snapshot.lines.filter(
    (line) => line.santaOperationId === operationId
  );
  const line = matching[0];
  if (
    matching.length !== 1 ||
    !line ||
    !line.isSantaOffer ||
    line.item.productId !== offer.productId ||
    (line.santaOfferId !== undefined &&
      line.santaOfferId !== offer.santaOfferId) ||
    line.quantity !== 1 ||
    line.voucherToken !== undefined ||
    line.voucherAwardId !== undefined ||
    before.lineIds.includes(line.id) ||
    snapshot.lines.some((other) => other !== line && other.id === line.id)
  )
    return null;
  return line;
}
