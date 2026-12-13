import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCart } from './cart-context';
import { loadPersistedWebSantaRecoveries } from './santa-recovery-storage';
import {
  fetchSharedCartProducts,
  fetchSharedCartSnapshot,
  sendSharedCartCommand,
} from './shared-cart-client';
import { StorefrontCartProvider } from './storefront-cart-provider';
import {
  createLocalStorageMock,
  makeProviderCartLine,
  makeProviderSantaOffer,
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

const otherLine = makeProviderCartLine({
  id: 'other-line',
  item: { productId: 'other-product' },
});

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

async function addExpiredSantaOffer(
  onSettled: (status: 'applied' | 'rejected') => void,
  snapshotAfterAdd: ReturnType<typeof makeProviderSnapshot>,
  polled?: boolean,
  ttl = 65_000
) {
  mockAdoptedProviderCart([], 3);
  const rendered = renderHook(() => useCart(), { wrapper });
  const { result } = rendered;
  await waitFor(() => expect(result.current.sharedCartRef?.version).toBe(3));
  vi.mocked(fetchSharedCartSnapshot).mockResolvedValue({
    ok: true,
    warnings: [],
    snapshot: snapshotAfterAdd,
  });
  const expiry = Date.now() + ttl;
  const { product, options } = makeProviderSantaOffer(expiry, onSettled);
  act(() => result.current.addToCart(product, 1, options));
  await waitFor(() => expect(result.current.syncStatus).toBe('retrying'));
  if (polled) {
    await act(async () => {
      await result.current.refreshSharedCart?.();
    });
  }
  vi.spyOn(Date, 'now').mockReturnValue(expiry + 1);
  act(() => result.current.retryPendingSync?.());
  return rendered;
}

const commandWires = () =>
  vi.mocked(sendSharedCartCommand).mock.calls.map(([wire]) => wire);

it.each([
  'polled rejected line',
  'unpolled rejected line',
] as const)('recovers a lost-response normalized Santa add after expiry (%s)', async (mode) => {
  const ownReceipt = makeProviderSnapshot({
    version: 4,
    lines: [rejectedLine],
  });
  const cleared = makeProviderSnapshot({ version: 5, lines: [] });
  vi.mocked(sendSharedCartCommand)
    .mockResolvedValueOnce(unavailable)
    .mockResolvedValueOnce({
      ok: true,
      replayed: true,
      snapshot: ownReceipt,
      warnings: [],
    })
    .mockResolvedValueOnce({
      ok: true,
      replayed: false,
      snapshot: cleared,
      warnings: [],
    });

  const onSettled = vi.fn();
  const { result } = await addExpiredSantaOffer(
    onSettled,
    ownReceipt,
    mode === 'polled rejected line'
  );
  await waitFor(() =>
    expect(onSettled).toHaveBeenCalledExactlyOnceWith('rejected')
  );
  const wires = commandWires();
  expect(wires.map((w) => w.command.type)).toEqual(['add', 'add', 'remove']);
  expect(wires[1]).toEqual(wires[0]);
  expect(wires[2]).toMatchObject({
    expectedVersion: 4,
    command: { type: 'remove', lineId: rejectedLine.id },
  });
  expect(result.current.cart).toHaveLength(0);
});

it('re-fences cleanup when another tab edits after a lost-response normalized Santa add', async () => {
  const ownReceipt = makeProviderSnapshot({
    version: 4,
    lines: [rejectedLine],
  });
  const advanced = makeProviderSnapshot({
    version: 5,
    lines: [rejectedLine, otherLine],
  });
  const cleaned = makeProviderSnapshot({ version: 6, lines: [otherLine] });
  vi.mocked(sendSharedCartCommand)
    .mockResolvedValueOnce(unavailable)
    .mockResolvedValueOnce({
      ok: true,
      replayed: true,
      snapshot: ownReceipt,
      warnings: [],
    })
    .mockResolvedValueOnce({
      ok: true,
      replayed: false,
      snapshot: cleaned,
      warnings: [],
    });

  const onSettled = vi.fn();
  const { result } = await addExpiredSantaOffer(onSettled, advanced, true);
  await waitFor(() =>
    expect(onSettled).toHaveBeenCalledExactlyOnceWith('rejected')
  );
  const wires = commandWires();
  expect(wires.map((w) => w.command.type)).toEqual(['add', 'add', 'remove']);
  expect(wires[2]).toMatchObject({
    expectedVersion: 5,
    command: { type: 'remove', lineId: rejectedLine.id },
  });
  expect(result.current.cart.map((line) => line.id)).toEqual(['other-product']);
});

it.each([
  'polled own receipt',
  'polled concurrent receipt',
] as const)('adopts a valid lost-response Santa add after expiry (%s)', async (mode) => {
  const ownReceipt = makeProviderSnapshot({
    version: 4,
    lines: [acceptedLine],
  });
  const polled =
    mode === 'polled concurrent receipt'
      ? makeProviderSnapshot({ version: 5, lines: [acceptedLine, otherLine] })
      : ownReceipt;
  vi.mocked(sendSharedCartCommand)
    .mockResolvedValueOnce(unavailable)
    .mockResolvedValueOnce({
      ok: true,
      replayed: true,
      snapshot: ownReceipt,
      warnings: [],
    });

  const onSettled = vi.fn();
  const { result } = await addExpiredSantaOffer(onSettled, polled, true);
  await waitFor(() =>
    expect(onSettled).toHaveBeenCalledExactlyOnceWith('applied')
  );
  const wires = commandWires();
  expect(wires.map((w) => w.command.type)).toEqual(['add', 'add']);
  expect(wires[1]).toEqual(wires[0]);
  expect(result.current.sharedCartRef?.version).toBe(polled.version);
});

it.each([
  'uncommitted at before version',
  'version conflict on replay',
] as const)('never commits an expired Santa offer that did not commit on the server (%s)', async (mode) => {
  const v3 = makeProviderSnapshot({ version: 3, lines: [] });
  const v4 = makeProviderSnapshot({ version: 4, lines: [otherLine] });
  vi.mocked(sendSharedCartCommand)
    .mockResolvedValueOnce(unavailable)
    .mockResolvedValueOnce({
      ok: false,
      code: 'version_conflict',
      retryable: false,
      snapshot: v4,
    });

  const onSettled = vi.fn();
  await addExpiredSantaOffer(
    onSettled,
    mode === 'version conflict on replay' ? v4 : v3,
    mode === 'version conflict on replay'
  );
  await waitFor(() =>
    expect(onSettled).toHaveBeenCalledExactlyOnceWith('rejected')
  );
  expect(loadPersistedWebSantaRecoveries(PROVIDER_SLUG)).toHaveLength(0);
  expect(commandWires().map((w) => w.command.type)).toEqual(
    mode === 'version conflict on replay' ? ['add', 'add'] : ['add']
  );
});

it('reconciles a late commit after an expired retry reads the pre-send version', async () => {
  vi.mocked(sendSharedCartCommand)
    .mockResolvedValueOnce(unavailable)
    .mockResolvedValueOnce({
      ok: true,
      replayed: false,
      warnings: [],
      snapshot: makeProviderSnapshot({ version: 5, lines: [] }),
    });
  const onSettled = vi.fn();
  const { result } = await addExpiredSantaOffer(
    onSettled,
    makeProviderSnapshot({ version: 3, lines: [] }),
    false,
    5000
  );
  await waitFor(() =>
    expect(onSettled).toHaveBeenCalledExactlyOnceWith('rejected')
  );
  const operationId = commandWires()[0]?.operationId;
  expect(loadPersistedWebSantaRecoveries(PROVIDER_SLUG)).toMatchObject([
    { kind: 'sent', operationId },
  ]);
  vi.mocked(fetchSharedCartSnapshot).mockResolvedValue({
    ok: true,
    warnings: [],
    snapshot: makeProviderSnapshot({
      version: 4,
      lines: [{ ...rejectedLine, santaOperationId: operationId }],
    }),
  });
  await act(async () => {
    await result.current.refreshSharedCart?.();
  });
  expect(commandWires().map((w) => w.command.type)).toEqual(['add', 'remove']);
  expect(loadPersistedWebSantaRecoveries(PROVIDER_SLUG)).toHaveLength(0);
  expect(result.current.cart).toHaveLength(0);
});
