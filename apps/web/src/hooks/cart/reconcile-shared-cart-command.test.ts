import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isCartCookieEpochCurrent } from './cart-cross-tab-lock';
import { reconcileSharedCartCommand } from './reconcile-shared-cart-command';
import {
  fetchSharedCartSnapshot,
  sendSharedCartCommand,
} from './shared-cart-client';
import type { SharedCartPendingEntry } from './shared-cart-state';
import {
  makeProviderCartLine,
  makeProviderProduct,
  makeProviderSnapshot,
} from './storefront-cart-provider.test-support';

vi.mock('./cart-cross-tab-lock', () => ({ isCartCookieEpochCurrent: vi.fn() }));
vi.mock('./shared-cart-client', () => ({
  fetchSharedCartSnapshot: vi.fn(),
  sendSharedCartCommand: vi.fn(),
}));

const before = makeProviderSnapshot({ lines: [], version: 3 });
const added = makeProviderCartLine({
  negotiatedUnitPriceMinor: 9800,
  negotiationStatus: 'pending',
});
const after = makeProviderSnapshot({ lines: [added], version: 4 });
const acceptedLine = makeProviderCartLine({
  catalogUnitPriceMinor: 10000,
  negotiationStatus: 'accepted',
  negotiatedUnitPriceMinor: 9800,
  lineTotalMinor: 9800,
  unitPriceMinor: 9800,
  isSantaOffer: true,
});

function setup(grantedPrice = 98) {
  const onSettled = vi.fn();
  const entry: SharedCartPendingEntry = {
    attempts: 0,
    operationId: 'santa-add',
    state: 'sending',
    intent: {
      kind: 'add',
      product: makeProviderProduct(),
      quantity: 1,
      tempId: 'santa-temp',
      options: {
        santaOffer: {
          productId: 'prod-1',
          slug: 'phone',
          name: 'Phone',
          catalogPrice: 100,
          grantedPrice,
          currency: 'NGN',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          onSettled,
        },
      },
    },
  };
  const context = {
    dispatch: vi.fn(),
    finishImportOp: vi.fn(),
    generationRef: { current: 1 },
    hydrateMissing: vi.fn(),
    merchantSlug: 'ogabassey',
    stateRef: { current: { confirmed: before } } as Parameters<
      typeof reconcileSharedCartCommand
    >[0]['stateRef'],
  };
  return { context, entry, onSettled };
}

