import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useCart } from './cart-context';
import { hasPersistedWebSantaRecovery } from './santa-recovery-storage';
import {
  fetchSharedCartProducts,
  fetchSharedCartSnapshot,
  sendSharedCartCommand,
} from './shared-cart-client';
import { StorefrontCartProvider } from './storefront-cart-provider';
import {
  createLocalStorageMock,
  makeProviderCartLine,
  makeProviderProduct,
  makeProviderSnapshot,
  mockAdoptedProviderCart,
  PROVIDER_MERCHANT_ID,
  PROVIDER_SLUG,
  resetCartSessionHintForTests,
} from './storefront-cart-provider.test-support';

vi.mock('./shared-cart-client', () => ({
  bootstrapSharedCart: vi.fn(),
  createSharedCart: vi.fn(),
  fetchSharedCartProducts: vi.fn(),
  fetchSharedCartSnapshot: vi.fn(),
  sendSharedCartCommand: vi.fn(),
}));

const storage = createLocalStorageMock();
Object.defineProperty(window, 'localStorage', { value: storage });

function wrapper({ children }: { children: ReactNode }) {
  return (
    <StorefrontCartProvider
      merchantId={PROVIDER_MERCHANT_ID}
      merchantSlug={PROVIDER_SLUG}
      sharedCartEnabled
    >
      {children}
    </StorefrontCartProvider>
  );
}

const acceptedLine = makeProviderCartLine({
  catalogUnitPriceMinor: 10_000,
  lineTotalMinor: 9800,
  negotiatedUnitPriceMinor: 9800,
  negotiationStatus: 'accepted',
  unitPriceMinor: 9800,
  isSantaOffer: true,
});

const rejectedLine = makeProviderCartLine({
  catalogUnitPriceMinor: 10_000,
  negotiatedUnitPriceMinor: 9800,
  negotiationStatus: 'pending',
  isSantaOffer: true,
});

function rejectedAddReceipt() {
  const command = vi.mocked(sendSharedCartCommand).mock.calls[0]?.[0];
  if (command?.command.type !== 'add') throw new Error('Missing original add');
  return { ...rejectedLine, santaOperationId: command.operationId };
}

const offer = () => {
  const product = { ...makeProviderProduct(), max_discount_percentage: 2 };
  return {
    product,
    options: {
      santaOffer: {
        productId: product.id,
        slug: 'phone',
        name: product.name,
        catalogPrice: 100,
        grantedPrice: 98,
        currency: 'NGN',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
    },
  };
};

beforeEach(() => {
  storage.clear();
  resetCartSessionHintForTests();
  vi.clearAllMocks();
  vi.mocked(fetchSharedCartProducts).mockResolvedValue(new Map());
});

it('recovers and cleans up a normalized Santa add across a full provider reload', async () => {
  mockAdoptedProviderCart([]);
  const sendDeferred: {
    resolve: (v: Awaited<ReturnType<typeof sendSharedCartCommand>>) => void;
  } = { resolve: () => undefined };
  vi.mocked(sendSharedCartCommand).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        sendDeferred.resolve = resolve;
      })
  );

  const firstMount = renderHook(() => useCart(), { wrapper });
  await waitFor(() => expect(firstMount.result.current.isHydrated).toBe(true));

  const added = offer();
  act(() => {
    firstMount.result.current.addToCart(added.product, 1, added.options);
  });
  await waitFor(() =>
    expect(vi.mocked(sendSharedCartCommand)).toHaveBeenCalledTimes(1)
  );
  expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(true);

  firstMount.unmount();

  const normalizedV4 = makeProviderSnapshot({
    version: 4,
    lines: [rejectedAddReceipt()],
  });
  const cleanedV5 = makeProviderSnapshot({ version: 5, lines: [] });
  vi.mocked(fetchSharedCartSnapshot).mockResolvedValueOnce({
    ok: true,
    snapshot: normalizedV4,
    warnings: [],
  });
  vi.mocked(sendSharedCartCommand).mockResolvedValueOnce({
    ok: true,
    replayed: false,
    snapshot: cleanedV5,
    warnings: [],
  });

  const reloaded = renderHook(() => useCart(), { wrapper });
  await waitFor(() =>
    expect(vi.mocked(sendSharedCartCommand)).toHaveBeenCalledTimes(2)
  );
  expect(vi.mocked(sendSharedCartCommand).mock.calls[1]?.[0]).toMatchObject({
    expectedVersion: 4,
    command: { type: 'remove', lineId: rejectedLine.id },
  });
  await waitFor(() => expect(reloaded.result.current.cart).toEqual([]));
  expect(hasPersistedWebSantaRecovery(PROVIDER_SLUG)).toBe(false);
});

