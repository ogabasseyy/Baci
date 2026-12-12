import { describe, expect, it } from 'vitest';
import {
  isNonEmptyString,
  isRecord,
  isValidSantaRecovery,
} from './santa-recovery-validation';
import {
  makeProviderCartLine,
  makeProviderSnapshot,
  PROVIDER_MERCHANT_ID,
} from './storefront-cart-provider.test-support';

const baseSent = {
  kind: 'sent',
  merchantId: PROVIDER_MERCHANT_ID,
  cartId: 'cart-1',
  cookieEpoch: 'epoch-1',
  operationId: 'op-1',
  sentAt: 1_700_000_000_000,
  before: {
    cartId: 'cart-1',
    merchantId: PROVIDER_MERCHANT_ID,
    currency: 'NGN',
    version: 3,
    lineIds: [],
    hasProduct: false,
  },
  offer: {
    productId: 'prod-1',
    slug: 'phone',
    name: 'Phone',
    currency: 'NGN',
    catalogPrice: 100,
    grantedPrice: 98,
    expiresAt: '2099-01-01T00:00:00.000Z',
  },
};

describe('santa-recovery-validation', () => {
  it('identifies records and non-empty strings', () => {
    expect(isRecord({ ok: true })).toBe(true);
    expect(isRecord(null)).toBe(false);
    expect(isRecord('str')).toBe(false);
    expect(isNonEmptyString('a')).toBe(true);
    expect(isNonEmptyString('')).toBe(false);
  });

  it('validates persisted sent recovery records with valid or omitted sentAt', () => {
    expect(isValidSantaRecovery(baseSent)).toBe(true);
    const { sentAt: _omitted, ...withoutSentAt } = baseSent;
    expect(isValidSantaRecovery(withoutSentAt)).toBe(true);
  });

  it('rejects malformed sent recovery records', () => {
    expect(
      isValidSantaRecovery({
        ...baseSent,
        offer: { ...baseSent.offer, santaOfferId: 'bad' },
      })
    ).toBe(false);
    expect(isValidSantaRecovery(null)).toBe(false);
    expect(isValidSantaRecovery({ ...baseSent, kind: 'unknown' })).toBe(false);
    expect(isValidSantaRecovery({ ...baseSent, sentAt: -1 })).toBe(false);
    expect(isValidSantaRecovery({ ...baseSent, sentAt: 'bad' })).toBe(false);
    expect(
      isValidSantaRecovery({
        ...baseSent,
        before: { ...baseSent.before, version: 0 },
      })
    ).toBe(false);
    expect(
      isValidSantaRecovery({
        ...baseSent,
        offer: { ...baseSent.offer, expiresAt: 'invalid-date' },
      })
    ).toBe(false);
  });

  it('validates persisted cleanup recovery records', () => {
    const line = makeProviderCartLine();
    const receipt = makeProviderSnapshot({ version: 4, lines: [line] });
    const cleanup = {
      kind: 'cleanup',
      merchantId: PROVIDER_MERCHANT_ID,
      cartId: 'cart-1',
      cookieEpoch: null,
      operationId: 'op-clean',
      receipt,
      line,
    };
    expect(isValidSantaRecovery(cleanup)).toBe(true);
    expect(
      isValidSantaRecovery({
        ...cleanup,
        line: { ...line, quantity: 0 },
      })
    ).toBe(false);
  });
});
