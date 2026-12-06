import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCart } from './cart-context';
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
])('re-fences an unchanged Santa line across conflicts (%s)', async (change) => {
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
  const v6 = makeProviderSnapshot({ version: 6, lines: current.lines });
  const laterConflict = {
    ok: false,
    code: 'version_conflict',
    retryable: false,
    snapshot: v6,
  } as const;
  vi.mocked(fetchSharedCartSnapshot)
    .mockResolvedValueOnce({ ok: true, warnings: [], snapshot: current })
    .mockResolvedValueOnce({ ok: true, warnings: [], snapshot: current })
    .mockResolvedValue({ ok: true, warnings: [], snapshot: v6 });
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
    .mockResolvedValueOnce(
      change === 'replay conflict'
        ? laterConflict
        : {
            ok: true,
            replayed: false,
            snapshot: makeProviderSnapshot({ version: 7, lines: [other] }),
            warnings: [],
          }
    )
    .mockResolvedValueOnce({
      ok: true,
      replayed: false,
      snapshot: makeProviderSnapshot({ version: 7, lines: [other] }),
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
  const expected =
    change === 'second conflict'
      ? ['add', 'remove', 'remove', 'remove']
      : change === 'replay conflict'
        ? ['add', 'remove', 'remove', 'remove', 'remove']
        : refenced
          ? ['add', 'remove', 'remove']
          : ['add', 'remove'];
  expect(wires.map((wire) => wire.command.type)).toEqual(expected);
  if (refenced) {
    expect(wires[2]).toMatchObject({
      expectedVersion: 5,
      command: wires[1].command,
    });
    expect(wires[2].operationId).not.toBe(wires[1].operationId);
  }
  if (change === 'second conflict') {
    expect(wires[3]).toMatchObject({
      expectedVersion: 6,
      command: wires[1].command,
    });
    expect(wires[3].operationId).not.toBe(wires[2].operationId);
  }
  if (change === 'replay conflict') {
    expect(wires[3]).toEqual(wires[2]);
    expect(wires[4]).toMatchObject({
      expectedVersion: 6,
      command: wires[1].command,
    });
    expect(wires[4].operationId).not.toBe(wires[3].operationId);
  }
  if (refenced) {
    expect(result.current.cart.map((line) => line.id)).toEqual(['other']);
  }
});
