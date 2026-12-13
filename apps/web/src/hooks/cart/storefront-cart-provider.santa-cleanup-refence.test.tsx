import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCart } from './cart-context';
import {
  fetchSharedCartProducts,
  fetchSharedCartSnapshot,
  sendSharedCartCommand,
} from './shared-cart-client';
import { MAX_CONFLICT_ATTEMPTS } from './shared-cart-display';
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

const unavailable = {
  code: 'temporarily_unavailable',
  ok: false,
  retryable: true,
  snapshot: null,
} as const;

beforeEach(() => {
  storage.clear();
  resetCartSessionHintForTests();
  vi.resetAllMocks();
  vi.mocked(fetchSharedCartProducts).mockResolvedValue(new Map());
});

afterEach(() => {
  vi.restoreAllMocks();
  resetCartSessionHintForTests();
});

it('re-fences a retained Santa cleanup once when another client adds an unrelated item', async () => {
  mockAdoptedProviderCart([], 3);
  const { result } = renderHook(() => useCart(), { wrapper });
  await waitFor(() => expect(result.current.sharedCartRef?.version).toBe(3));
  const rejectedLine = makeProviderCartLine({
    negotiatedUnitPriceMinor: 9800,
    negotiationStatus: 'pending',
  });
  const other = makeProviderCartLine({
    id: 'later-line',
    item: { productId: 'other' },
  });
  const ownReceipt = makeProviderSnapshot({
    version: 4,
    lines: [rejectedLine],
  });
  const advanced = makeProviderSnapshot({
    version: 5,
    lines: [rejectedLine, other],
  });
  const settled = makeProviderSnapshot({
    version: 6,
    lines: [other],
  });
  vi.mocked(fetchSharedCartSnapshot)
    .mockResolvedValueOnce(unavailable)
    .mockResolvedValue({ ok: true, warnings: [], snapshot: advanced });
  vi.mocked(sendSharedCartCommand)
    .mockResolvedValueOnce({
      ok: true,
      replayed: false,
      snapshot: ownReceipt,
      warnings: [],
    })
    .mockResolvedValueOnce(unavailable)
    .mockResolvedValueOnce({
      ok: true,
      replayed: false,
      snapshot: settled,
      warnings: [],
    });
  const product = { ...makeProviderProduct(), max_discount_percentage: 2 };
  const onSettled = vi.fn();
  act(() => {
    result.current.addToCart(product, 1, {
      santaOffer: {
        productId: product.id,
        slug: 'phone',
        name: product.name,
        catalogPrice: 100,
        grantedPrice: 98,
        currency: 'NGN',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        onSettled,
      },
    });
  });
  await waitFor(() => expect(result.current.syncStatus).toBe('retrying'));
  expect(result.current.cart).toHaveLength(0);
  act(() => result.current.retryPendingSync?.());
  await waitFor(() =>
    expect(onSettled).toHaveBeenCalledExactlyOnceWith('rejected')
  );
  const wires = vi
    .mocked(sendSharedCartCommand)
    .mock.calls.map(([wire]) => wire);
  expect(wires.map((wire) => wire.command.type)).toEqual([
    'add',
    'remove',
    'remove',
  ]);
  expect(wires[1]).toMatchObject({
    expectedVersion: 4,
    command: { type: 'remove', lineId: rejectedLine.id },
  });
  expect(wires[2]).toMatchObject({
    expectedVersion: 5,
    command: { type: 'remove', lineId: rejectedLine.id },
  });
  expect(wires[2].operationId).not.toBe(wires[1].operationId);
  expect(result.current.cart.map((line) => line.id)).toEqual(['other']);
  expect(onSettled).toHaveBeenCalledOnce();
});

