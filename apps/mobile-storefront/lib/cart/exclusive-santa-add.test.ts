import type { CartSnapshot } from '@baci/shared/cart';
import {
  acceptExclusiveSantaAdd,
  type ExclusiveSantaAddOffer,
  isTransientCleanupError,
  MAX_CLEANUP_CONFLICT_RETRIES,
  reconcileExpiredExclusiveAdd,
  resumeSantaCleanupAfterConflict,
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
  expiresAt: '2099-01-01T00:00:00.000Z',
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

describe('reconcileExpiredExclusiveAdd', () => {
  const meta = {
    productId: 'offered',
    currency: 'NGN',
    catalogUnitPriceMinor: 10_000_000,
    offeredUnitPriceMinor: 9_800_000,
    discounted: true,
    beforeLineIds: ['line-1'],
    expiresAt: '2020-01-01T00:00:00.000Z',
  };
  const fence = {
    cartId: 'cart-1',
    merchantId: 'merchant-1',
    version: 3,
    lineIds: ['line-1'],
    hasProduct: false,
  };

  it('returns true when an already-committed line matches the offer', async () => {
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
          isSantaOffer: true,
          santaOperationId: 'op-exp',
        },
      ],
    } as unknown as CartSnapshot;
    const clearPending = jest.fn(async () => {});
    const pinSantaLine = jest.fn();
    const deps = makeDeps({
      coordinator: {
        command: jest.fn(async () => before),
        recover: jest.fn(async () => null),
        clearPending,
      },
      pinSantaLine,
      readLatest: jest.fn(async () => accepted),
    });
    await expect(
      reconcileExpiredExclusiveAdd(deps as never, 'op-exp', meta, fence)
    ).resolves.toBe(true);
    expect(deps.accept).toHaveBeenCalledWith(accepted);
    expect(clearPending).toHaveBeenCalledWith('op-exp');
    expect(pinSantaLine).toHaveBeenCalledWith('offer-line');
    expect(deps.coordinator.command).not.toHaveBeenCalled();
  });

  it('retains receipt without clearing when readLatest fails transiently', async () => {
    const clearPending = jest.fn(async () => {});
    const deps = makeDeps({
      coordinator: {
        command: jest.fn(async () => before),
        recover: jest.fn(async () => null),
        clearPending,
      },
      readLatest: jest.fn(async () => {
        throw new NativeCartError('temporarily_unavailable');
      }),
    });
    await expect(
      reconcileExpiredExclusiveAdd(deps as never, 'op-exp', meta, fence)
    ).rejects.toMatchObject({ code: 'temporarily_unavailable' });
    expect(clearPending).not.toHaveBeenCalled();
  });

  it('rejects with invalid_item and clears pending when uncommitted on expiry', async () => {
    const clearPending = jest.fn(async () => {});
    const deps = makeDeps({
      coordinator: {
        command: jest.fn(async () => before),
        recover: jest.fn(async () => null),
        clearPending,
      },
      readLatest: jest.fn(async () => before),
    });
    await expect(
      reconcileExpiredExclusiveAdd(deps as never, 'op-exp', meta, fence)
    ).rejects.toMatchObject({ code: 'invalid_item' });
    expect(clearPending).toHaveBeenCalledWith('op-exp');
    expect(deps.coordinator.command).not.toHaveBeenCalled();
  });

  const repriced = {
    id: 'repriced',
    item: { productId: meta.productId },
    quantity: 1,
    catalogUnitPriceMinor: 11_000_000,
    unitPriceMinor: 11_000_000,
    lineTotalMinor: 11_000_000,
    isSantaOffer: true,
    santaOperationId: 'op-exp',
  };
  const ordinary = {
    id: 'sibling',
    item: { productId: meta.productId },
    quantity: 1,
    unitPriceMinor: 11_000_000,
    lineTotalMinor: 11_000_000,
  };

  it('removes only the proven repriced add when a regular same-product sibling is present', async () => {
    const advanced = {
      ...before,
      version: 5,
      lines: [...before.lines, ordinary, repriced],
    };
    const cleaned = {
      ...before,
      version: 6,
      lines: [...before.lines, ordinary],
    };
    const command = jest.fn(async () => cleaned);
    const deps = makeDeps({
      coordinator: { command, recover: jest.fn() },
      readLatest: jest.fn(async () => advanced),
    });
    await expect(
      reconcileExpiredExclusiveAdd(deps, 'op-exp', meta, fence)
    ).rejects.toMatchObject({ code: 'invalid_item' });
    expect(command).toHaveBeenCalledTimes(1);
    expect(command).toHaveBeenCalledWith(
      before.cartId,
      expect.objectContaining({
        expectedVersion: 5,
        command: { type: 'remove', lineId: repriced.id },
      }),
      expect.objectContaining({ replaceOperationId: 'op-exp' })
    );
    expect(deps.accept).toHaveBeenCalledWith(cleaned);
  });

  it.each(
    [
      [
        repriced,
        { ...repriced, id: 'duplicate', item: { productId: 'different' } },
      ],
      [{ ...repriced, item: { productId: 'different' } }],
      [{ ...repriced, quantity: 2 }],
      [{ ...repriced, voucherToken: 'new-voucher' }],
    ].map((lines) => ({ lines }))
  )('does not remove an ambiguous or changed operation target %#', async ({
    lines,
  }) => {
    const advanced = {
      ...before,
      version: 5,
      lines: [...before.lines, ...lines],
    };
    const deps = makeDeps({ readLatest: jest.fn(async () => advanced) });
    await expect(
      reconcileExpiredExclusiveAdd(deps, 'op-exp', meta, fence)
    ).rejects.toMatchObject({ code: 'invalid_item' });
    expect(deps.coordinator.command).not.toHaveBeenCalled();
    expect(deps.accept).toHaveBeenCalledWith(advanced);
  });

  it('cleans up a committed normalized Santa line on expiry even after another device advanced version to n+2', async () => {
    const clearPending = jest.fn(async () => {});
    const otherLine = {
      id: 'other-line',
      item: { productId: 'other-product' },
      quantity: 1,
    };
    const advancedNormalized = {
      ...before,
      version: 5,
      lines: [
        ...before.lines,
        otherLine,
        {
          id: 'offer-line',
          item: { productId: 'offered' },
          quantity: 1,
          catalogUnitPriceMinor: 10_000_000,
          unitPriceMinor: 10_000_000,
          lineTotalMinor: 10_000_000,
          negotiatedUnitPriceMinor: 9_800_000,
          negotiationStatus: 'pending',
          isSantaOffer: true,
          santaOperationId: 'op-exp',
        },
      ],
    } as unknown as CartSnapshot;
    const cleaned = {
      ...before,
      version: 6,
      lines: [...before.lines, otherLine],
    } as unknown as CartSnapshot;
    const command = jest.fn(async () => cleaned);
    const deps = makeDeps({
      coordinator: {
        command,
        recover: jest.fn(async () => null),
        clearPending,
      },
      readLatest: jest.fn(async () => advancedNormalized),
    });

    await expect(
      reconcileExpiredExclusiveAdd(deps as never, 'op-exp', meta, fence)
    ).rejects.toMatchObject({ code: 'invalid_item' });
    expect(clearPending).not.toHaveBeenCalled();
    expect(command).toHaveBeenCalledWith(
      'cart-1',
      expect.objectContaining({
        expectedVersion: 5,
        command: { type: 'remove', lineId: 'offer-line' },
      }),
      { replaceOperationId: 'op-exp' }
    );
    expect(deps.accept).toHaveBeenCalledWith(cleaned);
  });

  it('adopts a verified committed Santa line on expiry even after another device advanced version to n+2', async () => {
    const clearPending = jest.fn(async () => {});
    const pinSantaLine = jest.fn();
    const otherLine = {
      id: 'other-line',
      item: { productId: 'other-product' },
      quantity: 1,
    };
    const advancedAccepted = {
      ...before,
      version: 5,
      lines: [
        ...before.lines,
        otherLine,
        {
          id: 'offer-line',
          item: { productId: 'offered' },
          quantity: 1,
          catalogUnitPriceMinor: 10_000_000,
          unitPriceMinor: 9_800_000,
          lineTotalMinor: 9_800_000,
          negotiatedUnitPriceMinor: 9_800_000,
          negotiationStatus: 'accepted',
          isSantaOffer: true,
          santaOperationId: 'op-exp',
        },
      ],
    } as unknown as CartSnapshot;
    const deps = makeDeps({
      coordinator: {
        command: jest.fn(),
        recover: jest.fn(async () => null),
        clearPending,
      },
      pinSantaLine,
      readLatest: jest.fn(async () => advancedAccepted),
    });

    await expect(
      reconcileExpiredExclusiveAdd(deps as never, 'op-exp', meta, fence)
    ).resolves.toBe(true);
    expect(clearPending).toHaveBeenCalledWith('op-exp');
    expect(pinSantaLine).toHaveBeenCalledWith('offer-line');
    expect(deps.coordinator.command).not.toHaveBeenCalled();
  });

  it('does not delete an unrelated non-Santa line added at n+2 and retains stale receipts below before version', async () => {
    const clearPending = jest.fn(async () => {});
    const unrelatedAdvance = {
      ...before,
      version: 5,
      lines: [
        ...before.lines,
        {
          id: 'other-line',
          item: { productId: 'other-product' },
          quantity: 1,
        },
        {
          id: 'shopper-ordinary-offered',
          item: { productId: 'offered' },
          quantity: 1,
          catalogUnitPriceMinor: 10_000_000,
          unitPriceMinor: 10_000_000,
          lineTotalMinor: 10_000_000,
        },
      ],
    } as unknown as CartSnapshot;
    const command = jest.fn();
    const deps = makeDeps({
      coordinator: {
        command,
        recover: jest.fn(async () => null),
        clearPending,
      },
      readLatest: jest
        .fn()
        .mockResolvedValueOnce({ ...before, version: 2 })
        .mockResolvedValueOnce(unrelatedAdvance),
    });

    await expect(
      reconcileExpiredExclusiveAdd(deps as never, 'op-exp', meta, fence)
    ).rejects.toMatchObject({ code: 'temporarily_unavailable' });
    expect(clearPending).not.toHaveBeenCalled();

    await expect(
      reconcileExpiredExclusiveAdd(deps as never, 'op-exp', meta, fence)
    ).rejects.toMatchObject({ code: 'invalid_item' });
    expect(clearPending).toHaveBeenCalledWith('op-exp');
    expect(command).not.toHaveBeenCalled();
  });

  it('retains a recently expired active same-version receipt during the in-flight grace window until commit or non-active state', async () => {
    const clearPending = jest.fn(async () => {});
    const recentMeta = {
      ...meta,
      expiresAt: new Date(Date.now() - 5_000).toISOString(),
    };
    const lateNormalized = {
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
          isSantaOffer: true,
          santaOperationId: 'op-exp',
        },
      ],
    } as unknown as CartSnapshot;
    const cleaned = {
      ...before,
      version: 5,
      lines: [...before.lines],
    } as unknown as CartSnapshot;
    const command = jest.fn(async () => cleaned);
    const deps = makeDeps({
      coordinator: {
        command,
        recover: jest.fn(async () => null),
        clearPending,
      },
      readLatest: jest
        .fn()
        .mockResolvedValueOnce(before)
        .mockResolvedValueOnce(lateNormalized),
    });

    await expect(
      reconcileExpiredExclusiveAdd(deps as never, 'op-exp', recentMeta, fence)
    ).rejects.toMatchObject({ code: 'temporarily_unavailable' });
    expect(clearPending).not.toHaveBeenCalled();
    expect(deps.accept).not.toHaveBeenCalled();

    await expect(
      reconcileExpiredExclusiveAdd(deps as never, 'op-exp', recentMeta, fence)
    ).rejects.toMatchObject({ code: 'invalid_item' });
    expect(clearPending).not.toHaveBeenCalled();
    expect(command).toHaveBeenCalledWith(
      'cart-1',
      expect.objectContaining({
        expectedVersion: 4,
        command: { type: 'remove', lineId: 'offer-line' },
      }),
      { replaceOperationId: 'op-exp' }
    );
    expect(deps.accept).toHaveBeenCalledWith(cleaned);

    const terminalClear = jest.fn(async () => {});
    const terminalDeps = makeDeps({
      coordinator: {
        command: jest.fn(),
        recover: jest.fn(async () => null),
        clearPending: terminalClear,
      },
      readLatest: jest.fn(async () => ({
        ...before,
        state: 'converted' as const,
      })),
    });
    await expect(
      reconcileExpiredExclusiveAdd(
        terminalDeps as never,
        'op-exp',
        recentMeta,
        fence
      )
    ).rejects.toMatchObject({ code: 'invalid_item' });
    expect(terminalClear).toHaveBeenCalledWith('op-exp');
  });

  it('does not delete an ordinary non-Santa negotiated line at the same price during expired recovery', async () => {
    const clearPending = jest.fn(async () => {});
    const ordinaryNegotiated = {
      id: 'ordinary-negotiated-line',
      item: { productId: 'offered' },
      quantity: 1,
      catalogUnitPriceMinor: 10_000_000,
      unitPriceMinor: 9_800_000,
      lineTotalMinor: 9_800_000,
      negotiatedUnitPriceMinor: 9_800_000,
      negotiationStatus: 'accepted',
    };
    const otherTabCart = {
      ...before,
      version: 5,
      lines: [
        ...before.lines,
        { id: 'other-line', item: { productId: 'other-product' }, quantity: 1 },
        ordinaryNegotiated,
      ],
    } as unknown as CartSnapshot;
    const command = jest.fn();
    const deps = makeDeps({
      coordinator: {
        command,
        recover: jest.fn(async () => null),
        clearPending,
      },
      readLatest: jest.fn(async () => otherTabCart),
    });

    await expect(
      reconcileExpiredExclusiveAdd(deps as never, 'op-exp', meta, fence)
    ).rejects.toMatchObject({ code: 'invalid_item' });
    expect(clearPending).toHaveBeenCalledWith('op-exp');
    expect(command).not.toHaveBeenCalled();
    expect(deps.accept).toHaveBeenCalledWith(otherTabCart);
  });

  it('rejects and removes a server line missing the authoritative isSantaOffer marker', async () => {
    const unpinnedLineSnapshot = {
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
    const restored = { ...before, version: 5 };
    const deps = makeDeps({
      coordinator: {
        command: jest.fn(async () => restored),
        recover: jest.fn(async () => null),
      },
    });
    await expect(
      acceptExclusiveSantaAdd(
        deps as never,
        offer,
        before,
        unpinnedLineSnapshot
      )
    ).rejects.toMatchObject({ code: 'invalid_item' });
    expect(deps.coordinator.command).toHaveBeenCalledTimes(1);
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
          isSantaOffer: true,
        },
      ],
    } as unknown as CartSnapshot;
    const deps = makeDeps();

    await acceptExclusiveSantaAdd(deps as never, offer, before, accepted);

    expect(deps.accept).toHaveBeenCalledWith(accepted);
    expect(deps.coordinator.command).not.toHaveBeenCalled();
  });

  it('never removes a line explicitly attributed to another add on an immediate reply', async () => {
    const next: CartSnapshot = {
      ...before,
      version: 4,
      lines: [
        ...before.lines,
        {
          id: 'another-client-line',
          item: { productId: 'offered' },
          quantity: 1,
          unitPriceMinor: 10_000_000,
          lineTotalMinor: 10_000_000,
          isSantaOffer: true,
          santaOperationId: 'other-add',
        },
      ],
    };
    const deps = makeDeps();
    await expect(
      acceptExclusiveSantaAdd(deps, offer, before, next, 'my-add')
    ).rejects.toMatchObject({ code: 'invalid_item' });
    expect(deps.coordinator.command).not.toHaveBeenCalled();
    expect(deps.refresh).toHaveBeenCalledTimes(1);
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
        replaceOperationId: 'op-remove',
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

  it('retains operationId when readLatest fails transiently after version_conflict and clears it if an advancing version already edited or removed the Santa line', async () => {
    const clearPending = jest.fn(async () => {});
    const conflict = new NativeCartError('version_conflict');
    const persisted = {
      cartId: validCartId,
      expectedVersion: 4,
      receipt: initialReceipt,
      line: addedLine,
    };
    const transientDeps = makeDeps({
      coordinator: {
        command: jest.fn(),
        recover: jest.fn(async () => null),
        clearPending,
      },
      readLatest: jest
        .fn()
        .mockRejectedValueOnce(new NativeCartError('temporarily_unavailable')),
    });

    await expect(
      resumeSantaCleanupAfterConflict(
        transientDeps as never,
        'op-cleanup',
        persisted,
        conflict
      )
    ).rejects.toMatchObject({ code: 'temporarily_unavailable' });
    expect(clearPending).not.toHaveBeenCalled();

    const editedDeps = makeDeps({
      coordinator: {
        command: jest.fn(),
        recover: jest.fn(async () => null),
        clearPending,
      },
      readLatest: jest.fn().mockResolvedValueOnce({
        ...initialReceipt,
        version: 5,
        lines: [baseLine],
      }),
    });

    await expect(
      resumeSantaCleanupAfterConflict(
        editedDeps as never,
        'op-cleanup',
        persisted,
        conflict
      )
    ).resolves.toBeUndefined();
    expect(clearPending).toHaveBeenCalledWith('op-cleanup');
  });
});
