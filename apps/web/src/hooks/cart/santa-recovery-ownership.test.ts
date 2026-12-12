import { beforeEach, expect, it, vi } from 'vitest';
import { reconcilePersistedWebSantaRecoveries } from './reconcile-persisted-santa-recovery';
import { resolveSentSantaRecovery } from './santa-recovery-ownership';
import {
  hasPersistedWebSantaRecovery,
  isPinnedSantaLine,
  savePersistedWebSantaSent,
} from './santa-recovery-storage';
import type { PersistedWebSantaSent } from './santa-recovery-validation';
import { sendSharedCartCommand } from './shared-cart-client';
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
const first = 'c84ecc47-61ac-4763-a033-0e95e095f43c';
const later = '5300c1bf-81bb-4867-b5c1-ecece7a5beb1';
const cartId = 'cart-1';

beforeEach(() => {
  storage.clear();
  vi.clearAllMocks();
});

function sent(age: number, expiresIn: number): PersistedWebSantaSent {
  return {
    kind: 'sent',
    merchantId: PROVIDER_MERCHANT_ID,
    cartId,
    cookieEpoch: null,
    operationId: 'first-request',
    sentAt: Date.now() - age,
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
      santaOfferId: first,
      slug: 'phone',
      name: 'Phone',
      currency: 'NGN',
      catalogPrice: 100,
      grantedPrice: 100,
      expiresAt: new Date(Date.now() + expiresIn).toISOString(),
    },
  };
}

it('requires the same operation even for a matching, reusable grant', () => {
  const line = makeProviderCartLine({
    isSantaOffer: true,
    santaOfferId: first,
    santaOperationId: 'first-request',
    unitPriceMinor: 10000,
    catalogUnitPriceMinor: 10000,
    lineTotalMinor: 10000,
  });
  const snapshot = makeProviderSnapshot({ cartId, version: 4, lines: [line] });
  const record = sent(1000, 60000);
  expect(resolveSentSantaRecovery(snapshot, record)).toBe(line);
  for (const santaOperationId of [undefined, 'different-add']) {
    expect(
      resolveSentSantaRecovery(
        { ...snapshot, lines: [{ ...line, santaOperationId }] },
        record
      )
    ).toBeNull();
  }
  expect(resolveSentSantaRecovery({ ...snapshot, version: 3 }, record)).toBe(
    'wait'
  );
  expect(
    resolveSentSantaRecovery({ ...snapshot, currency: 'USD' }, record)
  ).toBeNull();
  expect(resolveSentSantaRecovery(snapshot, sent(65000, 60000))).toBe(line);
});

it.each([
  { version: 4, age: 65000, expiresIn: 60000, grant: undefined, price: 120 },
  { version: 5, age: 1000, expiresIn: -65000, grant: undefined, price: 120 },
  { version: 5, age: 65000, expiresIn: 60000, grant: undefined, price: 100 },
  { version: 4, age: 1000, expiresIn: 60000, grant: later, price: 120 },
  { version: 4, age: 1000, expiresIn: 60000, grant: later, price: 100 },
  { version: 4, age: 1000, expiresIn: 60000, grant: undefined, price: 120 },
])('leaves an unproven offer alone on the first recovered snapshot %#', async ({
  version,
  age,
  expiresIn,
  grant,
  price,
}) => {
  savePersistedWebSantaSent(PROVIDER_SLUG, sent(age, expiresIn));
  const line = makeProviderCartLine({
    isSantaOffer: true,
    santaOfferId: grant,
    catalogUnitPriceMinor: price * 100,
    unitPriceMinor: price * 100,
    lineTotalMinor: price * 100,
  });
  const snapshot = makeProviderSnapshot({ cartId, version, lines: [line] });
  const result = await reconcilePersistedWebSantaRecoveries(
    PROVIDER_SLUG,
    snapshot,
    () => true,
    null
  );
  expect(result).toBe(snapshot);
  expect(sendSharedCartCommand).not.toHaveBeenCalled();
  expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(false);
  expect(isPinnedSantaLine(PROVIDER_SLUG, cartId, line.id)).toBe(false);
});

it.each([
  { age: 1000, grantedPrice: 100, withSibling: false },
  { age: 1000, grantedPrice: 98, withSibling: false },
  { age: 65000, grantedPrice: 98, withSibling: true },
])('cleans up only the proven operation when the catalog changes %#', async ({
  age,
  grantedPrice,
  withSibling,
}) => {
  const record = sent(age, 60000);
  record.offer.grantedPrice = grantedPrice;
  savePersistedWebSantaSent(PROVIDER_SLUG, record);
  const repriced = makeProviderCartLine({
    isSantaOffer: true,
    santaOperationId: record.operationId,
    catalogUnitPriceMinor: 12000,
    unitPriceMinor: 12000,
    lineTotalMinor: 12000,
  });
  const siblings = withSibling ? [makeProviderCartLine({ id: 'regular' })] : [];
  const snapshot = makeProviderSnapshot({
    cartId,
    version: 5,
    lines: [...siblings, repriced],
  });
  const cleaned = makeProviderSnapshot({ cartId, version: 6, lines: siblings });
  vi.mocked(sendSharedCartCommand).mockResolvedValueOnce({
    ok: true,
    replayed: false,
    warnings: [],
    snapshot: cleaned,
  });
  expect(
    await reconcilePersistedWebSantaRecoveries(
      PROVIDER_SLUG,
      snapshot,
      () => true,
      null
    )
  ).toBe(cleaned);
  expect(sendSharedCartCommand).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      expectedVersion: 5,
      command: { type: 'remove', lineId: repriced.id },
    }),
    PROVIDER_SLUG
  );
  expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(false);
});
