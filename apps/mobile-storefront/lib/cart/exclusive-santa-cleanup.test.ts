import type { CartLine, CartSnapshot } from '@baci/shared/cart';
import { createCartCommandCoordinator } from './command-coordinator';
import {
  MAX_CLEANUP_CONFLICT_RETRIES,
  MAX_TRANSIENT_CLEANUP_RETRIES,
  resumeSantaCleanupAfterConflict,
  runSantaCleanupLoop,
} from './exclusive-santa-cleanup';
import { extractPersistedSantaCleanup } from './exclusive-santa-recovery';
import type { PendingCartRequest } from './pending-request';
import { NativeCartError } from './shared-cart-client';

const line: CartLine = {
  id: 'unconfirmed-line',
  item: { productId: '11111111-1111-4111-8111-111111111111' },
  isSantaOffer: true,
  quantity: 1,
  unitPriceMinor: 10_000_000,
  catalogUnitPriceMinor: 10_000_000,
  lineTotalMinor: 10_000_000,
  negotiatedUnitPriceMinor: 9_800_000,
  negotiationStatus: 'pending',
};
const receipt: CartSnapshot = {
  cartId: '22222222-2222-4222-8222-222222222222',
  merchantId: '33333333-3333-4333-8333-333333333333',
  currency: 'NGN',
  state: 'active',
  version: 4,
  lines: [line],
  subtotalMinor: line.unitPriceMinor,
  totalMinor: line.unitPriceMinor,
  estimatedTotals: true,
  expiresAt: '2099-01-01T00:00:00Z',
};
const restored = {
  ...receipt,
  version: 5,
  lines: [],
  subtotalMinor: 0,
  totalMinor: 0,
  estimatedTotals: false,
};
const conflict = new NativeCartError('version_conflict');
const offline = new NativeCartError('temporarily_unavailable', true);

function setup() {
  let pending: PendingCartRequest | null = {
    actor: 'guest',
    operationId: 'add',
    body: {},
  };
  const receipts = {
    read: async () => pending,
    save: jest.fn(async (_merchant: string, next: PendingCartRequest) => {
      pending = next;
    }),
    replace: jest.fn(
      async (
        _merchant: string,
        previousId: string,
        next: PendingCartRequest
      ) => {
        if (pending?.operationId !== previousId)
          throw new Error('unexpected replacement');
        pending = next;
      }
    ),
    clear: jest.fn(async (_merchant: string, id: string) => {
      if (pending?.operationId !== id) throw new Error('unexpected clear');
      pending = null;
    }),
  };
  const command = jest.fn().mockResolvedValue({ cart: restored });
  const options = {
    merchantId: receipt.merchantId,
    getActor: async () => 'guest',
    isCurrent: () => true,
    receipts,
    client: { command, create: jest.fn() },
    onSnapshot: jest.fn(),
  };
  let counter = 0;
  const deps = {
    coordinator: createCartCommandCoordinator(options),
    newOperationId: () => `remove-${++counter}`,
    getSnapshot: () => receipt,
    refresh: jest.fn(async () => {}),
    readLatest: jest.fn(async () => ({ ...receipt, version: 5 })),
    accept: jest.fn(async (_next: CartSnapshot) => {}),
  };
  const cleanup = () =>
    runSantaCleanupLoop(deps, receipt.cartId, receipt, line, true, 'add');
  return { deps, cleanup, command, receipts, options };
}

it('removes only the rejected line and accepts the restored snapshot before reporting the failed add', async () => {
  const { cleanup, command, deps, receipts } = setup();
  await expect(cleanup()).rejects.toMatchObject({ code: 'invalid_item' });
  expect(command).toHaveBeenCalledWith(
    {
      operationId: 'remove-1',
      expectedVersion: 4,
      command: { type: 'remove', lineId: line.id },
    },
    receipt.cartId
  );
  expect(receipts.replace).toHaveBeenCalledWith(
    receipt.merchantId,
    'add',
    expect.objectContaining({ operationId: 'remove-1' })
  );
  expect(deps.accept).toHaveBeenCalledWith(restored);
  expect(await receipts.read()).toBeNull();
});

