import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isCartCookieEpochCurrent } from './cart-cross-tab-lock';
import {
  clearPersistedWebSantaRecovery,
  hasPersistedWebSantaRecovery,
  loadPersistedWebSantaRecoveries,
} from './santa-recovery-storage';
import {
  createSentSantaRecovery,
  prepareSentSantaReplay,
} from './santa-sent-recovery';
import type { SharedCartPendingEntry } from './shared-cart-state';
import {
  createLocalStorageMock,
  makeProviderProduct,
  makeProviderSnapshot,
  PROVIDER_MERCHANT_ID,
  PROVIDER_SLUG,
} from './storefront-cart-provider.test-support';

vi.mock('./cart-cross-tab-lock', () => ({ isCartCookieEpochCurrent: vi.fn() }));

const storage = createLocalStorageMock();
Object.defineProperty(window, 'localStorage', { value: storage });

function makeEntry(
  expiresAt = new Date(Date.now() + 60_000).toISOString(),
  onSettled = vi.fn()
): { entry: SharedCartPendingEntry; onSettled: typeof onSettled } {
  return {
    onSettled,
    entry: {
      attempts: 0,
      operationId: 'op-santa-sent',
      state: 'sending',
      intent: {
        kind: 'add',
        tempId: 'temp-1',
        product: makeProviderProduct(),
        quantity: 1,
        options: {
          santaOffer: {
            santaOfferId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            productId: 'prod-1',
            slug: 'phone',
            name: 'Phone',
            catalogPrice: 100,
            grantedPrice: 98,
            currency: 'NGN',
            expiresAt,
            onSettled,
          },
        },
      },
    },
  };
}

describe('santa-sent-recovery', () => {
  beforeEach(() => {
    storage.clear();
    vi.clearAllMocks();
    vi.mocked(isCartCookieEpochCurrent).mockReturnValue(true);
  });

  it('persists sent fence with sentAt timestamp and clears on reject', () => {
    const dispatch = vi.fn();
    const fetchSnapshot = vi.fn();
    const { entry, onSettled } = makeEntry();
    const recovery = createSentSantaRecovery({
      cookieEpoch: 'epoch-1',
      dispatch,
      entry,
      fetchSnapshot,
      generation: 1,
      generationRef: { current: 1 },
      merchantSlug: PROVIDER_SLUG,
    });
    const before = makeProviderSnapshot({ version: 3, lines: [] });
    const envelope = {
      operationId: 'op-santa-sent',
      expectedVersion: 3,
      command: {
        type: 'add' as const,
        item: { productId: 'prod-1' },
        quantity: 1,
      },
    };

    recovery.beforeSend(before, envelope, false);
    const saved = loadPersistedWebSantaRecoveries(PROVIDER_SLUG);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      kind: 'sent',
      operationId: 'op-santa-sent',
      merchantId: PROVIDER_MERCHANT_ID,
      sentAt: expect.any(Number),
      offer: { santaOfferId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
    });

    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 30_000);
    recovery.beforeSend(before, envelope, false);
    now.mockRestore();
    expect(loadPersistedWebSantaRecoveries(PROVIDER_SLUG)).toEqual(saved);

    recovery.reject();
    expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(false);
    expect(onSettled).toHaveBeenCalledWith('rejected');
  });

  it('skips persistence when running inside experience mode', () => {
    const { entry } = makeEntry();
    const recovery = createSentSantaRecovery({
      cookieEpoch: 'epoch-1',
      dispatch: vi.fn(),
      entry,
      fetchSnapshot: vi.fn(),
      generation: 1,
      generationRef: { current: 1 },
      merchantSlug: PROVIDER_SLUG,
    });
    const before = makeProviderSnapshot({ version: 3, lines: [] });
    recovery.beforeSend(
      before,
      {
        operationId: 'op-exp',
        expectedVersion: 3,
        command: { type: 'add', item: { productId: 'prod-1' }, quantity: 1 },
      },
      true
    );
    expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(false);
    clearPersistedWebSantaRecovery(PROVIDER_SLUG, 'op-exp');
  });

  it('handles replay expiry cleanly via prepareSentSantaReplay', async () => {
    const { entry } = makeEntry(new Date(Date.now() - 10_000).toISOString());
    const before = makeProviderSnapshot({ version: 3, lines: [] });
    const dispatch = vi.fn();
    const failCommand = vi.fn();
    const ok = await prepareSentSantaReplay(
      {
        before,
        envelope: {
          operationId: 'op-santa-sent',
          expectedVersion: 3,
          command: { type: 'add', item: { productId: 'prod-1' }, quantity: 1 },
        },
      },
      entry,
      before,
      1,
      () => true,
      dispatch,
      failCommand,
      vi.fn().mockResolvedValue({ ok: true, warnings: [], snapshot: before })
    );
    expect(ok).toBe(false);
    expect(failCommand).toHaveBeenCalledWith(
      'not_found',
      false,
      undefined,
      'unconfirmed'
    );
  });
});
