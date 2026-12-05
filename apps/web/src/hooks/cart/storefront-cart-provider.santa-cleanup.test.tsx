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

it.each([
  'unchanged',
  'newer version',
  'duplicate line ID',
])('resolves an uncertain removal without replaying the original Santa add (%s)', async (state) => {
  mockAdoptedProviderCart([], 3);
  const { result } = renderHook(() => useCart(), { wrapper });
  await waitFor(() => expect(result.current.sharedCartRef?.version).toBe(3));
  const rejectedLine = makeProviderCartLine({
    negotiatedUnitPriceMinor: 9800,
    negotiationStatus: 'pending',
  });
  const ownReceipt = makeProviderSnapshot({
    version: 4,
    lines: [rejectedLine],
  });
  const current =
    state === 'newer version'
      ? makeProviderSnapshot({
          version: 5,
          lines: [{ ...rejectedLine, quantity: 2, lineTotalMinor: 20_000 }],
        })
      : state === 'duplicate line ID'
        ? makeProviderSnapshot({
            version: 4,
            lines: [
              rejectedLine,
              { ...rejectedLine, item: { productId: 'other' } },
            ],
          })
        : ownReceipt;
  vi.mocked(fetchSharedCartSnapshot)
    .mockResolvedValueOnce(unavailable)
    .mockResolvedValue({ ok: true, warnings: [], snapshot: current });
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
      snapshot: makeProviderSnapshot({ lines: [], version: 5 }),
      warnings: [],
    });
  const product = {
    ...makeProviderProduct(),
    max_discount_percentage: 2,
  };
  const expiry = Date.now() + 60_000;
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
        expiresAt: new Date(expiry).toISOString(),
        onSettled,
      },
    });
  });
  await waitFor(() => expect(result.current.syncStatus).toBe('retrying'));
  expect(result.current.cart).toHaveLength(0);
  vi.spyOn(Date, 'now').mockReturnValue(expiry + 1);
  act(() => result.current.retryPendingSync?.());
  await waitFor(() => expect(onSettled).toHaveBeenCalledWith('rejected'));
  const wires = vi
    .mocked(sendSharedCartCommand)
    .mock.calls.map(([wire]) => wire);
  expect(wires.map((wire) => wire.command.type)).toEqual(
    state === 'unchanged' ? ['add', 'remove', 'remove'] : ['add', 'remove']
  );
  expect(wires[1]).toMatchObject({
    expectedVersion: 4,
    command: { type: 'remove', lineId: rejectedLine.id },
  });
  if (state === 'unchanged') expect(wires[2]).toEqual(wires[1]);
  expect(result.current.cart.map((line) => line.quantity)).toEqual(
    state === 'newer version'
      ? [2]
      : state === 'duplicate line ID'
        ? [1, 1]
        : []
  );
  expect(onSettled).toHaveBeenCalledOnce();
});

it.each([
  'unchanged line',
  'missing conflict snapshot',
  'second conflict',
  'replay conflict',
  'edited price',
  'different currency',
])('only re-fences an unchanged Santa line once after a definitive conflict (%s)', async (change) => {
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
  const current = makeProviderSnapshot({
    currency: change === 'different currency' ? 'USD' : 'NGN',
    version: 5,
    lines: [
      change === 'edited price'
        ? { ...rejectedLine, negotiatedUnitPriceMinor: 9700 }
        : rejectedLine,
      other,
    ],
  });
  const laterConflict = {
    ok: false,
    code: 'version_conflict',
    retryable: false,
    snapshot: makeProviderSnapshot({ version: 6, lines: current.lines }),
  } as const;
  vi.mocked(fetchSharedCartSnapshot).mockResolvedValue({
    ok: true,
    warnings: [],
    snapshot: current,
  });
  vi.mocked(sendSharedCartCommand)
    .mockResolvedValueOnce({
      ok: true,
      replayed: false,
      snapshot: makeProviderSnapshot({ version: 4, lines: [rejectedLine] }),
      warnings: [],
    })
    .mockResolvedValueOnce({
      ...laterConflict,
      snapshot: change === 'missing conflict snapshot' ? null : current,
    })
    .mockResolvedValueOnce(
      change === 'replay conflict'
        ? unavailable
        : change === 'second conflict'
          ? laterConflict
          : {
              ok: true,
              replayed: false,
              snapshot: makeProviderSnapshot({ version: 6, lines: [other] }),
              warnings: [],
            }
    )
    .mockResolvedValueOnce(laterConflict);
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
  if (change === 'replay conflict') {
    await waitFor(() => expect(result.current.syncStatus).toBe('retrying'));
    act(() => result.current.retryPendingSync?.());
  }
  await waitFor(() =>
    expect(onSettled).toHaveBeenCalledExactlyOnceWith('rejected')
  );
  const wires = vi
    .mocked(sendSharedCartCommand)
    .mock.calls.map(([wire]) => wire);
  const refenced = change !== 'edited price' && change !== 'different currency';
  const expected = refenced ? ['add', 'remove', 'remove'] : ['add', 'remove'];
  if (change === 'replay conflict') expected.push('remove');
  expect(wires.map((wire) => wire.command.type)).toEqual(expected);
  if (refenced) {
    expect(wires[2]).toMatchObject({
      expectedVersion: 5,
      command: wires[1].command,
    });
    expect(wires[2].operationId).not.toBe(wires[1].operationId);
  }
  if (change === 'replay conflict') expect(wires[3]).toEqual(wires[2]);
  if (change === 'unchanged line' || change === 'missing conflict snapshot') {
    expect(result.current.cart.map((line) => line.id)).toEqual(['other']);
  }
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
