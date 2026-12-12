import { afterEach, expect, it, vi } from 'vitest';
import { createJumiaWebOrderNotificationDelivery } from './web-order-notification-delivery';

const lease = '3ecaa900-49d5-43ef-b9db-3562ea1a9acf';
const order = 'order-123';
const canonical = 'd5644f4f-e96f-4d37-81e9-14c8d4f02e8c';
const delivered = { status: 'delivered' };
type Ports = Parameters<typeof createJumiaWebOrderNotificationDelivery>[0];

function setup() {
  vi.useFakeTimers();
  const controller = new AbortController();
  const claimed = {
    status: 'claimed',
    attemptId: 'a94f6989-5092-41a8-80b6-4e55abd80ac1',
    expiresAt: Date.now() + 250,
  };
  const rpc = vi
    .fn<Ports['write_jumia_order_scheduler_notification']>()
    .mockResolvedValueOnce(claimed)
    .mockResolvedValue(delivered);
  const send = vi.fn<Ports['sendNotification']>().mockResolvedValue(true);
  const claim = createJumiaWebOrderNotificationDelivery({
    write_jumia_order_scheduler_notification: rpc,
    sendNotification: send,
  });
  return {
    rpc,
    send,
    claimed,
    controller,
    claim: () => claim(lease, order, canonical, controller.signal),
  };
}

afterEach(() => vi.useRealTimers());

function withinBudget<T>(value: Promise<T>) {
  return Promise.race([
    value,
    new Promise((resolve) => setTimeout(resolve, 500, 'hung')),
  ]);
}

it('releases a canceled claim without exposing the late permit', async () => {
  const f = setup();
  const ack = Promise.withResolvers<unknown>();
  f.rpc.mockReset().mockReturnValueOnce(ack.promise);
  const result = withinBudget(f.claim());
  f.controller.abort();
  await vi.advanceTimersByTimeAsync(500);
  expect(await result).toBeNull();
  ack.resolve(f.claimed);
  await vi.advanceTimersByTimeAsync(0);
  expect(f.rpc).toHaveBeenCalledTimes(1);
  expect(f.send).not.toHaveBeenCalled();
});

it.each([
  'send',
  'confirm',
] as const)('unblocks at the deadline for a lost %s acknowledgment without a resend', async (stage) => {
  const f = setup();
  const ack = Promise.withResolvers<unknown>();
  if (stage === 'send') f.send.mockReturnValueOnce(ack.promise);
  else
    f.rpc
      .mockReset()
      .mockResolvedValueOnce(f.claimed)
      .mockReturnValue(ack.promise);
  const claim = await f.claim();
  if (claim?.status !== 'claimed') throw Error('Expected synthetic permit');
  const signal = f.controller.signal;
  const result = withinBudget(claim.sendAndRecordOnce(signal));
  await vi.advanceTimersByTimeAsync(500);
  expect(await result).toBe(false);
  if (stage === 'send') ack.resolve(true);
  else ack.reject(Error('late synthetic confirmation failure'));
  await vi.advanceTimersByTimeAsync(0);
  expect(await claim.sendAndRecordOnce(signal)).toBe(false);
  expect(f.send).toHaveBeenCalledTimes(1);
  expect(f.rpc).toHaveBeenCalledTimes(stage === 'send' ? 1 : 2);
});
