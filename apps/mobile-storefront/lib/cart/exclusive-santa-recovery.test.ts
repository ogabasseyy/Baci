import type { CartSnapshot } from '@baci/shared/cart';
import {
  buildExclusiveOfferRecoveryMeta,
  buildSantaCleanupRecoveryMeta,
  createExclusiveAddTracker,
  type ExclusiveSantaAddOffer,
  extractPersistedExclusiveAdd,
  extractPersistedSantaCleanup,
  isExclusiveOfferExpired,
} from './exclusive-santa-recovery';

const validMerchantId = '11111111-1111-4111-8111-111111111111';
const validCartId = '22222222-2222-4222-8222-222222222222';
const existingProductId = '33333333-3333-4333-8333-333333333333';
const offeredProductId = '44444444-4444-4444-8444-444444444444';
const futureExpiry = '2099-01-01T00:00:00.000Z';

const baseLine = {
  id: 'line-1',
  item: { productId: existingProductId },
  quantity: 1,
  catalogUnitPriceMinor: 500_000,
  unitPriceMinor: 500_000,
  lineTotalMinor: 500_000,
};

const beforeSnapshot = {
  cartId: validCartId,
  merchantId: validMerchantId,
  state: 'active',
  version: 3,
  currency: 'NGN',
  lines: [baseLine],
  subtotalMinor: 500_000,
  totalMinor: 500_000,
  estimatedTotals: false,
  expiresAt: futureExpiry,
} as unknown as CartSnapshot;

const offer: ExclusiveSantaAddOffer = {
  currency: 'NGN',
  expiresAt: futureExpiry,
  item: {
    product_id: offeredProductId,
    slug: 'phone',
    name: 'Phone',
    price: 100_000,
    quantity: 1,
    negotiatedPrice: 98_000,
    negotiationStatus: 'accepted',
  },
};

describe('isExclusiveOfferExpired', () => {
  const cutoff = Date.parse('2026-12-26T00:00:00.000Z');

  it('returns false only when the timestamp is strictly after now', () => {
    expect(isExclusiveOfferExpired('2026-12-26T00:00:01.000Z', cutoff)).toBe(
      false
    );
    expect(isExclusiveOfferExpired('2026-12-26T00:00:00.000Z', cutoff)).toBe(
      true
    );
    expect(isExclusiveOfferExpired('2026-12-25T23:59:59.000Z', cutoff)).toBe(
      true
    );
    expect(isExclusiveOfferExpired('not-a-date', cutoff)).toBe(true);
  });
});

describe('createExclusiveAddTracker', () => {
  it('consumes matching operation ids once and ignores non-matching ids', () => {
    const tracker = createExclusiveAddTracker();
    tracker.track('op-1', offer, beforeSnapshot);
    expect(tracker.consume('op-other')).toBeNull();
    expect(tracker.consume('op-1')).toEqual({
      operationId: 'op-1',
      offer,
      before: beforeSnapshot,
    });
    expect(tracker.consume('op-1')).toBeNull();
  });

  it('clears matching operation ids without clearing newer operations', () => {
    const tracker = createExclusiveAddTracker();
    tracker.track('op-1', offer, beforeSnapshot);
    tracker.clear('op-other');
    expect(tracker.consume('op-1')).not.toBeNull();
  });
});

