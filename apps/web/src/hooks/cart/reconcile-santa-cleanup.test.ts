import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isCartCookieEpochCurrent } from './cart-cross-tab-lock';
import {
  cleanUpSantaAdd,
  type ReconcileContext,
  rejectSantaAdd,
  resumeSantaCartCleanup,
  sameCart,
  santaOfferOf,
} from './reconcile-santa-cleanup';
import {
  hasPersistedWebSantaRecovery,
  loadPersistedWebSantaRecoveries,
  persistSantaCleanupState,
} from './santa-recovery-storage';
import {
  fetchSharedCartSnapshot,
  sendSharedCartCommand,
} from './shared-cart-client';
import type {
  SharedCartPendingEntry,
  SharedCartSantaCleanup,
} from './shared-cart-state';
import {
  createLocalStorageMock,
  makeProviderCartLine,
  makeProviderProduct,
  makeProviderSnapshot,
  PROVIDER_SLUG,
} from './storefront-cart-provider.test-support';

vi.mock('./cart-cross-tab-lock', () => ({ isCartCookieEpochCurrent: vi.fn() }));
vi.mock('./shared-cart-client', () => ({
  fetchSharedCartSnapshot: vi.fn(),
  sendSharedCartCommand: vi.fn(),
}));

const storage = createLocalStorageMock();
Object.defineProperty(window, 'localStorage', { value: storage });

const rejectedLine = makeProviderCartLine({
  negotiatedUnitPriceMinor: 9800,
  negotiationStatus: 'pending',
  isSantaOffer: true,
});
const siblingLine = makeProviderCartLine({
  id: 'sibling-line',
  item: { productId: 'other-product' },
});
const receiptV4 = makeProviderSnapshot({ lines: [rejectedLine], version: 4 });
const cleanedV5 = makeProviderSnapshot({ lines: [], version: 5 });

function makeFixture(
  santaCleanup?: SharedCartSantaCleanup,
  confirmed = receiptV4
) {
  const onSettled = vi.fn();
  const entry: SharedCartPendingEntry = {
    attempts: 0,
    operationId: 'santa-add-op',
    santaCleanup,
    state: 'sending',
    intent: {
      kind: 'add',
      product: makeProviderProduct(),
      quantity: 1,
      tempId: 'temp-1',
      options: {
        santaOffer: {
          productId: 'prod-1',
          slug: 'phone',
          name: 'Phone',
          catalogPrice: 100,
          grantedPrice: 98,
          currency: 'NGN',
          expiresAt: '2099-01-01T00:00:00.000Z',
          onSettled,
        },
      },
    },
  };
  const cleanup: SharedCartSantaCleanup = santaCleanup ?? {
    cookieEpoch: 'epoch-1',
    line: rejectedLine,
    operationId: 'cleanup-op-1',
    receipt: receiptV4,
  };
  const context: ReconcileContext = {
    dispatch: vi.fn(),
    finishImportOp: vi.fn(),
    generationRef: { current: 1 },
    hydrateMissing: vi.fn(),
    merchantSlug: PROVIDER_SLUG,
    stateRef: {
      current: { confirmed },
    } as unknown as ReconcileContext['stateRef'],
  };
  return { cleanup, context, entry, onSettled };
}

