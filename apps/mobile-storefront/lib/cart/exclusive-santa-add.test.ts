import type { CartSnapshot } from '@baci/shared/cart';
import {
  acceptExclusiveSantaAdd,
  buildExclusiveOfferRecoveryMeta,
  createExclusiveAddTracker,
  type ExclusiveSantaAddOffer,
  extractPersistedExclusiveAdd,
  isTransientCleanupError,
} from './exclusive-santa-add';
import { NativeCartError } from './shared-cart-client';

const before = {
  cartId: 'cart-1',
  currency: 'NGN',
  merchantId: 'merchant-1',
  lines: [{ id: 'line-1', item: { productId: 'p-1' }, quantity: 1 }],
  state: 'active',
  version: 3,
} as unknown as CartSnapshot;

const offer: ExclusiveSantaAddOffer = {
  currency: 'NGN',
  item: {
    product_id: 'offered',
    slug: 'phone',
    name: 'Phone',
    price: 100_000,
    quantity: 1,
    negotiatedPrice: 98_000,
    negotiationStatus: 'accepted',
  },
};

function makeDeps(overrides: Record<string, unknown> = {}) {
  return {
    accept: jest.fn(async () => {}),
    coordinator: {
      command: jest.fn(async () => before),
      recover: jest.fn(async () => null),
    },
    getSnapshot: jest.fn(() => null),
    newOperationId: () => 'op-remove',
    refresh: jest.fn(async () => {}),
    ...overrides,
  };
}

describe('isTransientCleanupError', () => {
  it('identifies transient and indeterminate native cart errors only', () => {
    expect(
      isTransientCleanupError(new NativeCartError('temporarily_unavailable'))
    ).toBe(true);
    expect(isTransientCleanupError(new NativeCartError('rate_limited'))).toBe(
      true
    );
    expect(
      isTransientCleanupError(new NativeCartError('invalid_cart_reply', true))
    ).toBe(true);
    expect(
      isTransientCleanupError(new NativeCartError('version_conflict'))
    ).toBe(false);
    expect(isTransientCleanupError(new Error('network'))).toBe(false);
  });
});

describe('createExclusiveAddTracker', () => {
  it('consumes matching operation ids once and ignores non-matching ids', () => {
    const tracker = createExclusiveAddTracker();
    tracker.track('op-1', offer, before);
    expect(tracker.consume('op-other')).toBeNull();
    expect(tracker.consume('op-1')).toEqual({
      operationId: 'op-1',
      offer,
      before,
    });
    expect(tracker.consume('op-1')).toBeNull();
  });

  it('clears matching operation ids without clearing newer operations', () => {
    const tracker = createExclusiveAddTracker();
    tracker.track('op-1', offer, before);
    tracker.clear('op-other');
    expect(tracker.consume('op-1')).not.toBeNull();
  });
});

describe('acceptExclusiveSantaAdd', () => {
  it('accepts an exact verified offer line without compensating removal', async () => {
    const accepted = {
      ...before,
      version: 4,
      lines: [
        ...before.lines,
        {
          id: 'offer-line',
          item: { productId: 'offered' },
          quantity: 1,
          catalogUnitPriceMinor: 10_000_000,
          unitPriceMinor: 9_800_000,
          lineTotalMinor: 9_800_000,
          negotiatedUnitPriceMinor: 9_800_000,
          negotiationStatus: 'accepted',
        },
      ],
    } as unknown as CartSnapshot;
    const deps = makeDeps();

    await acceptExclusiveSantaAdd(deps as never, offer, before, accepted);

    expect(deps.accept).toHaveBeenCalledWith(accepted);
    expect(deps.coordinator.command).not.toHaveBeenCalled();
  });

  it('removes a normalized offer line and rejects with invalid_item', async () => {
    const normalized = {
      ...before,
      version: 4,
      lines: [
        ...before.lines,
        {
          id: 'offer-line',
          item: { productId: 'offered' },
          quantity: 1,
          catalogUnitPriceMinor: 10_000_000,
          unitPriceMinor: 10_000_000,
          lineTotalMinor: 10_000_000,
          negotiatedUnitPriceMinor: 9_800_000,
          negotiationStatus: 'pending',
        },
      ],
    } as unknown as CartSnapshot;
    const restored = { ...before, version: 5 };
    const deps = makeDeps({
      coordinator: {
        command: jest.fn(async () => restored),
        recover: jest.fn(async () => null),
      },
    });

    await expect(
      acceptExclusiveSantaAdd(deps as never, offer, before, normalized)
    ).rejects.toMatchObject({ code: 'invalid_item' });

    expect(deps.accept).toHaveBeenCalledWith(restored);
  });
});

describe('persisted exclusive recovery metadata helpers', () => {
  const validCartId = '22222222-2222-4222-8222-222222222222';
  const validProductId = '44444444-4444-4444-8444-444444444444';

  it('builds recovery metadata and extracts a validated cold-start fence', () => {
    const meta = buildExclusiveOfferRecoveryMeta(
      { ...offer, item: { ...offer.item, product_id: validProductId } },
      before
    );
    expect(meta).toEqual({
      productId: validProductId,
      currency: 'NGN',
      catalogUnitPriceMinor: 10_000_000,
      offeredUnitPriceMinor: 9_800_000,
      discounted: true,
      beforeLineIds: ['line-1'],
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
              item: { productId: validProductId },
              quantity: 1,
            },
          },
          exclusiveOffer: meta,
        },
        'merchant-1'
      )
    ).toEqual({
      meta,
      before: {
        cartId: validCartId,
        merchantId: 'merchant-1',
        version: 3,
        lineIds: ['line-1'],
        hasProduct: false,
      },
    });
  });

  it('returns null for non-exclusive or malformed pending bodies', () => {
    expect(extractPersistedExclusiveAdd(null, 'merchant-1')).toBeNull();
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
        'merchant-1'
      )
    ).toBeNull();
  });
});