describe('buildExclusiveOfferRecoveryMeta & extractPersistedExclusiveAdd', () => {
  it('builds recovery metadata including expiry and extracts the cold-start fence', () => {
    const meta = buildExclusiveOfferRecoveryMeta(offer, beforeSnapshot);
    expect(meta).toEqual({
      productId: offeredProductId,
      currency: 'NGN',
      catalogUnitPriceMinor: 10_000_000,
      offeredUnitPriceMinor: 9_800_000,
      discounted: true,
      beforeLineIds: ['line-1'],
      expiresAt: futureExpiry,
    });

    expect(
      extractPersistedExclusiveAdd(
        {
          kind: 'command',
          cartId: validCartId,
          input: {
            operationId: 'op-1',
            expectedVersion: 3,
            command: {
              type: 'add',
              item: { productId: offeredProductId },
              quantity: 1,
            },
          },
          exclusiveOffer: meta,
        },
        validMerchantId
      )
    ).toEqual({
      meta,
      before: {
        cartId: validCartId,
        merchantId: validMerchantId,
        version: 3,
        lineIds: ['line-1'],
        hasProduct: false,
      },
    });
  });

  it('returns null when expiry is invalid or amounts have sub-kobo precision', () => {
    expect(
      buildExclusiveOfferRecoveryMeta(
        { ...offer, expiresAt: 'invalid-date' },
        beforeSnapshot
      )
    ).toBeNull();
    expect(
      buildExclusiveOfferRecoveryMeta(
        {
          ...offer,
          item: { ...offer.item, negotiatedPrice: 98_000.004 },
        },
        beforeSnapshot
      )
    ).toBeNull();
  });

  it('returns null for non-exclusive or malformed pending bodies', () => {
    expect(extractPersistedExclusiveAdd(null, validMerchantId)).toBeNull();
    expect(
      extractPersistedExclusiveAdd(
        {
          kind: 'command',
          cartId: validCartId,
          input: {
            operationId: 'op-1',
            expectedVersion: 3,
            command: { type: 'clear' },
          },
        },
        validMerchantId
      )
    ).toBeNull();
    expect(
      extractPersistedExclusiveAdd(
        {
          kind: 'command',
          cartId: validCartId,
          input: {
            operationId: 'op-1',
            expectedVersion: 3,
            command: {
              type: 'add',
              item: { productId: offeredProductId },
              quantity: 1,
            },
          },
          exclusiveOffer: {
            productId: offeredProductId,
            currency: 'NGN',
            catalogUnitPriceMinor: 10_000_000,
            offeredUnitPriceMinor: 9_800_000,
            discounted: true,
            beforeLineIds: ['line-1'],
          },
        },
        validMerchantId
      )
    ).toBeNull();
  });
});

describe('buildSantaCleanupRecoveryMeta & extractPersistedSantaCleanup', () => {
  const rejectedLine = {
    id: 'offer-line',
    isSantaOffer: true,
    santaOperationId: 'original-santa-add',
    item: { productId: offeredProductId },
    quantity: 1,
    catalogUnitPriceMinor: 10_000_000,
    unitPriceMinor: 10_000_000,
    lineTotalMinor: 10_000_000,
    negotiatedUnitPriceMinor: 9_800_000,
    negotiationStatus: 'pending' as const,
  };
  const receiptSnapshot = {
    ...beforeSnapshot,
    version: 4,
    checkoutSessionId: 'checkout-1',
    lines: [baseLine, rejectedLine],
  } as unknown as CartSnapshot;

  it('builds and extracts santaCleanup metadata including checkoutSessionId', () => {
    const cleanupMeta = buildSantaCleanupRecoveryMeta(
      receiptSnapshot,
      rejectedLine
    );
    expect(cleanupMeta).toEqual({
      merchantId: validMerchantId,
      currency: 'NGN',
      checkoutSessionId: 'checkout-1',
      line: rejectedLine,
    });

    expect(
      extractPersistedSantaCleanup({
        kind: 'command',
        cartId: validCartId,
        input: {
          operationId: 'op-rm',
          expectedVersion: 4,
          command: { type: 'remove', lineId: 'offer-line' },
        },
        santaCleanup: cleanupMeta,
      })
    ).toMatchObject({
      cartId: validCartId,
      expectedVersion: 4,
      line: rejectedLine,
      receipt: {
        cartId: validCartId,
        merchantId: validMerchantId,
        version: 4,
        currency: 'NGN',
        checkoutSessionId: 'checkout-1',
      },
    });
  });

  it('returns null for non-UUID merchants, non-remove commands, or malformed bodies', () => {
    expect(
      buildSantaCleanupRecoveryMeta(
        { ...receiptSnapshot, merchantId: 'not-a-uuid' } as CartSnapshot,
        rejectedLine
      )
    ).toBeNull();
    expect(extractPersistedSantaCleanup(null)).toBeNull();
    expect(
      extractPersistedSantaCleanup({
        kind: 'command',
        cartId: validCartId,
        input: {
          operationId: 'op-rm',
          expectedVersion: 4,
          command: { type: 'clear' },
        },
        santaCleanup: {
          merchantId: validMerchantId,
          currency: 'NGN',
          line: rejectedLine,
        },
      })
    ).toBeNull();
  });
});