describe('reconcileSharedCartCommand', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(isCartCookieEpochCurrent).mockReturnValue(true);
  });

  it.each([
    acceptedLine,
    added,
  ])('leaves a conflicting add receipt untouched (%o)', async (line) => {
    const { context, entry, onSettled } = setup();
    const conflicting = {
      ...after,
      lines: [{ ...line, isSantaOffer: true, santaOperationId: 'other-add' }],
    };
    vi.mocked(fetchSharedCartSnapshot).mockResolvedValueOnce({
      ok: true,
      warnings: [],
      snapshot: conflicting,
    });
    await reconcileSharedCartCommand(
      context,
      1,
      'epoch',
      entry,
      before,
      conflicting
    );
    expect(sendSharedCartCommand).not.toHaveBeenCalled();
    expect(onSettled).toHaveBeenCalledWith('rejected');
  });

  it.each([
    { grantedPrice: 98, line: acceptedLine },
    { grantedPrice: 100, line: makeProviderCartLine({ isSantaOffer: true }) },
  ])('confirms the exact price for the single new unit (%o)', async ({
    grantedPrice,
    line,
  }) => {
    const { context, entry, onSettled } = setup(grantedPrice);
    const accepted = { ...after, lines: [line] };

    await reconcileSharedCartCommand(
      context,
      1,
      'epoch',
      entry,
      before,
      accepted
    );

    expect(sendSharedCartCommand).not.toHaveBeenCalled();
    expect(onSettled).toHaveBeenCalledWith('applied');
    expect(context.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'command/reconciled',
        snapshot: accepted,
      })
    );
  });

  it.each([
    [98, undefined, {}],
    [98, 12_000, {}],
    [98, 10_000, { isSantaOffer: undefined }],
    [100, 10_000, { isSantaOffer: undefined }],
    [100, 10_000, { voucherToken: 'voucher' }],
    [100, 10_000, { negotiatedUnitPriceMinor: 10_000 }],
  ] as const)('rejects an unverified catalog price or unrelated attachment (%s %s %o)', async (grantedPrice, catalogUnitPriceMinor, attachment) => {
    const { context, entry, onSettled } = setup(grantedPrice);
    vi.mocked(sendSharedCartCommand).mockResolvedValueOnce({
      ok: true,
      replayed: false,
      warnings: [],
      snapshot: makeProviderSnapshot({ lines: [], version: 5 }),
    });
    const base =
      grantedPrice === 98
        ? acceptedLine
        : makeProviderCartLine({ isSantaOffer: true });
    const line = { ...base, catalogUnitPriceMinor, ...attachment };

    await reconcileSharedCartCommand(context, 1, 'epoch', entry, before, {
      ...after,
      lines: [line],
    });

    expect(sendSharedCartCommand).toHaveBeenCalledOnce();
    expect(onSettled).toHaveBeenCalledWith('rejected');
    expect(context.finishImportOp).not.toHaveBeenCalled();
  });
  it.each([
    { ...after, lines: [] },
    { ...after, lines: [added, { ...added, id: 'another-line' }] },
    {
      ...after,
      lines: [added, { ...added, item: { productId: 'another-product' } }],
    },
    { ...after, version: 9 },
    { ...after, cartId: 'another-cart' },
  ])('uses only the fresh same-cart state for an ambiguous receipt (%o)', async (ambiguous) => {
    const { context, entry, onSettled } = setup();
    const fresh = makeProviderSnapshot({
      lines: [makeProviderCartLine({ id: 'concurrent-line', quantity: 2 })],
      version: 5,
    });
    vi.mocked(fetchSharedCartSnapshot).mockResolvedValueOnce({
      ok: true,
      warnings: [],
      snapshot: fresh,
    });

    await reconcileSharedCartCommand(
      context,
      1,
      'epoch',
      entry,
      before,
      ambiguous
    );

    expect(fetchSharedCartSnapshot).toHaveBeenCalledExactlyOnceWith(
      undefined,
      'ogabassey'
    );
    expect(sendSharedCartCommand).not.toHaveBeenCalled();
    expect(context.finishImportOp).not.toHaveBeenCalled();
    expect(context.dispatch.mock.calls.map(([action]) => action.type)).toEqual([
      'snapshot/polled',
      'command/failed',
    ]);
    expect(context.dispatch.mock.calls[0]?.[0]).toMatchObject({
      snapshot: fresh,
    });
    expect(context.hydrateMissing).toHaveBeenCalledExactlyOnceWith(fresh);
    expect(onSettled).toHaveBeenCalledWith('rejected');
  });

  it.each([
    { ...after, cartId: 'wrong-cart', version: 6 },
    { ...after, merchantId: 'wrong-merchant', version: 6 },
    { ...after, version: 2 },
  ])('ignores a fresh read outside the cart or version fence (%o)', async (fresh) => {
    const { context, entry, onSettled } = setup();
    vi.mocked(fetchSharedCartSnapshot).mockResolvedValueOnce({
      ok: true,
      warnings: [],
      snapshot: fresh,
    });

    await reconcileSharedCartCommand(context, 1, 'epoch', entry, before, {
      ...after,
      lines: [],
    });

    expect(fetchSharedCartSnapshot).toHaveBeenCalledOnce();
    expect(sendSharedCartCommand).not.toHaveBeenCalled();
    expect(context.hydrateMissing).not.toHaveBeenCalled();
    expect(context.dispatch).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: 'command/failed' })
    );
    expect(onSettled).toHaveBeenCalledWith('rejected');
  });

  it('preserves a newer confirmed snapshot received during the ambiguous read', async () => {
    const { context, entry, onSettled } = setup();
    vi.mocked(fetchSharedCartSnapshot).mockImplementationOnce(async () => {
      context.stateRef.current.confirmed = { ...after, version: 6 };
      return { ok: true, warnings: [], snapshot: { ...after, version: 5 } };
    });

    await reconcileSharedCartCommand(context, 1, 'epoch', entry, before, {
      ...after,
      lines: [],
    });

    expect(sendSharedCartCommand).not.toHaveBeenCalled();
    expect(context.hydrateMissing).not.toHaveBeenCalled();
    expect(context.dispatch).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: 'command/failed' })
    );
    expect(onSettled).toHaveBeenCalledWith('rejected');
  });

  it('keeps the newer confirmed cart when an ambiguous receipt arrives late', async () => {
    const { context, entry, onSettled } = setup();
    context.stateRef.current.confirmed = { ...after, version: 6 };

    await reconcileSharedCartCommand(context, 1, 'epoch', entry, before, {
      ...after,
      lines: [],
    });

    expect(fetchSharedCartSnapshot).not.toHaveBeenCalled();
    expect(sendSharedCartCommand).not.toHaveBeenCalled();
    expect(context.dispatch).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: 'command/failed' })
    );
    expect(onSettled).toHaveBeenCalledWith('rejected');
  });

  it.each([
    'epoch',
    'generation',
  ])('discards the ambiguous read after the %s changes in flight', async (fence) => {
    const { context, entry, onSettled } = setup();
    vi.mocked(fetchSharedCartSnapshot).mockImplementationOnce(async () => {
      if (fence === 'epoch')
        vi.mocked(isCartCookieEpochCurrent).mockReturnValue(false);
      else context.generationRef.current = 2;
      return { ok: true, warnings: [], snapshot: { ...after, version: 5 } };
    });

    await reconcileSharedCartCommand(context, 1, 'epoch', entry, before, {
      ...after,
      lines: [],
    });

    expect(fetchSharedCartSnapshot).toHaveBeenCalledOnce();
    expect(sendSharedCartCommand).not.toHaveBeenCalled();
    expect(context.dispatch).not.toHaveBeenCalled();
    expect(onSettled).not.toHaveBeenCalled();
  });

  it('ignores an old cart response after the cookie epoch changed', async () => {
    const { context, entry, onSettled } = setup();
    vi.mocked(isCartCookieEpochCurrent).mockReturnValue(false);

    await reconcileSharedCartCommand(context, 1, 'epoch', entry, before, after);

    expect(sendSharedCartCommand).not.toHaveBeenCalled();
    expect(context.dispatch).not.toHaveBeenCalled();
    expect(onSettled).not.toHaveBeenCalled();
  });

  it('drops the cleanup response if the cart generation changes in flight', async () => {
    const { context, entry, onSettled } = setup();
    vi.mocked(sendSharedCartCommand).mockImplementationOnce(async () => {
      context.generationRef.current = 2;
      return {
        ok: true,
        replayed: false,
        warnings: [],
        snapshot: makeProviderSnapshot({ lines: [], version: 5 }),
      };
    });

    await reconcileSharedCartCommand(context, 1, 'epoch', entry, before, after);

    expect(sendSharedCartCommand).toHaveBeenCalledOnce();
    expect(context.dispatch).not.toHaveBeenCalled();
    expect(onSettled).not.toHaveBeenCalled();
  });

  it('re-fences retryable cleanup failures when fallback read sees an advanced version with the unchanged line', async () => {
    const { context, entry, onSettled } = setup();
    const sibling = makeProviderCartLine({
      id: 'sibling-line',
      item: { productId: 'other-product' },
    });
    const advancedWithRejected = makeProviderSnapshot({
      lines: [sibling, added],
      version: 5,
    });
    vi.mocked(sendSharedCartCommand).mockResolvedValueOnce({
      code: 'temporarily_unavailable',
      ok: false,
      retryable: true,
      snapshot: null,
    });
    vi.mocked(fetchSharedCartSnapshot).mockResolvedValueOnce({
      ok: true,
      warnings: [],
      snapshot: advancedWithRejected,
    });

    await reconcileSharedCartCommand(context, 1, 'epoch', entry, before, after);

    expect(fetchSharedCartSnapshot).toHaveBeenCalledOnce();
    expect(context.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'snapshot/polled',
        snapshot: advancedWithRejected,
      })
    );
    expect(context.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'command/failed',
        retryable: true,
        santaCleanup: expect.objectContaining({
          line: added,
          receipt: advancedWithRejected,
        }),
      })
    );
    expect(onSettled).not.toHaveBeenCalled();
  });

  it('settles rejected without retrying when fallback read at advanced version shows the line was already removed', async () => {
    const { context, entry, onSettled } = setup();
    const sibling = makeProviderCartLine({
      id: 'sibling-line',
      item: { productId: 'other-product' },
    });
    const advancedRemoved = makeProviderSnapshot({
      lines: [sibling],
      version: 5,
    });
    vi.mocked(sendSharedCartCommand).mockResolvedValueOnce({
      code: 'temporarily_unavailable',
      ok: false,
      retryable: true,
      snapshot: null,
    });
    vi.mocked(fetchSharedCartSnapshot).mockResolvedValueOnce({
      ok: true,
      warnings: [],
      snapshot: advancedRemoved,
    });

    await reconcileSharedCartCommand(context, 1, 'epoch', entry, before, after);

    expect(fetchSharedCartSnapshot).toHaveBeenCalledOnce();
    expect(context.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'command/failed',
        retryable: false,
        santaCleanup: undefined,
      })
    );
    expect(onSettled).toHaveBeenCalledWith('rejected');
  });
});
