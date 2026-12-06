import type { CartSnapshot } from '@baci/shared/cart';
import {
  acceptExclusiveSantaAdd,
  buildExclusiveOfferRecoveryMeta,
  buildSantaCleanupRecoveryMeta,
  createExclusiveAddTracker,
  type ExclusiveSantaAddOffer,
  extractPersistedExclusiveAdd,
  extractPersistedSantaCleanup,
  isTransientCleanupError,
  MAX_CLEANUP_CONFLICT_RETRIES,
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

  it('builds and extracts santaCleanup recovery metadata and rejects non-remove bodies', () => {
    const validMerchantId = '11111111-1111-4111-8111-111111111111';
    const receiptLine = {
      id: 'offer-line',
      item: { productId: validProductId },
      quantity: 1,
      catalogUnitPriceMinor: 10_000_000,
      unitPriceMinor: 10_000_000,
      lineTotalMinor: 10_000_000,
      negotiatedUnitPriceMinor: 9_800_000,
      negotiationStatus: 'pending' as const,
    };
    const receiptSnapshot = {
      ...before,
      merchantId: validMerchantId,
      cartId: validCartId,
      version: 4,
      lines: [...before.lines, receiptLine],
    } as unknown as CartSnapshot;

    const cleanupMeta = buildSantaCleanupRecoveryMeta(
      receiptSnapshot,
      receiptLine
    );
    expect(cleanupMeta).toEqual({
      merchantId: validMerchantId,
      currency: 'NGN',
      line: receiptLine,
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
      line: receiptLine,
      receipt: {
        cartId: validCartId,
        merchantId: validMerchantId,
        version: 4,
        currency: 'NGN',
      },
    });

    expect(
      extractPersistedSantaCleanup({
        kind: 'command',
        cartId: validCartId,
        input: {
          operationId: 'op-rm',
          expectedVersion: 4,
          command: { type: 'clear' },
        },
        santaCleanup: cleanupMeta,
      })
    ).toBeNull();
  });
});

