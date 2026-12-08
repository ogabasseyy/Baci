import type { CartSnapshot } from '@baci/shared/cart';
import { createNativeCartWrite } from './controller-write';
import { NativeCartError } from './shared-cart-client';

const snapshot = {
  cartId: 'cart-1',
  merchantId: 'merchant-1',
  lines: [{ id: 'line-1', item: { productId: 'p-1' }, quantity: 1 }],
  state: 'active',
  version: 3,
} as unknown as CartSnapshot;

function makeWrite(overrides: Record<string, unknown> = {}) {
  const deps = {
    accept: jest.fn(async () => {}),
    coordinator: {
      command: jest.fn(async () => snapshot),
      recover: jest.fn(async () => null),
    },
    ensureCart: jest.fn(async () => snapshot),
    getSnapshot: jest.fn(() => null),
    getIncoming: () => null,
    getLegacy: () => ({ items: [] }),
    getTerminal: () => false,
    newOperationId: () => 'op-1',
    onMergeConflicts: jest.fn(),
    refresh: jest.fn(async () => {}),
    setIncoming: jest.fn(),
    status: jest.fn(),
    ...overrides,
  };
  return { deps, write: createNativeCartWrite(deps as never) };
}

describe('createNativeCartWrite', () => {
  it('issues an add command against the current version', async () => {
    const { deps, write } = makeWrite();
    await write.write({
      item: { productId: 'p-1' },
      quantity: 2,
      type: 'add',
    } as never);
    expect(deps.coordinator.command).toHaveBeenCalledWith(
      'cart-1',
      expect.objectContaining({ expectedVersion: 3, operationId: 'op-1' })
    );
    expect(deps.accept).toHaveBeenCalledWith(snapshot);
  });

  it('retries a version conflict once after refreshing', async () => {
    const command = jest
      .fn()
      .mockRejectedValueOnce(new NativeCartError('version_conflict'))
      .mockResolvedValueOnce(snapshot);
    const { deps, write } = makeWrite({
      coordinator: { command },
    });
    await write.write({
      item: { productId: 'p-1' },
      quantity: 1,
      type: 'add',
    } as never);
    expect(command).toHaveBeenCalledTimes(2);
    expect(deps.refresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    {
      changed: 'pending offer price',
      concurrentEdit: false,
      stillAccepted: false,
    },
    {
      changed: 'pending offer price',
      concurrentEdit: true,
      stillAccepted: false,
    },
    { changed: 'catalog price', concurrentEdit: false, stillAccepted: true },
    {
      changed: 'catalog price evidence',
      concurrentEdit: false,
      stillAccepted: true,
      omitCatalogPrice: true,
    },
  ])('cleans up only at the add version when the $changed changes (concurrent edit: $concurrentEdit)', async ({
    concurrentEdit,
    stillAccepted,
    omitCatalogPrice,
  }) => {
    const existing = { ...snapshot, currency: 'NGN' };
    const receipt = {
      ...existing,
      version: 4,
      lines: [
        ...existing.lines,
        {
          id: 'offer-line',
          item: { productId: 'offered' },
          quantity: 1,
          catalogUnitPriceMinor: omitCatalogPrice
            ? undefined
            : stillAccepted
              ? 9_950_000
              : 10_500_000,
          unitPriceMinor: stillAccepted ? 9_800_000 : 10_500_000,
          lineTotalMinor: stillAccepted ? 9_800_000 : 10_500_000,
          negotiatedUnitPriceMinor: 9_800_000,
          negotiationStatus: stillAccepted ? 'accepted' : 'pending',
        },
      ],
    };
    const restored = { ...existing, version: 5 };
    const command = jest.fn().mockResolvedValueOnce(receipt);
    if (concurrentEdit) {
      command.mockRejectedValueOnce(new NativeCartError('version_conflict'));
    } else {
      command.mockResolvedValueOnce(restored);
    }
    const { deps, write } = makeWrite({
      coordinator: { command },
      ensureCart: async () => existing,
      newOperationId: jest
        .fn()
        .mockReturnValueOnce('offer-add')
        .mockReturnValueOnce('offer-remove'),
    });

    await expect(
      write.write({
        type: 'add',
        exclusiveOffer: {
          currency: 'NGN',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
        item: {
          product_id: 'offered',
          slug: 'phone',
          name: 'Phone',
          price: 100_000,
          quantity: 1,
          negotiatedPrice: 98_000,
          negotiationStatus: 'accepted',
        },
      })
    ).rejects.toMatchObject({
      code: concurrentEdit ? 'version_conflict' : 'invalid_item',
    });

    expect(command).toHaveBeenCalledTimes(2);
    expect(command).toHaveBeenLastCalledWith(
      'cart-1',
      {
        expectedVersion: 4,
        operationId: 'offer-remove',
        command: { type: 'remove', lineId: 'offer-line' },
      },
      { replaceOperationId: 'offer-add' }
    );
    if (concurrentEdit) {
      expect(deps.refresh).toHaveBeenCalledTimes(1);
      expect(deps.accept).not.toHaveBeenCalled();
    } else {
      expect(deps.accept).toHaveBeenCalledTimes(1);
      expect(deps.accept).toHaveBeenCalledWith(restored);
    }
  });

  it.each([
    ['an unrelated edit', false, false],
    ['an edit to the Santa line', true, false],
    ['a non-advancing second conflict', false, true],
  ])('retries version-fenced Santa cleanup only for an unchanged line after %s', async (_reason, editedLine, secondConflict) => {
    const before = { ...snapshot, currency: 'NGN' };
    const added = {
      id: 'offer-line',
      item: { productId: 'offered' },
      quantity: 1,
      catalogUnitPriceMinor: 10_000_000,
      unitPriceMinor: 10_000_000,
      lineTotalMinor: 10_000_000,
      negotiationStatus: 'pending' as const,
      negotiatedUnitPriceMinor: 9_800_000,
    };
    const receipt = { ...before, version: 4, lines: [...before.lines, added] };
    const unrelated = { ...before.lines[0], quantity: 2 };
    const latest = {
      ...receipt,
      version: 5,
      lines: [
        unrelated,
        editedLine
          ? { ...added, quantity: 2, lineTotalMinor: 20_000_000 }
          : { ...added },
      ],
    };
    const restored = { ...latest, version: 6, lines: [unrelated] };
    const conflict = new NativeCartError('version_conflict');
    const command = jest
      .fn()
      .mockResolvedValueOnce(receipt)
      .mockRejectedValueOnce(conflict);
    if (secondConflict) command.mockRejectedValueOnce(conflict);
    else command.mockResolvedValueOnce(restored);
    const { deps, write } = makeWrite({
      coordinator: { command },
      ensureCart: jest.fn(async () => before),
      getSnapshot: () => latest,
      newOperationId: jest
        .fn()
        .mockReturnValueOnce('offer-add')
        .mockReturnValueOnce('offer-remove')
        .mockReturnValueOnce('offer-remove-retry'),
    });

    await expect(
      write.write({
        type: 'add',
        exclusiveOffer: {
          currency: 'NGN',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
        item: {
          product_id: 'offered',
          slug: 'phone',
          name: 'Phone',
          price: 100_000,
          quantity: 1,
          negotiatedPrice: 98_000,
          negotiationStatus: 'accepted',
        },
      })
    ).rejects.toMatchObject({
      code: editedLine || secondConflict ? 'version_conflict' : 'invalid_item',
    });

    expect(deps.ensureCart).toHaveBeenCalledTimes(1);
    expect(deps.refresh).toHaveBeenCalledTimes(secondConflict ? 2 : 1);
    expect(command).toHaveBeenCalledTimes(editedLine ? 2 : 3);
    if (!editedLine) {
      expect(command).toHaveBeenLastCalledWith(
        before.cartId,
        {
          expectedVersion: 5,
          operationId: 'offer-remove-retry',
          command: { type: 'remove', lineId: added.id },
        },
        { replaceOperationId: 'offer-remove' }
      );
    }
    if (editedLine || secondConflict)
      expect(deps.accept).not.toHaveBeenCalled();
    else expect(deps.accept).toHaveBeenCalledWith(restored);
  });

  it.each([
    ['temporarily_unavailable', new NativeCartError('temporarily_unavailable')],
    ['rate_limited', new NativeCartError('rate_limited')],
    ['an indeterminate error', new NativeCartError('invalid_cart_reply', true)],
  ])('recovers retained Santa cleanup receipt on %s without issuing a second remove command', async (_reason, transientError) => {
    const before = { ...snapshot, currency: 'NGN' };
    const added = {
      id: 'offer-line',
      item: { productId: 'offered' },
      quantity: 1,
      catalogUnitPriceMinor: 10_000_000,
      unitPriceMinor: 10_000_000,
      lineTotalMinor: 10_000_000,
      negotiationStatus: 'pending' as const,
      negotiatedUnitPriceMinor: 9_800_000,
    };
    const receipt = { ...before, version: 4, lines: [...before.lines, added] };
    const restored = { ...before, version: 5 };
    const command = jest
      .fn()
      .mockResolvedValueOnce(receipt)
      .mockRejectedValueOnce(transientError);
    const recover = jest.fn().mockResolvedValueOnce(restored);
    const { deps, write } = makeWrite({
      coordinator: { command, recover },
      ensureCart: jest.fn(async () => before),
      newOperationId: jest
        .fn()
        .mockReturnValueOnce('offer-add')
        .mockReturnValueOnce('offer-remove'),
    });

    await expect(
      write.write({
        type: 'add',
        exclusiveOffer: {
          currency: 'NGN',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
        item: {
          product_id: 'offered',
          slug: 'phone',
          name: 'Phone',
          price: 100_000,
          quantity: 1,
          negotiatedPrice: 98_000,
          negotiationStatus: 'accepted',
        },
      })
    ).rejects.toMatchObject({ code: 'invalid_item' });

    expect(command).toHaveBeenCalledTimes(2);
    expect(recover).toHaveBeenCalledTimes(1);
    expect(deps.accept).toHaveBeenCalledTimes(1);
    expect(deps.accept).toHaveBeenCalledWith(restored);
  });

  it('re-fences once when retained Santa cleanup recovery fails with a definitive version_conflict', async () => {
    const before = { ...snapshot, currency: 'NGN' };
    const added = {
      id: 'offer-line',
      item: { productId: 'offered' },
      quantity: 1,
      catalogUnitPriceMinor: 10_000_000,
      unitPriceMinor: 10_000_000,
      lineTotalMinor: 10_000_000,
      negotiationStatus: 'pending' as const,
      negotiatedUnitPriceMinor: 9_800_000,
    };
    const receipt = { ...before, version: 4, lines: [...before.lines, added] };
    const unrelated = { ...before.lines[0], quantity: 2 };
    const latest = {
      ...receipt,
      version: 5,
      lines: [unrelated, { ...added }],
    };
    const restored = { ...latest, version: 6, lines: [unrelated] };
    const command = jest
      .fn()
      .mockResolvedValueOnce(receipt)
      .mockRejectedValueOnce(new NativeCartError('temporarily_unavailable'))
      .mockResolvedValueOnce(restored);
    const recover = jest
      .fn()
      .mockRejectedValueOnce(new NativeCartError('version_conflict'));
    const { deps, write } = makeWrite({
      coordinator: { command, recover },
      ensureCart: jest.fn(async () => before),
      getSnapshot: () => latest,
      newOperationId: jest
        .fn()
        .mockReturnValueOnce('offer-add')
        .mockReturnValueOnce('offer-remove')
        .mockReturnValueOnce('offer-remove-retry'),
    });

    await expect(
      write.write({
        type: 'add',
        exclusiveOffer: {
          currency: 'NGN',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
        item: {
          product_id: 'offered',
          slug: 'phone',
          name: 'Phone',
          price: 100_000,
          quantity: 1,
          negotiatedPrice: 98_000,
          negotiationStatus: 'accepted',
        },
      })
    ).rejects.toMatchObject({ code: 'invalid_item' });

    expect(recover).toHaveBeenCalledTimes(1);
    expect(deps.refresh).toHaveBeenCalledTimes(1);
    expect(command).toHaveBeenCalledTimes(3);
    expect(command).toHaveBeenLastCalledWith(
      before.cartId,
      {
        expectedVersion: 5,
        operationId: 'offer-remove-retry',
        command: { type: 'remove', lineId: added.id },
      },
      { replaceOperationId: 'offer-remove' }
    );
    expect(deps.accept).toHaveBeenCalledWith(restored);
  });

  it('stops retrying and rethrows when transient Santa cleanup recovery exceeds max retries', async () => {
    const before = { ...snapshot, currency: 'NGN' };
    const added = {
      id: 'offer-line',
      item: { productId: 'offered' },
      quantity: 1,
      catalogUnitPriceMinor: 10_000_000,
      unitPriceMinor: 10_000_000,
      lineTotalMinor: 10_000_000,
      negotiationStatus: 'pending' as const,
      negotiatedUnitPriceMinor: 9_800_000,
    };
    const receipt = { ...before, version: 4, lines: [...before.lines, added] };
    const transient = new NativeCartError('temporarily_unavailable');
    const command = jest
      .fn()
      .mockResolvedValueOnce(receipt)
      .mockRejectedValueOnce(transient);
    const recover = jest.fn().mockRejectedValue(transient);
    const { deps, write } = makeWrite({
      coordinator: { command, recover },
      ensureCart: jest.fn(async () => before),
    });

    await expect(
      write.write({
        type: 'add',
        exclusiveOffer: {
          currency: 'NGN',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
        item: {
          product_id: 'offered',
          slug: 'phone',
          name: 'Phone',
          price: 100_000,
          quantity: 1,
          negotiatedPrice: 98_000,
          negotiationStatus: 'accepted',
        },
      })
    ).rejects.toMatchObject({ code: 'temporarily_unavailable' });

    expect(command).toHaveBeenCalledTimes(2);
    expect(recover).toHaveBeenCalledTimes(2);
    expect(deps.accept).not.toHaveBeenCalled();
  });

  it('adds the one offered unit with its negotiated price in the server command', async () => {
    const empty = { ...snapshot, lines: [], currency: 'NGN' };
    const accepted = {
      ...empty,
      version: 4,
      lines: [
        {
          id: 'offer-line',
          item: { productId: 'p-1' },
          quantity: 1,
          catalogUnitPriceMinor: 10_000_000,
          unitPriceMinor: 9_800_001,
          lineTotalMinor: 9_800_001,
          negotiatedUnitPriceMinor: 9_800_001,
          negotiationStatus: 'accepted',
          isSantaOffer: true,
        },
      ],
    };
    const command = jest.fn().mockResolvedValue(accepted);
    const { write } = makeWrite({
      ensureCart: async () => empty,
      coordinator: { command },
    });

    await write.write({
      type: 'add',
      exclusiveOffer: {
        currency: 'NGN',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
      item: {
        product_id: 'p-1',
        slug: 'phone',
        name: 'Phone',
        price: 100_000,
        quantity: 1,
        negotiatedPrice: 98_000.01,
        negotiationStatus: 'accepted',
      },
    });

    expect(command).toHaveBeenCalledTimes(1);
    expect(command).toHaveBeenCalledWith(
      'cart-1',
      expect.objectContaining({
        command: {
          type: 'add',
          item: { productId: 'p-1' },
          quantity: 1,
          isSantaOffer: true,
          negotiatedUnitPriceMinor: 9_800_001,
          negotiationStatus: 'accepted',
        },
      }),
      {
        exclusiveOffer: {
          productId: 'p-1',
          currency: 'NGN',
          catalogUnitPriceMinor: 10_000_000,
          offeredUnitPriceMinor: 9_800_001,
          discounted: true,
          beforeLineIds: [],
          expiresAt: expect.any(String),
        },
      }
    );
  });

  it.each([
    false,
    true,
  ])('uses the effective catalog price on older full-price receipts only when unnegotiated (negotiated: %s)', async (negotiated) => {
    const before = { ...snapshot, currency: 'NGN' };
    const added = {
      ...before,
      version: 4,
      lines: [
        ...before.lines,
        {
          id: 'offer-line',
          item: { productId: 'offered' },
          quantity: 1,
          unitPriceMinor: 10_000_000,
          lineTotalMinor: 10_000_000,
          negotiatedUnitPriceMinor: negotiated ? 10_000_000 : undefined,
          negotiationStatus: negotiated ? 'accepted' : undefined,
          isSantaOffer: true,
        },
      ],
    };
    const restored = { ...before, version: 5 };
    const command = jest
      .fn()
      .mockResolvedValueOnce(added)
      .mockResolvedValueOnce(restored);
    const { deps, write } = makeWrite({
      coordinator: { command },
      ensureCart: async () => before,
    });
    const writing = write.write({
      type: 'add',
      exclusiveOffer: {
        currency: 'NGN',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
      item: {
        product_id: 'offered',
        slug: 'phone',
        name: 'Phone',
        price: 100_000,
        quantity: 1,
      },
    });

    if (negotiated) {
      await expect(writing).rejects.toMatchObject({ code: 'invalid_item' });
      expect(command).toHaveBeenCalledTimes(2);
      expect(deps.accept).toHaveBeenCalledWith(restored);
    } else {
      await expect(writing).resolves.toBeUndefined();
      expect(command).toHaveBeenCalledTimes(1);
      expect(deps.accept).toHaveBeenCalledWith(added);
    }
  });

  describe('unverified Santa command receipts', () => {
    const before = { ...snapshot, currency: 'NGN' };
    const line = {
      id: 'offer-line',
      item: { productId: 'offered' },
      quantity: 1,
      catalogUnitPriceMinor: 10_000_000,
      unitPriceMinor: 9_800_000,
      lineTotalMinor: 9_800_000,
      negotiatedUnitPriceMinor: 9_800_000,
      negotiationStatus: 'accepted' as const,
    };
    const successful = {
      ...before,
      version: 4,
      lines: [...before.lines, line],
    };

    it.each([
      ['the item is missing', { lines: before.lines }],
      [
        'the item is duplicated',
        { lines: [...successful.lines, { ...line, id: 'extra' }] },
      ],
      [
        'its ID is duplicated on an unrelated line',
        { lines: [line, { ...line, item: { productId: 'unrelated' } }] },
      ],
      [
        'the line ID was already in the cart',
        { lines: [{ ...line, id: 'line-1' }] },
      ],
      ['the cart ID changed', { cartId: 'other-cart' }],
      ['the merchant changed', { merchantId: 'other-merchant' }],
      ['the currency changed', { currency: 'USD' }],
      ['the version did not advance', { version: 3 }],
      ['the version advanced more than once', { version: 5 }],
    ])('refreshes without adopting or deleting from a receipt when %s', async (_reason, override) => {
      const command = jest
        .fn()
        .mockResolvedValue({ ...successful, ...override });
      const { deps, write } = makeWrite({
        coordinator: { command },
        ensureCart: async () => before,
      });
      await expect(
        write.write({
          type: 'add',
          exclusiveOffer: {
            currency: 'NGN',
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          },
          item: {
            product_id: 'offered',
            slug: 'phone',
            name: 'Phone',
            price: 100_000,
            quantity: 1,
            negotiatedPrice: 98_000,
            negotiationStatus: 'accepted',
          },
        })
      ).rejects.toMatchObject({ code: 'invalid_item' });

      expect(command).toHaveBeenCalledTimes(1);
      expect(deps.accept).not.toHaveBeenCalled();
      expect(deps.refresh).toHaveBeenCalledTimes(1);
    });
  });

  it('rejects a fractional kobo quote at the versioned cart writer', async () => {
    const empty = { ...snapshot, lines: [], currency: 'NGN' };
    const { deps, write } = makeWrite({ ensureCart: async () => empty });

    await expect(
      write.write({
        type: 'add',
        exclusiveOffer: {
          currency: 'NGN',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
        item: {
          product_id: 'p-1',
          slug: 'phone',
          name: 'Phone',
          price: 100_000,
          quantity: 1,
          negotiatedPrice: 98_000.004,
          negotiationStatus: 'accepted',
        },
      })
    ).rejects.toMatchObject({ code: 'invalid_item' });
    expect(deps.coordinator.command).not.toHaveBeenCalled();
  });

  it('declines a Santa offer if a concurrent cart update already added that product', async () => {
    const empty = { ...snapshot, lines: [], currency: 'NGN' };
    const updated = { ...snapshot, version: 4, currency: 'NGN' };
    const ensureCart = jest
      .fn()
      .mockResolvedValueOnce(empty)
      .mockResolvedValueOnce(updated);
    const command = jest
      .fn()
      .mockRejectedValueOnce(new NativeCartError('version_conflict'));
    const { write } = makeWrite({ ensureCart, coordinator: { command } });

    await expect(
      write.write({
        type: 'add',
        exclusiveOffer: {
          currency: 'NGN',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
        item: {
          product_id: 'p-1',
          slug: 'phone',
          name: 'Phone',
          price: 100_000,
          quantity: 1,
          negotiatedPrice: 98_000,
          negotiationStatus: 'accepted',
        },
      })
    ).rejects.toBeInstanceOf(NativeCartError);

    expect(command).toHaveBeenCalledTimes(1);
  });

  it('does not retry a second version conflict', async () => {
    const command = jest
      .fn()
      .mockRejectedValue(new NativeCartError('version_conflict'));
    const { write } = makeWrite({ coordinator: { command } });
    await expect(
      write.write({
        item: { productId: 'p-1' },
        quantity: 1,
        type: 'add',
      } as never)
    ).rejects.toBeInstanceOf(NativeCartError);
    expect(command).toHaveBeenCalledTimes(2);
  });

  it('swallows a clear lock only once the cart is terminal', async () => {
    const command = jest
      .fn()
      .mockRejectedValue(new NativeCartError('cart_locked'));
    const { write } = makeWrite({
      coordinator: { command },
      getTerminal: () => true,
    });
    await expect(
      write.write({ type: 'clear' } as never)
    ).resolves.toBeUndefined();
  });

  it('rethrows a clear lock when the cart is not terminal', async () => {
    const command = jest
      .fn()
      .mockRejectedValue(new NativeCartError('cart_locked'));
    const { write } = makeWrite({ coordinator: { command } });
    await expect(
      write.write({ type: 'clear' } as never)
    ).rejects.toBeInstanceOf(NativeCartError);
  });

  it('keeps the server cart for keep_server without issuing a command', async () => {
    const incoming = snapshot;
    const { deps, write } = makeWrite({ getIncoming: () => incoming });
    await write.chooseLegacy('keep_server');
    expect(deps.setIncoming).toHaveBeenCalledWith(null);
    expect(deps.accept).toHaveBeenCalledWith(incoming);
    expect(deps.coordinator.command).not.toHaveBeenCalled();
  });

  it('requires an incoming cart for a legacy choice', async () => {
    const { write } = makeWrite();
    await expect(write.chooseLegacy('keep_server')).rejects.toBeInstanceOf(
      NativeCartError
    );
  });

  it('validates and cleans up a recovered Santa add receipt after an indeterminate add failure', async () => {
    const before = { ...snapshot, currency: 'NGN' };
    const normalizedLine = {
      id: 'offer-line',
      item: { productId: 'offered' },
      quantity: 1,
      catalogUnitPriceMinor: 10_000_000,
      unitPriceMinor: 10_000_000,
      lineTotalMinor: 10_000_000,
      negotiatedUnitPriceMinor: 9_800_000,
      negotiationStatus: 'pending' as const,
    };
    const recoveredAdd = {
      ...before,
      version: 4,
      lines: [...before.lines, normalizedLine],
    };
    const restored = { ...before, version: 5 };
    const command = jest
      .fn()
      .mockRejectedValueOnce(new NativeCartError('invalid_cart_reply', true))
      .mockResolvedValueOnce(restored);
    const recover = jest.fn().mockResolvedValueOnce(recoveredAdd);
    const { deps, write } = makeWrite({
      coordinator: { command, recover },
      ensureCart: jest.fn(async () => before),
      newOperationId: jest
        .fn()
        .mockReturnValueOnce('offer-add')
        .mockReturnValueOnce('offer-remove'),
    });

    await expect(
      write.write({
        type: 'add',
        exclusiveOffer: {
          currency: 'NGN',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
        item: {
          product_id: 'offered',
          slug: 'phone',
          name: 'Phone',
          price: 100_000,
          quantity: 1,
          negotiatedPrice: 98_000,
          negotiationStatus: 'accepted',
        },
      })
    ).rejects.toMatchObject({ code: 'invalid_item' });

    expect(recover).toHaveBeenCalledTimes(1);
    expect(command).toHaveBeenCalledTimes(2);
    expect(deps.accept).toHaveBeenCalledTimes(1);
    expect(deps.accept).toHaveBeenCalledWith(restored);
  });

  it('validates deferred refresh recovery of a tracked Santa add via acceptRecovered', async () => {
    const before = { ...snapshot, currency: 'NGN' };
    const normalizedLine = {
      id: 'offer-line',
      item: { productId: 'offered' },
      quantity: 1,
      catalogUnitPriceMinor: 10_000_000,
      unitPriceMinor: 10_000_000,
      lineTotalMinor: 10_000_000,
      negotiatedUnitPriceMinor: 9_800_000,
      negotiationStatus: 'pending' as const,
    };
    const recoveredAdd = {
      ...before,
      version: 4,
      lines: [...before.lines, normalizedLine],
    };
    const restored = { ...before, version: 5 };
    const indeterminate = new NativeCartError('invalid_cart_reply', true);
    const command = jest
      .fn()
      .mockRejectedValueOnce(indeterminate)
      .mockResolvedValueOnce(restored);
    const recover = jest.fn().mockRejectedValue(indeterminate);
    const fallbackAccept = jest.fn(async () => {});
    const { deps, write } = makeWrite({
      coordinator: { command, recover },
      ensureCart: jest.fn(async () => before),
      newOperationId: jest
        .fn()
        .mockReturnValueOnce('offer-add')
        .mockReturnValueOnce('offer-remove'),
    });

    await expect(
      write.write({
        type: 'add',
        exclusiveOffer: {
          currency: 'NGN',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
        item: {
          product_id: 'offered',
          slug: 'phone',
          name: 'Phone',
          price: 100_000,
          quantity: 1,
          negotiatedPrice: 98_000,
          negotiationStatus: 'accepted',
        },
      })
    ).rejects.toMatchObject({ code: 'invalid_cart_reply' });

    await expect(
      write.acceptRecovered('offer-add', recoveredAdd as never, fallbackAccept)
    ).rejects.toMatchObject({ code: 'invalid_item' });

    expect(fallbackAccept).not.toHaveBeenCalled();
    expect(deps.accept).toHaveBeenCalledTimes(1);
    expect(deps.accept).toHaveBeenCalledWith(restored);

    await write.acceptRecovered('unrelated-op', before, fallbackAccept);
    expect(fallbackAccept).toHaveBeenCalledWith(before);
  });

  it('validates cold-start persisted exclusive metadata in acceptRecovered when tracker is empty', async () => {
    const cartUuid = '22222222-2222-4222-8222-222222222222';
    const productUuid = '44444444-4444-4444-8444-444444444444';
    const base = { ...snapshot, cartId: cartUuid, currency: 'NGN' };
    const normalized = {
      ...base,
      version: 4,
      lines: [
        ...base.lines,
        {
          id: 'offer-line',
          item: { productId: productUuid },
          quantity: 1,
          catalogUnitPriceMinor: 10_000_000,
          unitPriceMinor: 10_000_000,
          lineTotalMinor: 10_000_000,
          negotiatedUnitPriceMinor: 9_800_000,
          negotiationStatus: 'pending' as const,
        },
      ],
    };
    const accepted = {
      ...base,
      version: 4,
      lines: [
        ...base.lines,
        {
          id: 'offer-line',
          item: { productId: productUuid },
          quantity: 1,
          catalogUnitPriceMinor: 10_000_000,
          unitPriceMinor: 9_800_000,
          lineTotalMinor: 9_800_000,
          negotiatedUnitPriceMinor: 9_800_000,
          negotiationStatus: 'accepted' as const,
          isSantaOffer: true,
        },
      ],
    };
    const restored = { ...base, version: 5 };
    const command = jest.fn(async () => restored);
    const fallbackAccept = jest.fn(async () => {});
    const { deps, write } = makeWrite({
      merchantId: base.merchantId,
      coordinator: { command },
    });
    const pending = {
      operationId: 'cold-op',
      body: {
        kind: 'command',
        cartId: cartUuid,
        input: {
          operationId: 'cold-op',
          expectedVersion: 3,
          command: {
            type: 'add',
            item: { productId: productUuid },
            quantity: 1,
            negotiatedUnitPriceMinor: 9_800_000,
            negotiationStatus: 'accepted',
          },
        },
        exclusiveOffer: {
          productId: productUuid,
          currency: 'NGN',
          catalogUnitPriceMinor: 10_000_000,
          offeredUnitPriceMinor: 9_800_000,
          discounted: true,
          beforeLineIds: ['line-1'],
          expiresAt: '2099-01-01T00:00:00.000Z',
        },
      },
    };

    await expect(
      write.acceptRecovered(pending, normalized as never, fallbackAccept)
    ).rejects.toMatchObject({ code: 'invalid_item' });
    expect(command).toHaveBeenCalledWith(
      cartUuid,
      expect.objectContaining({
        expectedVersion: 4,
        command: { type: 'remove', lineId: 'offer-line' },
      }),
      { replaceOperationId: 'cold-op' }
    );
    expect(deps.accept).toHaveBeenCalledWith(restored);
    expect(fallbackAccept).not.toHaveBeenCalled();

    await write.acceptRecovered(pending, accepted as never, fallbackAccept);
    expect(deps.accept).toHaveBeenCalledWith(accepted);
    expect(fallbackAccept).not.toHaveBeenCalled();
  });
});
