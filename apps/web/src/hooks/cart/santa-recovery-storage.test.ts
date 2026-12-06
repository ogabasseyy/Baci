import type { CartSnapshot } from '@baci/shared/cart';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearAllPersistedWebSantaRecoveries,
  clearPersistedWebSantaRecovery,
  getSantaRecoveryStorageKey,
  hasPersistedWebSantaRecovery,
  isPinnedSantaLine,
  loadPersistedWebSantaRecoveries,
  persistSantaCleanupState,
  prunePinnedSantaLines,
  recordPinnedSantaLine,
  savePersistedWebSantaSent,
  settlePersistedWebSantaOffer,
} from './santa-recovery-storage';
import { createLocalStorageMock } from './storefront-cart-provider.test-support';

const storage = createLocalStorageMock();
Object.defineProperty(window, 'localStorage', { value: storage });

const slug = 'ogabassey';
const cartId = '22222222-2222-4222-8222-222222222222';
const merchantId = '11111111-1111-4111-8111-111111111111';

const snapshot: CartSnapshot = {
  cartId,
  merchantId,
  state: 'active',
  version: 4,
  currency: 'NGN',
  lines: [
    {
      id: 'santa-line',
      item: { productId: 'prod-1' },
      quantity: 1,
      unitPriceMinor: 9800,
      catalogUnitPriceMinor: 10_000,
      lineTotalMinor: 9800,
      negotiatedUnitPriceMinor: 9800,
      negotiationStatus: 'accepted',
    },
  ],
  subtotalMinor: 9800,
  totalMinor: 9800,
  estimatedTotals: false,
  expiresAt: '2099-01-01T00:00:00.000Z',
};

describe('santa-recovery-storage', () => {
  beforeEach(() => {
    storage.clear();
  });

  it('tracks and prunes pinned Santa line IDs per active cart', () => {
    recordPinnedSantaLine(slug, cartId, 'santa-line');
    expect(isPinnedSantaLine(slug, cartId, 'santa-line')).toBe(true);
    expect(isPinnedSantaLine(slug, 'other-cart', 'santa-line')).toBe(false);

    prunePinnedSantaLines(slug, snapshot);
    expect(isPinnedSantaLine(slug, cartId, 'santa-line')).toBe(true);

    prunePinnedSantaLines(slug, { ...snapshot, lines: [] });
    expect(isPinnedSantaLine(slug, cartId, 'santa-line')).toBe(false);

    recordPinnedSantaLine(slug, cartId, 'santa-line');
    prunePinnedSantaLines(slug, { ...snapshot, state: 'completed' });
    expect(isPinnedSantaLine(slug, cartId, 'santa-line')).toBe(false);
  });

  it('persists, replaces, and settles sent and cleanup recovery records', () => {
    savePersistedWebSantaSent(slug, {
      kind: 'sent',
      merchantId,
      cartId,
      cookieEpoch: 'epoch-1',
      operationId: 'op-sent',
      before: {
        cartId,
        merchantId,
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
    });
    expect(hasPersistedWebSantaRecovery(slug)).toBe(true);

    persistSantaCleanupState(
      slug,
      {
        operationId: 'op-clean',
        cookieEpoch: 'epoch-1',
        receipt: snapshot,
        line: snapshot.lines[0],
      },
      'op-sent'
    );
    const records = loadPersistedWebSantaRecoveries(slug);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      kind: 'cleanup',
      operationId: 'op-clean',
    });

    settlePersistedWebSantaOffer(slug, 'op-clean', cartId, 'santa-line');
    expect(hasPersistedWebSantaRecovery(slug)).toBe(false);
    expect(isPinnedSantaLine(slug, cartId, 'santa-line')).toBe(true);
  });

  it('ignores malformed payloads and clears storage cleanly when empty', () => {
    window.localStorage.setItem(
      getSantaRecoveryStorageKey(slug),
      JSON.stringify({
        pinnedLines: { cartId: '', lineIds: [123] },
        recoveries: [null, { kind: 'sent', operationId: '' }],
      })
    );
    expect(loadPersistedWebSantaRecoveries(slug)).toEqual([]);
    expect(isPinnedSantaLine(slug, cartId, 'santa-line')).toBe(false);

    window.localStorage.setItem(getSantaRecoveryStorageKey(slug), '{bad json');
    expect(loadPersistedWebSantaRecoveries(slug)).toEqual([]);

    clearPersistedWebSantaRecovery(slug, 'missing');
    clearAllPersistedWebSantaRecoveries(slug);
  });
});
