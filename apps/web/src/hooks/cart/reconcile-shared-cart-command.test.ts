import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isCartCookieEpochCurrent } from './cart-cross-tab-lock';
import { reconcileSharedCartCommand } from './reconcile-shared-cart-command';
import { sendSharedCartCommand } from './shared-cart-client';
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

function setup() {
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
          grantedPrice: 98,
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

  it('confirms only the accepted price for the single new unit', async () => {
    const { context, entry, onSettled } = setup();
    const accepted = {
      ...after,
      lines: [
        makeProviderCartLine({
          negotiationStatus: 'accepted',
          negotiatedUnitPriceMinor: 9800,
          lineTotalMinor: 9800,
        }),
      ],
    };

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

  it('leaves an ambiguous multi-version snapshot untouched', async () => {
    const { context, entry, onSettled } = setup();
    const ambiguous = { ...after, version: 5 };

    await reconcileSharedCartCommand(
      context,
      1,
      'epoch',
      entry,
      before,
      ambiguous
    );

    expect(sendSharedCartCommand).not.toHaveBeenCalled();
    expect(onSettled).toHaveBeenCalledWith('rejected');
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
});