it('pins a confirmed Santa line across reload so updateQuantity cannot raise quantity above 1', async () => {
  mockAdoptedProviderCart([]);
  const committed = makeProviderSnapshot({
    version: 4,
    lines: [acceptedLine],
  });
  vi.mocked(sendSharedCartCommand).mockResolvedValueOnce({
    ok: true,
    replayed: false,
    snapshot: committed,
    warnings: [],
  });

  const firstMount = renderHook(() => useCart(), { wrapper });
  await waitFor(() => expect(firstMount.result.current.isHydrated).toBe(true));
  const added = offer();
  act(() => {
    firstMount.result.current.addToCart(added.product, 1, added.options);
  });
  await waitFor(() => expect(firstMount.result.current.cart).toHaveLength(1));
  firstMount.unmount();

  vi.mocked(fetchSharedCartSnapshot).mockResolvedValueOnce({
    ok: true,
    snapshot: committed,
    warnings: [],
  });
  const reloaded = renderHook(() => useCart(), { wrapper });
  await waitFor(() => expect(reloaded.result.current.cart).toHaveLength(1));

  act(() => {
    reloaded.result.current.updateQuantity(acceptedLine.id, 4);
  });
  expect(vi.mocked(sendSharedCartCommand)).toHaveBeenCalledTimes(1);
});

it('recovers and cleans up a normalized Santa add on reload even after another tab advances the cart version', async () => {
  mockAdoptedProviderCart([]);
  vi.mocked(sendSharedCartCommand).mockImplementationOnce(
    () => new Promise(() => undefined)
  );

  const firstMount = renderHook(() => useCart(), { wrapper });
  await waitFor(() => expect(firstMount.result.current.isHydrated).toBe(true));

  const added = offer();
  act(() => {
    firstMount.result.current.addToCart(added.product, 1, added.options);
  });
  await waitFor(() =>
    expect(vi.mocked(sendSharedCartCommand)).toHaveBeenCalledTimes(1)
  );
  firstMount.unmount();

  const otherLine = makeProviderCartLine({
    id: 'other-tab-line',
    item: { productId: 'prod-2' },
  });
  const advancedV5 = makeProviderSnapshot({
    version: 5,
    lines: [otherLine, rejectedAddReceipt()],
  });
  const cleanedV6 = makeProviderSnapshot({ version: 6, lines: [otherLine] });
  vi.mocked(fetchSharedCartSnapshot).mockResolvedValueOnce({
    ok: true,
    snapshot: advancedV5,
    warnings: [],
  });
  vi.mocked(sendSharedCartCommand).mockResolvedValueOnce({
    ok: true,
    replayed: false,
    snapshot: cleanedV6,
    warnings: [],
  });

  const reloaded = renderHook(() => useCart(), { wrapper });
  await waitFor(() =>
    expect(vi.mocked(sendSharedCartCommand)).toHaveBeenCalledTimes(2)
  );
  expect(vi.mocked(sendSharedCartCommand).mock.calls[1]?.[0]).toMatchObject({
    expectedVersion: 5,
    command: { type: 'remove', lineId: rejectedLine.id },
  });
  await waitFor(() =>
    expect(reloaded.result.current.cart.map((i) => i.id)).toEqual(['prod-2'])
  );
});