describe('reconcile-santa-cleanup', () => {
  beforeEach(() => {
    storage.clear();
    vi.clearAllMocks();
    vi.mocked(isCartCookieEpochCurrent).mockReturnValue(true);
  });

  it('compares carts and extracts Santa offer metadata safely', () => {
    const { entry } = makeFixture();
    expect(sameCart(receiptV4, cleanedV5)).toBe(true);
    expect(sameCart(receiptV4, { ...receiptV4, cartId: 'other-cart' })).toBe(
      false
    );
    expect(santaOfferOf(entry)?.productId).toBe('prod-1');
    expect(
      santaOfferOf({
        attempts: 0,
        operationId: 'clear-op',
        state: 'sending',
        intent: { kind: 'clear' },
      })
    ).toBeUndefined();
  });

  it('removes an unauthorized Santa line and clears persisted recovery', async () => {
    const { cleanup, context, entry, onSettled } = makeFixture();
    persistSantaCleanupState(PROVIDER_SLUG, {
      operationId: cleanup.operationId,
      cookieEpoch: cleanup.cookieEpoch,
      receipt: cleanup.receipt,
      line: cleanup.line,
    });
    vi.mocked(sendSharedCartCommand).mockResolvedValueOnce({
      ok: true,
      replayed: false,
      warnings: [],
      snapshot: cleanedV5,
    });

    await cleanUpSantaAdd(context, 1, entry, cleanup);

    expect(sendSharedCartCommand).toHaveBeenCalledWith(
      {
        operationId: 'cleanup-op-1',
        expectedVersion: 4,
        command: { type: 'remove', lineId: rejectedLine.id },
      },
      PROVIDER_SLUG
    );
    expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(false);
    expect(onSettled).toHaveBeenCalledWith('rejected');
    expect(context.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'command/failed', retryable: false })
    );
  });

  it('retains persisted cleanup on same-version transient failure and retryable read failure', async () => {
    const { cleanup, context, entry, onSettled } = makeFixture();
    persistSantaCleanupState(PROVIDER_SLUG, {
      operationId: cleanup.operationId,
      cookieEpoch: cleanup.cookieEpoch,
      receipt: cleanup.receipt,
      line: cleanup.line,
    });
    vi.mocked(sendSharedCartCommand).mockResolvedValueOnce({
      code: 'temporarily_unavailable',
      ok: false,
      retryable: true,
      snapshot: null,
    });
    vi.mocked(fetchSharedCartSnapshot).mockResolvedValueOnce({
      code: 'temporarily_unavailable',
      ok: false,
      retryable: true,
      snapshot: null,
    });

    await cleanUpSantaAdd(context, 1, entry, cleanup);

    expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(true);
    expect(onSettled).not.toHaveBeenCalled();
    expect(context.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'command/failed',
        retryable: true,
        santaCleanup: cleanup,
      })
    );
  });

  it('re-fences transient non-conflict cleanup when fallback read advanced with the unchanged line', async () => {
    const { cleanup, context, entry, onSettled } = makeFixture();
    const advanced = makeProviderSnapshot({
      version: 5,
      lines: [siblingLine, rejectedLine],
    });
    persistSantaCleanupState(PROVIDER_SLUG, {
      operationId: cleanup.operationId,
      cookieEpoch: cleanup.cookieEpoch,
      receipt: cleanup.receipt,
      line: cleanup.line,
    });
    vi.mocked(sendSharedCartCommand).mockResolvedValueOnce({
      code: 'rate_limited',
      ok: false,
      retryable: true,
      snapshot: null,
    });
    vi.mocked(fetchSharedCartSnapshot).mockResolvedValueOnce({
      ok: true,
      warnings: [],
      snapshot: advanced,
    });

    await cleanUpSantaAdd(context, 1, entry, cleanup);

    const retained = loadPersistedWebSantaRecoveries(PROVIDER_SLUG);
    expect(retained).toHaveLength(1);
    expect(retained[0]).toMatchObject({
      kind: 'cleanup',
      receipt: { version: 5 },
    });
    expect(retained[0]?.operationId).not.toBe('cleanup-op-1');
    expect(onSettled).not.toHaveBeenCalled();
  });

  it('clears persisted cleanup when fallback read shows the rejected line was already removed', async () => {
    const { cleanup, context, entry, onSettled } = makeFixture();
    const advancedRemoved = makeProviderSnapshot({
      version: 5,
      lines: [siblingLine],
    });
    persistSantaCleanupState(PROVIDER_SLUG, {
      operationId: cleanup.operationId,
      cookieEpoch: cleanup.cookieEpoch,
      receipt: cleanup.receipt,
      line: cleanup.line,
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

    await cleanUpSantaAdd(context, 1, entry, cleanup);

    expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(false);
    expect(onSettled).toHaveBeenCalledWith('rejected');
  });

  it('aborts cleanup on ownership loss or generation/epoch change', async () => {
    const { cleanup, context, entry, onSettled } = makeFixture();
    const missingLineReceipt = makeProviderSnapshot({ version: 4, lines: [] });
    await cleanUpSantaAdd(context, 1, entry, {
      ...cleanup,
      receipt: missingLineReceipt,
    });
    expect(sendSharedCartCommand).not.toHaveBeenCalled();
    expect(onSettled).toHaveBeenCalledWith('rejected');

    vi.clearAllMocks();
    vi.mocked(isCartCookieEpochCurrent).mockReturnValue(false);
    await cleanUpSantaAdd(context, 1, entry, cleanup);
    expect(sendSharedCartCommand).not.toHaveBeenCalled();
    expect(context.dispatch).not.toHaveBeenCalled();
  });

  it.each([
    'offline',
    'stale',
  ])('keeps the cleanup retryable if a conflict refresh is %s', async (failure) => {
    const { cleanup, context, entry, onSettled } = makeFixture();
    persistSantaCleanupState(PROVIDER_SLUG, cleanup);
    vi.mocked(sendSharedCartCommand).mockResolvedValueOnce({
      code: 'version_conflict',
      ok: false,
      retryable: false,
      snapshot: null,
    });
    vi.mocked(fetchSharedCartSnapshot).mockResolvedValueOnce(
      failure === 'offline'
        ? {
            code: 'temporarily_unavailable',
            ok: false,
            retryable: true,
            snapshot: null,
          }
        : {
            ok: true,
            warnings: [],
            snapshot: makeProviderSnapshot({ version: 3, lines: [] }),
          }
    );
    await cleanUpSantaAdd(context, 1, entry, cleanup);
    expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(true);
    expect(context.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'command/failed',
        retryable: true,
        santaCleanup: cleanup,
      })
    );
    expect(onSettled).not.toHaveBeenCalled();
  });

  it('re-fences repeated version conflicts until removal succeeds or caps out cleanly', async () => {
    const { cleanup, context, entry, onSettled } = makeFixture();
    const v5 = makeProviderSnapshot({
      version: 5,
      lines: [siblingLine, rejectedLine],
    });
    const v6 = makeProviderSnapshot({ version: 6, lines: [siblingLine] });
    vi.mocked(sendSharedCartCommand)
      .mockResolvedValueOnce({
        code: 'version_conflict',
        ok: false,
        retryable: false,
        snapshot: v5,
      })
      .mockResolvedValueOnce({
        ok: true,
        replayed: false,
        warnings: [],
        snapshot: v6,
      });

    await cleanUpSantaAdd(context, 1, entry, cleanup);

    expect(sendSharedCartCommand).toHaveBeenCalledTimes(2);
    expect(vi.mocked(sendSharedCartCommand).mock.calls[1]?.[0]).toMatchObject({
      expectedVersion: 5,
      command: { type: 'remove', lineId: rejectedLine.id },
    });
    expect(onSettled).toHaveBeenCalledWith('rejected');

    // Now test hitting MAX_CONFLICT_ATTEMPTS (3 re-fences -> 4 calls total).
    vi.clearAllMocks();
    persistSantaCleanupState(PROVIDER_SLUG, {
      operationId: cleanup.operationId,
      cookieEpoch: cleanup.cookieEpoch,
      receipt: cleanup.receipt,
      line: cleanup.line,
    });
    for (const v of [5, 6, 7, 8]) {
      vi.mocked(sendSharedCartCommand).mockResolvedValueOnce({
        code: 'version_conflict',
        ok: false,
        retryable: false,
        snapshot: makeProviderSnapshot({
          version: v,
          lines: [siblingLine, rejectedLine],
        }),
      });
    }

    await cleanUpSantaAdd(context, 1, entry, cleanup);

    expect(sendSharedCartCommand).toHaveBeenCalledTimes(4);
    expect(context.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'command/failed',
        retryable: true,
        santaCleanup: expect.objectContaining({
          receipt: expect.objectContaining({
            version: 8,
            cartId: receiptV4.cartId,
            merchantId: receiptV4.merchantId,
            currency: 'NGN',
            state: 'active',
            lines: [siblingLine, rejectedLine],
          }),
        }),
      })
    );
    expect(onSettled).not.toHaveBeenCalled();
  });

  it('supports resumeSantaCartCleanup and rejectSantaAdd directly', async () => {
    const empty = makeFixture();
    expect(resumeSantaCartCleanup(empty.context, 1, empty.entry)).toBeNull();

    const { context, entry, onSettled } = makeFixture({
      cookieEpoch: 'epoch-1',
      line: rejectedLine,
      operationId: 'cleanup-op-resume',
      receipt: receiptV4,
    });
    const v5 = makeProviderSnapshot({
      version: 5,
      lines: [siblingLine, rejectedLine],
    });
    const v6 = makeProviderSnapshot({ version: 6, lines: [siblingLine] });
    vi.mocked(fetchSharedCartSnapshot).mockResolvedValueOnce({
      ok: true,
      warnings: [],
      snapshot: v5,
    });
    vi.mocked(sendSharedCartCommand).mockResolvedValueOnce({
      ok: true,
      replayed: false,
      warnings: [],
      snapshot: v6,
    });

    await resumeSantaCartCleanup(context, 1, entry);

    expect(fetchSharedCartSnapshot).toHaveBeenCalledOnce();
    expect(sendSharedCartCommand).toHaveBeenCalledWith(
      expect.objectContaining({ expectedVersion: 5 }),
      PROVIDER_SLUG
    );
    expect(onSettled).toHaveBeenCalledWith('rejected');

    vi.clearAllMocks();
    rejectSantaAdd(context, 1, entry, receiptV4, receiptV4);
    expect(context.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'command/failed', retryable: false })
    );
  });
});
