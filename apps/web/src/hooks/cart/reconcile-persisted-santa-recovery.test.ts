import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reconcilePersistedWebSantaRecoveries } from './reconcile-persisted-santa-recovery';
import {
  hasPersistedWebSantaRecovery,
  isPinnedSantaLine,
  loadPersistedWebSantaRecoveries,
  persistSantaCleanupState,
  savePersistedWebSantaSent,
} from './santa-recovery-storage';
import {
  fetchSharedCartSnapshot,
  sendSharedCartCommand,
} from './shared-cart-client';
import {
  createLocalStorageMock,
  makeProviderCartLine,
  makeProviderSnapshot,
  PROVIDER_MERCHANT_ID,
  PROVIDER_SLUG,
} from './storefront-cart-provider.test-support';

vi.mock('./shared-cart-client', () => ({
  fetchSharedCartSnapshot: vi.fn(),
  sendSharedCartCommand: vi.fn(),
}));

const storage = createLocalStorageMock();
Object.defineProperty(window, 'localStorage', { value: storage });

const cartId = 'cart-1';
const verifiedLine = makeProviderCartLine({
  catalogUnitPriceMinor: 10_000,
  unitPriceMinor: 9800,
  lineTotalMinor: 9800,
  negotiatedUnitPriceMinor: 9800,
  negotiationStatus: 'accepted',
  isSantaOffer: true,
  santaOperationId: 'op-sent',
});
const normalizedLine = makeProviderCartLine({
  catalogUnitPriceMinor: 10_000,
  unitPriceMinor: 10_000,
  lineTotalMinor: 10_000,
  negotiatedUnitPriceMinor: 9800,
  negotiationStatus: 'pending',
  isSantaOffer: true,
  santaOperationId: 'op-sent',
});