describe('multi-conflict Santa compensating cleanup re-fencing', () => {
  const validMerchantId = '11111111-1111-4111-8111-111111111111';
  const validCartId = '22222222-2222-4222-8222-222222222222';
  const existingProductId = '33333333-3333-4333-8333-333333333333';
  const offeredProductId = '44444444-4444-4444-8444-444444444444';

  const baseLine = {
    id: 'line-1',
    item: { productId: existingProductId },
    quantity: 1,
    catalogUnitPriceMinor: 500_000,
    unitPriceMinor: 500_000,
    lineTotalMinor: 500_000,
  };
  const addedLine = {
    id: 'offer-line',
    item: { productId: offeredProductId },
    quantity: 1,
    catalogUnitPriceMinor: 10_000_000,
    unitPriceMinor: 10_000_000,
    lineTotalMinor: 10_000_000,
    negotiatedUnitPriceMinor: 9_800_000,
    negotiationStatus: 'pending' as const,
  };
  const initialBefore = {
    ...before,
    merchantId: validMerchantId,
    cartId: validCartId,
    version: 3,
    lines: [baseLine],
  } as unknown as CartSnapshot;
  const initialReceipt = {
    ...initialBefore,
    version: 4,
    lines: [baseLine, addedLine],
  } as unknown as CartSnapshot;
  const uuidOffer: ExclusiveSantaAddOffer = {
    ...offer,
    item: { ...offer.item, product_id: offeredProductId },
  };

  it('re-fences across up to 3 consecutive unrelated version conflicts and removes the rejected line', async () => {
    const snapshots = [
      {
        ...initialReceipt,
        version: 5,
        lines: [{ ...baseLine, quantity: 2 }, { ...addedLine }],
      },
      {
        ...initialReceipt,
        version: 6,
        lines: [{ ...baseLine, quantity: 3 }, { ...addedLine }],
      },
      {
        ...initialReceipt,
        version: 7,
        lines: [{ ...baseLine, quantity: 4 }, { ...addedLine }],
      },
    ];
    const restored = {
      ...initialBefore,
      version: 8,
      lines: [{ ...baseLine, quantity: 4 }],
    } as unknown as CartSnapshot;

    let refreshIdx = 0;
    let latest: CartSnapshot = initialReceipt;
    const conflict = new NativeCartError('version_conflict');
    const command = jest
      .fn()
      .mockRejectedValueOnce(conflict)
      .mockRejectedValueOnce(conflict)
      .mockRejectedValueOnce(conflict)
      .mockResolvedValueOnce(restored);
    const stageCommand = jest.fn(async () => {});
    const deps = makeDeps({
      coordinator: {
        command,
        recover: jest.fn(async () => null),
        stageCommand,
      },
      getSnapshot: () => latest,
      refresh: jest.fn(async () => {
        latest = snapshots[refreshIdx++] as unknown as CartSnapshot;
      }),
    });

    await expect(
      acceptExclusiveSantaAdd(
        deps as never,
        uuidOffer,
        initialBefore,
        initialReceipt
      )
    ).rejects.toMatchObject({ code: 'invalid_item' });

    expect(command).toHaveBeenCalledTimes(MAX_CLEANUP_CONFLICT_RETRIES + 1);
    expect(command).toHaveBeenLastCalledWith(
      validCartId,
      expect.objectContaining({
        expectedVersion: 7,
        command: { type: 'remove', lineId: 'offer-line' },
      }),
      expect.objectContaining({
        santaCleanup: expect.objectContaining({ merchantId: validMerchantId }),
      })
    );
    expect(stageCommand).not.toHaveBeenCalled();
    expect(deps.accept).toHaveBeenCalledWith(restored);
  });

  it('stages a fresh retryable santaCleanup remove command when consecutive conflicts exceed the inline bound', async () => {
    const snapshots = [5, 6, 7, 8].map((version, index) => ({
      ...initialReceipt,
      version,
      lines: [{ ...baseLine, quantity: index + 2 }, { ...addedLine }],
    }));
    let refreshIdx = 0;
    let latest: CartSnapshot = initialReceipt;
    const conflict = new NativeCartError('version_conflict');
    const command = jest.fn().mockRejectedValue(conflict);
    const stageCommand = jest.fn(async () => {});
    const deps = makeDeps({
      coordinator: {
        command,
        recover: jest.fn(async () => null),
        stageCommand,
      },
      getSnapshot: () => latest,
      refresh: jest.fn(async () => {
        latest = snapshots[refreshIdx++] as unknown as CartSnapshot;
      }),
    });

    await expect(
      acceptExclusiveSantaAdd(
        deps as never,
        uuidOffer,
        initialBefore,
        initialReceipt
      )
    ).rejects.toMatchObject({ code: 'version_conflict' });

    expect(command).toHaveBeenCalledTimes(MAX_CLEANUP_CONFLICT_RETRIES + 1);
    expect(stageCommand).toHaveBeenCalledTimes(1);
    expect(stageCommand).toHaveBeenCalledWith(
      validCartId,
      {
        operationId: 'op-remove',
        expectedVersion: 8,
        command: { type: 'remove', lineId: 'offer-line' },
      },
      {
        santaCleanup: {
          merchantId: validMerchantId,
          currency: 'NGN',
          line: addedLine,
        },
      }
    );
  });

  it('stops without staging cleanup if a subsequent conflict edited the Santa line', async () => {
    const snapshots = [
      {
        ...initialReceipt,
        version: 5,
        lines: [{ ...baseLine, quantity: 2 }, { ...addedLine }],
      },
      {
        ...initialReceipt,
        version: 6,
        lines: [
          { ...baseLine, quantity: 2 },
          { ...addedLine, quantity: 2, lineTotalMinor: 20_000_000 },
        ],
      },
    ];
    let refreshIdx = 0;
    let latest: CartSnapshot = initialReceipt;
    const conflict = new NativeCartError('version_conflict');
    const command = jest.fn().mockRejectedValue(conflict);
    const stageCommand = jest.fn(async () => {});
    const deps = makeDeps({
      coordinator: {
        command,
        recover: jest.fn(async () => null),
        stageCommand,
      },
      getSnapshot: () => latest,
      refresh: jest.fn(async () => {
        latest = snapshots[refreshIdx++] as unknown as CartSnapshot;
      }),
    });

    await expect(
      acceptExclusiveSantaAdd(
        deps as never,
        uuidOffer,
        initialBefore,
        initialReceipt
      )
    ).rejects.toMatchObject({ code: 'version_conflict' });

    expect(command).toHaveBeenCalledTimes(2);
    expect(stageCommand).not.toHaveBeenCalled();
  });
});