it('bounds per-attempt re-fencing at MAX_CONFLICT_ATTEMPTS and completes removal on retry', async () => {
  mockAdoptedProviderCart([], 3);
  const { result } = renderHook(() => useCart(), { wrapper });
  await waitFor(() => expect(result.current.sharedCartRef?.version).toBe(3));
  const rejectedLine = makeProviderCartLine({
    negotiatedUnitPriceMinor: 9800,
    negotiationStatus: 'pending',
  });
  const other = makeProviderCartLine({
    id: 'later-line',
    item: { productId: 'other' },
  });
  const snap = (version: number, withRejected = true) =>
    makeProviderSnapshot({
      version,
      lines: withRejected ? [rejectedLine, other] : [other],
    });
  const conflict = (version: number) =>
    ({
      ok: false,
      code: 'version_conflict',
      retryable: false,
      snapshot: snap(version),
    }) as const;
  vi.mocked(fetchSharedCartSnapshot).mockResolvedValue({
    ok: true,
    warnings: [],
    snapshot: snap(8),
  });
  vi.mocked(sendSharedCartCommand)
    .mockResolvedValueOnce({
      ok: true,
      replayed: false,
      snapshot: makeProviderSnapshot({ version: 4, lines: [rejectedLine] }),
      warnings: [],
    })
    .mockResolvedValueOnce(conflict(5))
    .mockResolvedValueOnce(conflict(6))
    .mockResolvedValueOnce(conflict(7))
    .mockResolvedValueOnce(conflict(8))
    .mockResolvedValueOnce({
      ok: true,
      replayed: false,
      snapshot: snap(9, false),
      warnings: [],
    });
  const product = { ...makeProviderProduct(), max_discount_percentage: 2 };
  const onSettled = vi.fn();
  act(() => {
    result.current.addToCart(product, 1, {
      santaOffer: {
        productId: product.id,
        slug: 'phone',
        name: product.name,
        catalogPrice: 100,
        grantedPrice: 98,
        currency: 'NGN',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        onSettled,
      },
    });
  });
  await waitFor(() => expect(result.current.syncStatus).toBe('retrying'));
  expect(onSettled).not.toHaveBeenCalled();
  expect(sendSharedCartCommand).toHaveBeenCalledTimes(5);
  act(() => result.current.retryPendingSync?.());
  await waitFor(() =>
    expect(onSettled).toHaveBeenCalledExactlyOnceWith('rejected')
  );
  const wires = vi
    .mocked(sendSharedCartCommand)
    .mock.calls.map(([wire]) => wire);
  expect(wires.map((wire) => wire.command.type)).toEqual([
    'add',
    'remove',
    'remove',
    'remove',
    'remove',
    'remove',
  ]);
  expect(wires.slice(1).map((wire) => wire.expectedVersion)).toEqual([
    4, 5, 6, 7, 8,
  ]);
  expect(result.current.cart.map((line) => line.id)).toEqual(['other']);
});

it('settles Santa as rejected once when version conflicts exceed MAX_CONFLICT_ATTEMPTS', async () => {
  mockAdoptedProviderCart([], 3);
  const { result } = renderHook(() => useCart(), { wrapper });
  await waitFor(() => expect(result.current.sharedCartRef?.version).toBe(3));
  vi.mocked(sendSharedCartCommand).mockResolvedValue({
    ok: false,
    code: 'version_conflict',
    retryable: false,
    snapshot: makeProviderSnapshot({ version: 4, lines: [] }),
  });
  const product = { ...makeProviderProduct(), max_discount_percentage: 2 };
  const onSettled = vi.fn();
  act(() => {
    result.current.addToCart(product, 1, {
      santaOffer: {
        productId: product.id,
        slug: 'phone',
        name: product.name,
        catalogPrice: 100,
        grantedPrice: 98,
        currency: 'NGN',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        onSettled,
      },
    });
  });
  await waitFor(() =>
    expect(onSettled).toHaveBeenCalledExactlyOnceWith('rejected')
  );
  expect(sendSharedCartCommand).toHaveBeenCalledTimes(
    MAX_CONFLICT_ATTEMPTS + 1
  );
  expect(result.current.syncStatus).toBe('error');
  expect(result.current.syncError).toBe('version_conflict');
});