describe('reconcilePersistedWebSantaRecoveries', () => {
  beforeEach(() => {
    storage.clear();
    vi.clearAllMocks();
  });

  function saveSent(
    overrides: Partial<{
      sentAt: number;
      expiresAt: string;
      catalogPrice: number;
      grantedPrice: number;
    }> = {}
  ) {
    savePersistedWebSantaSent(PROVIDER_SLUG, {
      kind: 'sent',
      merchantId: PROVIDER_MERCHANT_ID,
      cartId,
      cookieEpoch: null,
      operationId: 'op-sent',
      ...(overrides.sentAt !== undefined ? { sentAt: overrides.sentAt } : {}),
      before: {
        cartId,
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
        catalogPrice: overrides.catalogPrice ?? 100,
        grantedPrice: overrides.grantedPrice ?? 98,
        expiresAt: overrides.expiresAt ?? '2099-01-01T00:00:00.000Z',
      },
    });
  }

  it('pins the line and clears sent recovery when reload sees a verified Santa add', async () => {
    saveSent();
    const committed = makeProviderSnapshot({
      cartId,
      version: 4,
      lines: [verifiedLine],
    });
    const result = await reconcilePersistedWebSantaRecoveries(
      PROVIDER_SLUG,
      committed,
      () => true,
      null
    );
    expect(result).toBe(committed);
    expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(false);
    expect(isPinnedSantaLine(PROVIDER_SLUG, cartId, verifiedLine.id)).toBe(
      true
    );
    expect(sendSharedCartCommand).not.toHaveBeenCalled();
  });

  it('retains sent recovery on unchanged version while in-flight add may commit, then cleans up a normalized line at n+1', async () => {
    saveSent();
    const unchanged = makeProviderSnapshot({ cartId, version: 3, lines: [] });
    const first = await reconcilePersistedWebSantaRecoveries(
      PROVIDER_SLUG,
      unchanged,
      () => true,
      null
    );
    expect(first).toBe(unchanged);
    expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(true);
    expect(sendSharedCartCommand).not.toHaveBeenCalled();

    const committedNormalized = makeProviderSnapshot({
      cartId,
      version: 4,
      lines: [normalizedLine],
    });
    const cleaned = makeProviderSnapshot({ cartId, version: 5, lines: [] });
    vi.mocked(sendSharedCartCommand).mockResolvedValueOnce({
      ok: true,
      replayed: false,
      snapshot: cleaned,
      warnings: [],
    });

    const second = await reconcilePersistedWebSantaRecoveries(
      PROVIDER_SLUG,
      committedNormalized,
      () => true,
      null
    );
    expect(second).toBe(cleaned);
    expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(false);
    expect(sendSharedCartCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedVersion: 4,
        command: { type: 'remove', lineId: normalizedLine.id },
      }),
      PROVIDER_SLUG
    );
  });

  it('clears retained sent recovery without deleting an ordinary shopper add at n+1', async () => {
    saveSent();
    const unchanged = makeProviderSnapshot({ cartId, version: 3, lines: [] });
    await reconcilePersistedWebSantaRecoveries(
      PROVIDER_SLUG,
      unchanged,
      () => true,
      null
    );
    expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(true);

    const ordinaryAtNextVersion = makeProviderSnapshot({
      cartId,
      version: 4,
      lines: [
        makeProviderCartLine({
          id: 'ordinary-prod-1',
          item: { productId: 'prod-1' },
          catalogUnitPriceMinor: 10_000,
          unitPriceMinor: 10_000,
          lineTotalMinor: 10_000,
        }),
      ],
    });
    const result = await reconcilePersistedWebSantaRecoveries(
      PROVIDER_SLUG,
      ordinaryAtNextVersion,
      () => true,
      null
    );
    expect(result).toBe(ordinaryAtNextVersion);
    expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(false);
    expect(sendSharedCartCommand).not.toHaveBeenCalled();
  });

  it('removes a normalized Santa line found on reload after an interrupted add', async () => {
    saveSent();
    const committed = makeProviderSnapshot({
      cartId,
      version: 4,
      lines: [normalizedLine],
    });
    const cleaned = makeProviderSnapshot({ cartId, version: 5, lines: [] });
    vi.mocked(sendSharedCartCommand).mockResolvedValueOnce({
      ok: true,
      replayed: false,
      snapshot: cleaned,
      warnings: [],
    });

    const result = await reconcilePersistedWebSantaRecoveries(
      PROVIDER_SLUG,
      committed,
      () => true,
      null
    );
    expect(result).toBe(cleaned);
    expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(false);
    expect(sendSharedCartCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedVersion: 4,
        command: { type: 'remove', lineId: normalizedLine.id },
      }),
      PROVIDER_SLUG
    );
  });

  it.each([
    'offline',
    'stale',
  ])('keeps the cleanup receipt if a conflict refresh is %s', async (failure) => {
    const receipt = makeProviderSnapshot({
      cartId,
      version: 4,
      lines: [normalizedLine],
    });
    persistSantaCleanupState(PROVIDER_SLUG, {
      operationId: 'op-clean-offline',
      cookieEpoch: null,
      receipt,
      line: normalizedLine,
    });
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
            snapshot: makeProviderSnapshot({ cartId, version: 3, lines: [] }),
          }
    );
    expect(
      await reconcilePersistedWebSantaRecoveries(
        PROVIDER_SLUG,
        receipt,
        () => true,
        null
      )
    ).toBe(receipt);
    expect(loadPersistedWebSantaRecoveries(PROVIDER_SLUG)).toMatchObject([
      { operationId: 'op-clean-offline', receipt: { version: 4 } },
    ]);
    const advanced = makeProviderSnapshot({
      cartId,
      version: 5,
      lines: [normalizedLine],
    });
    const cleaned = makeProviderSnapshot({ cartId, version: 6, lines: [] });
    vi.mocked(sendSharedCartCommand).mockResolvedValueOnce({
      ok: true,
      replayed: false,
      warnings: [],
      snapshot: cleaned,
    });
    expect(
      await reconcilePersistedWebSantaRecoveries(
        PROVIDER_SLUG,
        advanced,
        () => true,
        null
      )
    ).toBe(cleaned);
    expect(sendSharedCartCommand).toHaveBeenLastCalledWith(
      expect.objectContaining({
        expectedVersion: 5,
        operationId: expect.not.stringMatching(/^op-clean-offline$/),
      }),
      PROVIDER_SLUG
    );
    expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(false);
  });

  it('re-fences persisted cleanup after an unrelated conflict and retains on transient failure', async () => {
    const receipt = makeProviderSnapshot({
      cartId,
      version: 4,
      lines: [normalizedLine],
    });
    const advanced = makeProviderSnapshot({
      cartId,
      version: 5,
      lines: [
        makeProviderCartLine({ id: 'other-line', item: { productId: 'p-2' } }),
        normalizedLine,
      ],
    });
    const cleaned = makeProviderSnapshot({
      cartId,
      version: 6,
      lines: [
        makeProviderCartLine({ id: 'other-line', item: { productId: 'p-2' } }),
      ],
    });
    persistSantaCleanupState(PROVIDER_SLUG, {
      operationId: 'op-clean-1',
      cookieEpoch: null,
      receipt,
      line: normalizedLine,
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

    const first = await reconcilePersistedWebSantaRecoveries(
      PROVIDER_SLUG,
      advanced,
      () => true,
      null
    );
    expect(first).toBe(advanced);
    const retained = loadPersistedWebSantaRecoveries(PROVIDER_SLUG);
    expect(retained).toHaveLength(1);
    expect(retained[0]).toMatchObject({
      kind: 'cleanup',
      receipt: { version: 5 },
    });

    vi.mocked(sendSharedCartCommand).mockResolvedValueOnce({
      ok: true,
      replayed: false,
      snapshot: cleaned,
      warnings: [],
    });
    const second = await reconcilePersistedWebSantaRecoveries(
      PROVIDER_SLUG,
      advanced,
      () => true,
      null
    );
    expect(second).toBe(cleaned);
    expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(false);
  });

  it('cleans up a normalized Santa line found after another tab advanced the cart to n+2', async () => {
    saveSent();
    const otherLine = makeProviderCartLine({
      id: 'other-line',
      item: { productId: 'prod-2' },
    });
    const advancedNormalized = makeProviderSnapshot({
      cartId,
      version: 5,
      lines: [otherLine, normalizedLine],
    });
    const cleaned = makeProviderSnapshot({
      cartId,
      version: 6,
      lines: [otherLine],
    });
    vi.mocked(sendSharedCartCommand).mockResolvedValueOnce({
      ok: true,
      replayed: false,
      snapshot: cleaned,
      warnings: [],
    });

    const result = await reconcilePersistedWebSantaRecoveries(
      PROVIDER_SLUG,
      advancedNormalized,
      () => true,
      null
    );
    expect(result).toBe(cleaned);
    expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(false);
    expect(sendSharedCartCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedVersion: 5,
        command: { type: 'remove', lineId: normalizedLine.id },
      }),
      PROVIDER_SLUG
    );
  });

  it('settles a verified Santa line after another tab advanced the cart to n+2', async () => {
    saveSent();
    const otherLine = makeProviderCartLine({
      id: 'other-line',
      item: { productId: 'prod-2' },
    });
    const advancedVerified = makeProviderSnapshot({
      cartId,
      version: 5,
      lines: [otherLine, verifiedLine],
    });

    const result = await reconcilePersistedWebSantaRecoveries(
      PROVIDER_SLUG,
      advancedVerified,
      () => true,
      null
    );
    expect(result).toBe(advancedVerified);
    expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(false);
    expect(isPinnedSantaLine(PROVIDER_SLUG, cartId, verifiedLine.id)).toBe(
      true
    );
    expect(sendSharedCartCommand).not.toHaveBeenCalled();
  });

  it('clears sent recovery without deleting an unrelated non-Santa line added at n+2', async () => {
    saveSent();
    const otherLine = makeProviderCartLine({
      id: 'other-line',
      item: { productId: 'prod-2' },
    });
    const unrelatedShopperLine = makeProviderCartLine({
      id: 'ordinary-prod-1',
      item: { productId: 'prod-1' },
      catalogUnitPriceMinor: 10_000,
      unitPriceMinor: 10_000,
      lineTotalMinor: 10_000,
    });
    const advancedUnrelated = makeProviderSnapshot({
      cartId,
      version: 5,
      lines: [otherLine, unrelatedShopperLine],
    });

    const result = await reconcilePersistedWebSantaRecoveries(
      PROVIDER_SLUG,
      advancedUnrelated,
      () => true,
      null
    );
    expect(result).toBe(advancedUnrelated);
    expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(false);
    expect(sendSharedCartCommand).not.toHaveBeenCalled();
  });

  it('retains sent recovery when reload receives a stale snapshot older than the before fence', async () => {
    saveSent();
    const stale = makeProviderSnapshot({ cartId, version: 2, lines: [] });

    const result = await reconcilePersistedWebSantaRecoveries(
      PROVIDER_SLUG,
      stale,
      () => true,
      null
    );
    expect(result).toBe(stale);
    expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(true);
    expect(sendSharedCartCommand).not.toHaveBeenCalled();
  });

  it('re-fences persisted cleanup to the fallback snapshot version on retryable non-conflict failure', async () => {
    const otherLine = makeProviderCartLine({
      id: 'other-line',
      item: { productId: 'p-2' },
    });
    const receipt = makeProviderSnapshot({
      cartId,
      version: 4,
      lines: [normalizedLine],
    });
    const fallbackAdvanced = makeProviderSnapshot({
      cartId,
      version: 5,
      lines: [otherLine, normalizedLine],
    });
    persistSantaCleanupState(PROVIDER_SLUG, {
      operationId: 'op-clean-retryable',
      cookieEpoch: null,
      receipt,
      line: normalizedLine,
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
      snapshot: fallbackAdvanced,
    });

    const result = await reconcilePersistedWebSantaRecoveries(
      PROVIDER_SLUG,
      receipt,
      () => true,
      null
    );
    expect(result).toBe(fallbackAdvanced);
    const retained = loadPersistedWebSantaRecoveries(PROVIDER_SLUG);
    expect(retained).toHaveLength(1);
    expect(retained[0]).toMatchObject({
      kind: 'cleanup',
      receipt: { version: 5 },
    });
    expect(retained[0]?.operationId).not.toBe('op-clean-retryable');
  });

  it('expires stale sent recovery past offer expiry or grace window so it cannot claim a later full-price Santa offer', async () => {
    const expiredAt = new Date(Date.now() - 61_000).toISOString();
    saveSent({
      expiresAt: expiredAt,
      sentAt: Date.now() - 65_000,
      catalogPrice: 100,
      grantedPrice: 100,
    });
    const unchanged = makeProviderSnapshot({ cartId, version: 3, lines: [] });
    const afterSameVersion = await reconcilePersistedWebSantaRecoveries(
      PROVIDER_SLUG,
      unchanged,
      () => true,
      null
    );
    expect(afterSameVersion).toBe(unchanged);
    expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(false);

    const newFullPriceSantaLine = makeProviderCartLine({
      catalogUnitPriceMinor: 12_000,
      unitPriceMinor: 12_000,
      lineTotalMinor: 12_000,
      isSantaOffer: true,
    });
    const nextSnapshot = makeProviderSnapshot({
      cartId,
      version: 4,
      lines: [newFullPriceSantaLine],
    });
    const afterNewOffer = await reconcilePersistedWebSantaRecoveries(
      PROVIDER_SLUG,
      nextSnapshot,
      () => true,
      null
    );
    expect(afterNewOffer).toBe(nextSnapshot);
    expect(sendSharedCartCommand).not.toHaveBeenCalled();
  });

  it('retains sent recovery on unchanged version within grace window', async () => {
    saveSent({ sentAt: Date.now() - 5_000 });
    const unchanged = makeProviderSnapshot({ cartId, version: 3, lines: [] });
    const result = await reconcilePersistedWebSantaRecoveries(
      PROVIDER_SLUG,
      unchanged,
      () => true,
      null
    );
    expect(result).toBe(unchanged);
    expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(true);
    expect(sendSharedCartCommand).not.toHaveBeenCalled();
  });

  it('ignores an unrelated non-Santa negotiated line added by another tab at the same price', async () => {
    saveSent();
    const ordinaryNegotiated = makeProviderCartLine({
      catalogUnitPriceMinor: 10_000,
      lineTotalMinor: 9800,
      negotiatedUnitPriceMinor: 9800,
      negotiationStatus: 'accepted',
      unitPriceMinor: 9800,
    });
    const otherTabCart = makeProviderSnapshot({
      cartId,
      version: 4,
      lines: [ordinaryNegotiated],
    });

    const result = await reconcilePersistedWebSantaRecoveries(
      PROVIDER_SLUG,
      otherTabCart,
      () => true,
      null
    );
    expect(result).toBe(otherTabCart);
    expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(false);
    expect(sendSharedCartCommand).not.toHaveBeenCalled();
  });
});
