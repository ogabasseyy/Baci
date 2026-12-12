import type {
  CartItemIdentity,
  CartLine,
  CartSnapshot,
} from '@baci/shared/cart';
import type { SantaWishOffer } from '@baci/shared/lib/santa-wish-offer';
import { isValidUuid } from '@baci/shared/lib/uuid';

export interface PersistedWebSantaBeforeFence {
  cartId: string;
  merchantId: string;
  currency: string;
  version: number;
  lineIds: string[];
  hasProduct: boolean;
}

export interface PersistedWebSantaSent {
  kind: 'sent';
  merchantId: string;
  cartId: string;
  cookieEpoch: string | null | undefined;
  operationId: string;
  sentAt?: number;
  before: PersistedWebSantaBeforeFence;
  offer: SantaWishOffer;
}

export interface PersistedWebSantaCleanup {
  kind: 'cleanup';
  merchantId: string;
  cartId: string;
  cookieEpoch: string | null | undefined;
  operationId: string;
  receipt: CartSnapshot;
  line: CartLine;
}

export type PersistedWebSantaRecovery =
  | PersistedWebSantaSent
  | PersistedWebSantaCleanup;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isFiniteNonNeg(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isValidItem(value: unknown): value is CartItemIdentity {
  return isRecord(value) && isNonEmptyString(value.productId);
}

function isValidLine(value: unknown): value is CartLine {
  return (
    isRecord(value) &&
    isNonEmptyString(value.id) &&
    isValidItem(value.item) &&
    typeof value.quantity === 'number' &&
    Number.isInteger(value.quantity) &&
    value.quantity >= 1 &&
    isFiniteNonNeg(value.unitPriceMinor) &&
    isFiniteNonNeg(value.lineTotalMinor)
  );
}

function isValidSnapshot(value: unknown): value is CartSnapshot {
  return (
    isRecord(value) &&
    isNonEmptyString(value.cartId) &&
    isNonEmptyString(value.merchantId) &&
    isNonEmptyString(value.state) &&
    typeof value.version === 'number' &&
    Number.isInteger(value.version) &&
    value.version >= 1 &&
    isNonEmptyString(value.currency) &&
    Array.isArray(value.lines) &&
    value.lines.every(isValidLine)
  );
}

function isValidBeforeFence(
  value: unknown
): value is PersistedWebSantaBeforeFence {
  return (
    isRecord(value) &&
    isNonEmptyString(value.cartId) &&
    isNonEmptyString(value.merchantId) &&
    isNonEmptyString(value.currency) &&
    typeof value.version === 'number' &&
    Number.isInteger(value.version) &&
    value.version >= 1 &&
    Array.isArray(value.lineIds) &&
    value.lineIds.every(isNonEmptyString) &&
    typeof value.hasProduct === 'boolean'
  );
}

function isValidOffer(value: unknown): value is SantaWishOffer {
  return (
    isRecord(value) &&
    isNonEmptyString(value.productId) &&
    (value.santaOfferId === undefined ||
      (typeof value.santaOfferId === 'string' &&
        isValidUuid(value.santaOfferId))) &&
    isNonEmptyString(value.slug) &&
    isNonEmptyString(value.name) &&
    isNonEmptyString(value.currency) &&
    isFiniteNonNeg(value.catalogPrice) &&
    isFiniteNonNeg(value.grantedPrice) &&
    isNonEmptyString(value.expiresAt) &&
    Number.isFinite(Date.parse(value.expiresAt))
  );
}

export function isValidSantaRecovery(
  value: unknown
): value is PersistedWebSantaRecovery {
  if (
    !isRecord(value) ||
    !isNonEmptyString(value.merchantId) ||
    !isNonEmptyString(value.cartId) ||
    !isNonEmptyString(value.operationId)
  ) {
    return false;
  }
  if (value.kind === 'sent') {
    return (
      (value.sentAt === undefined || isFiniteNonNeg(value.sentAt)) &&
      isValidBeforeFence(value.before) &&
      isValidOffer(value.offer)
    );
  }
  if (value.kind === 'cleanup') {
    return isValidSnapshot(value.receipt) && isValidLine(value.line);
  }
  return false;
}
