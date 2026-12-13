import { expect, it, vi } from 'vitest';
import { order } from './order-sync.test-helpers';
import {
  createJumiaWebOrderDurablePorts,
  type ExecuteJumiaOrderSql,
} from './web-order-durable-ports';
import { runJumiaWebOrderSync } from './web-order-sync';
import {
  itemsPage,
  leaseId,
  listing,
  readyWindow,
  setup,
} from './web-order-sync.test-helpers';

vi.mock('@/env', () => ({}));
vi.mock('node:timers/promises', () => ({ setTimeout: async () => undefined }));

it.each([
  true,
  false,
])('only finishes a stable listing after its fresh provider sample matches (%s)', async (matches) => {
  const job = setup();
  const fresh = {
    ...itemsPage,
    items: itemsPage.items.map((item) => ({
      ...item,
      itemPrice: matches ? item.itemPrice : item.itemPrice + 100,
    })),
  };
  job.reply(listing, fresh);
  job.ports.attestOrderWindow.mockImplementationOnce(async (window) =>
    readyWindow(window, new Set([order.id]))
  );
  job.ports.verifyCompletedOrderItems.mockResolvedValueOnce(matches);

  expect(await job.run()).toEqual({ failed: !matches, stockHeld: 0 });
  expect(
    job.ports.sendVendorRead.mock.calls.map(([url]) => new URL(url).pathname)
  ).toEqual(['/orders', '/orders/items']);
  expect(job.ports.reserveVendorSlot).toHaveBeenCalledTimes(2);
  expect(job.ports.verifyCompletedOrderItems).toHaveBeenCalledExactlyOnceWith(
    leaseId,
    expect.objectContaining({ id: order.id }),
    [expect.objectContaining({ itemPrice: fresh.items[0]?.itemPrice })],
    expect.any(AbortSignal)
  );
  expect(job.ports.finish_jumia_order_scheduler_cursor).toHaveBeenCalledTimes(
    matches ? 1 : 0
  );
  expect(job.ports.persistCanonicalOrderAndItems).not.toHaveBeenCalled();
  expect(job.ports.write_jumia_order_scheduler_cache).not.toHaveBeenCalled();
  expect(job.ports.claimOrderNotification).not.toHaveBeenCalled();
});

it('does not finish or redeliver when the committed sample acknowledgement is lost', async () => {
  const job = setup();
  job.reply(listing, itemsPage);
  const execute = vi.fn<ExecuteJumiaOrderSql>(async (...call) => {
    if (call[0] === 'attest_work_window') {
      return readyWindow(call[1].p_request, new Set([order.id]));
    }
    if (call[0] === 'verify_completed_work_member_sample') {
      throw Error('synthetic sample acknowledgement lost');
    }
    throw Error('unexpected SQL');
  });
  expect(
    await runJumiaWebOrderSync(job.scope, {
      ...job.ports,
      ...createJumiaWebOrderDurablePorts(execute),
    })
  ).toEqual({ failed: true, stockHeld: 0 });
  expect(execute.mock.calls.map(([operation]) => operation)).toEqual([
    'attest_work_window',
    'verify_completed_work_member_sample',
  ]);
  expect(execute.mock.calls[1]?.[1]).toMatchObject({
    p_lease: leaseId,
    p_order: order.id,
    p_cache_frame: {
      items: [
        expect.objectContaining({ itemPrice: itemsPage.items[0]?.itemPrice }),
      ],
    },
  });
  expect(job.ports.claimOrderNotification).not.toHaveBeenCalled();
});
