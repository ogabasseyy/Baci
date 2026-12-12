import { expect, it, vi } from 'vitest';
import { order } from './order-sync.test-helpers';
import { createJumiaWebOrderCommitExecutor } from './web-order-commit-executor';
import { createJumiaWebOrderDurablePorts } from './web-order-durable-ports';
import {
  itemsPage,
  leaseId,
  listing,
  selection,
  setup,
} from './web-order-sync.test-helpers';

vi.mock('@/env', () => ({}));
vi.mock('node:timers/promises', () => ({ setTimeout: async () => undefined }));

it.each([
  true,
  false,
])('holds before item reads or effects on a short lease regardless of pressure acknowledgment %s', async (acknowledged) => {
  const job = setup();
  job.ports.recordNativeOrderReadPressure.mockResolvedValueOnce(acknowledged);
  const orders = [
    order,
    ...Array.from({ length: 4 }, (_, index) => ({
      ...order,
      id: `short-window-order-${index}`,
    })),
  ];
  job.ports.selectActiveIntegrations.mockResolvedValueOnce([
    { ...selection(), expiresAt: Date.now() + 1_000 },
  ]);
  job.reply({ ...listing, orders }, itemsPage);

  expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
  expect(job.ports.attestOrderWindow).toHaveBeenCalledOnce();
  expect(job.ports.sendVendorRead).toHaveBeenCalledOnce();
  expect(job.ports.reserveVendorSlot).toHaveBeenCalledOnce();
  expect(
    job.ports.recordNativeOrderReadPressure
  ).toHaveBeenCalledExactlyOnceWith(leaseId, expect.any(AbortSignal));
  expect(job.ports.persistCanonicalOrderAndItems).not.toHaveBeenCalled();
  expect(job.ports.write_jumia_order_scheduler_cache).not.toHaveBeenCalled();
  expect(job.ports.claimOrderNotification).not.toHaveBeenCalled();
  expect(job.ports.finish_jumia_order_scheduler_cursor).not.toHaveBeenCalled();
});

it('does not claim overcapacity when one item read can start immediately', async () => {
  const job = setup();
  job.reply(listing, itemsPage);
  expect(await job.run()).toEqual({ failed: false, stockHeld: 0 });
  expect(job.ports.recordNativeOrderReadPressure).not.toHaveBeenCalled();
  expect(job.ports.finish_jumia_order_scheduler_cursor).toHaveBeenCalledOnce();
});

it('binds only the exact lease to the native pressure statement and waits for commit', async () => {
  let state: 'I' | 'T' = 'I';
  const hitCommit = Promise.withResolvers<void>();
  const ack = Promise.withResolvers<{ command: string; rows: [] }>();
  const query = vi.fn(async (sql: string, _args?: unknown[]) => {
    if (sql === 'COMMIT') {
      hitCommit.resolve();
      return ack.promise;
    }
    state = 'T';
    if (sql === 'SHOW fsync')
      return { command: 'SHOW', rows: [{ fsync: 'on' }] };
    if (sql.startsWith('SELECT'))
      return { command: 'SELECT', rows: [{ result: true }] };
    return { command: sql.startsWith('BEGIN') ? 'BEGIN' : 'SET', rows: [] };
  });
  const dispose = vi.fn();
  const executor = createJumiaWebOrderCommitExecutor(async () => ({
    query,
    dispose,
    getTransactionStatus: () => state,
  }));
  const ports = createJumiaWebOrderDurablePorts(executor);
  const signal = new AbortController().signal;
  expect(await ports.recordNativeOrderReadPressure('not-a-lease', signal)).toBe(
    false
  );
  expect(query).not.toHaveBeenCalled();
  const confirmed = vi.fn();
  const result = ports.recordNativeOrderReadPressure(leaseId, signal);
  void result.then(confirmed);
  await hitCommit.promise;
  expect(query.mock.calls[3]).toEqual([
    'SELECT jumia_order_private.record_native_order_read_pressure(p_lease => $1::uuid) AS result',
    [leaseId],
  ]);
  expect(confirmed).not.toHaveBeenCalled();
  state = 'I';
  ack.resolve({ command: 'COMMIT', rows: [] });
  expect(await result).toBe(true);
  expect(dispose).toHaveBeenCalledExactlyOnceWith('reuse');
});