it('retries only the same request on an indeterminate failure and retains it at the retry limit', async () => {
  const { cleanup, command, deps, receipts } = setup();
  command.mockRejectedValue(offline);
  await expect(cleanup()).rejects.toBe(offline);
  expect(command).toHaveBeenCalledTimes(1 + MAX_TRANSIENT_CLEANUP_RETRIES);
  for (const [input] of command.mock.calls)
    expect(input).toEqual(command.mock.calls[0][0]);
  expect(receipts.replace).toHaveBeenCalledTimes(1);
  expect(receipts.clear).not.toHaveBeenCalled();
  expect(await receipts.read()).toMatchObject({
    operationId: 'remove-1',
    body: { santaCleanup: { line } },
  });
  expect(deps.accept).not.toHaveBeenCalled();
});

it('retains the removal through failed conflict refreshes and resumes from durable metadata after restart', async () => {
  const { cleanup, command, receipts, deps, options } = setup();
  command.mockRejectedValueOnce(conflict);
  deps.readLatest.mockRejectedValueOnce(offline);
  await expect(cleanup()).rejects.toBe(offline);
  const pending = await receipts.read();
  const persisted = extractPersistedSantaCleanup(pending?.body);
  if (!pending || !persisted) throw new Error('cleanup lost during refresh');
  expect(pending.operationId).toBe('remove-1');
  expect(persisted).toMatchObject({ expectedVersion: 4, line });
  const restarted = {
    ...deps,
    coordinator: createCartCommandCoordinator(options),
  };
  const resume = () =>
    resumeSantaCleanupAfterConflict(
      restarted,
      pending.operationId,
      persisted,
      conflict
    );
  deps.readLatest.mockRejectedValueOnce(offline);
  await expect(resume()).rejects.toBe(offline);
  expect(await receipts.read()).toEqual(pending);
  expect(receipts.clear).not.toHaveBeenCalled();
  expect(command).toHaveBeenCalledTimes(1);
  const cleaned = { ...restored, version: 6 };
  command.mockResolvedValueOnce({ cart: cleaned });
  await resume();
  expect(command).toHaveBeenLastCalledWith(
    {
      operationId: 'remove-2',
      expectedVersion: 5,
      command: { type: 'remove', lineId: line.id },
    },
    receipt.cartId
  );
  expect(receipts.replace).toHaveBeenLastCalledWith(
    receipt.merchantId,
    pending.operationId,
    expect.objectContaining({ operationId: 'remove-2' })
  );
  expect(deps.accept).toHaveBeenCalledWith(cleaned);
  expect(await receipts.read()).toBeNull();
});

it('does not remove an edited line after ownership is lost', async () => {
  const { cleanup, command, deps, receipts } = setup();
  command.mockRejectedValueOnce(conflict);
  deps.readLatest.mockResolvedValueOnce({
    ...receipt,
    version: 5,
    lines: [{ ...line, hasAssurance: true }],
  });
  await expect(cleanup()).rejects.toBe(conflict);
  expect(command).toHaveBeenCalledTimes(1);
  expect(receipts.clear).toHaveBeenCalledWith(receipt.merchantId, 'remove-1');
  expect(deps.accept).not.toHaveBeenCalled();
});

it('keeps the original removal if the refreshed cart has not advanced', async () => {
  const { cleanup, command, deps, receipts } = setup();
  command.mockRejectedValueOnce(conflict);
  deps.readLatest.mockResolvedValueOnce(receipt);
  await expect(cleanup()).rejects.toBe(conflict);
  expect(await receipts.read()).toMatchObject({ operationId: 'remove-1' });
  expect(receipts.clear).not.toHaveBeenCalled();
  expect(command).toHaveBeenCalledTimes(1);
});

it('stages but does not send the next removal after bounded advancing conflicts', async () => {
  const { cleanup, command, deps, receipts } = setup();
  command.mockRejectedValue(conflict);
  let version = receipt.version;
  deps.readLatest.mockImplementation(async () => ({
    ...receipt,
    version: ++version,
  }));
  await expect(cleanup()).rejects.toBe(conflict);
  const attempts = 1 + MAX_CLEANUP_CONFLICT_RETRIES;
  expect(command).toHaveBeenCalledTimes(attempts);
  expect(receipts.clear).not.toHaveBeenCalled();
  expect(receipts.replace).toHaveBeenCalledTimes(attempts + 1);
  expect(await receipts.read()).toMatchObject({
    operationId: `remove-${attempts + 1}`,
    body: {
      input: {
        expectedVersion: receipt.version + attempts,
        command: { type: 'remove', lineId: line.id },
      },
      santaCleanup: { line },
    },
  });
  expect(deps.accept).not.toHaveBeenCalled();
});
