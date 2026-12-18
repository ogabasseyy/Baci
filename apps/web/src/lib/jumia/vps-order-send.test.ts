import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, expect, it, vi } from 'vitest';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';
import { createVpsOrderSend } from './vps-order-send';

vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: vi.fn(async () => Response.json({})),
}));
const origin = 'https://vendor-api-staging.jumia.com';
const read = { method: 'GET', signal: new AbortController().signal };
function setup(data: unknown = true, error: unknown = null) {
  const abortSignal = vi.fn(async () => ({ data, error }));
  const retry = vi.fn(() => ({ abortSignal }));
  const rpc = vi.fn(() => ({ retry }));
  return {
    rpc,
    abortSignal,
    retry,
    send: createVpsOrderSend({ rpc } as unknown as SupabaseClient, {
      id: 'id',
      merchant_id: 'm',
      shop_id: 'shop',
      last_sync_at: null,
      sync_config: { orders: true },
    }),
  };
}
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
it('consumes a separate grant per order, token, retry and item request without following redirects', async () => {
  const { send, rpc, retry } = setup();
  await send(`${origin}/orders`, read);
  await send(`${origin}/token`, {
    ...read,
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'refresh_token' }),
  });
  await send(`${origin}/orders`, read);
  await send(`${origin}/orders/items?orderId=1`, read);
  expect(rpc).toHaveBeenCalledTimes(4);
  expect(rpc).toHaveBeenCalledWith('reserve_jumia_legacy_order_slot', {
    p_integration_id: 'id',
    p_merchant_id: 'm',
    p_shop_id: 'shop',
    p_worker: 'vps',
  });
  expect(retry).toHaveBeenCalledWith(false);
  expect(sendJumiaSingleHttpsAttempt).toHaveBeenCalledTimes(4);
  expect(sendJumiaSingleHttpsAttempt).toHaveBeenNthCalledWith(
    2,
    `${origin}/token`,
    expect.objectContaining({
      redirect: 'error',
      body: 'grant_type=refresh_token',
    })
  );
});
it.each([
  [false, null],
  ['true', null],
  [true, {}],
  [null, null],
])('refuses denied or invalid slot %#', async (data, error) => {
  await expect(
    setup(data, error).send(`${origin}/orders`, read)
  ).rejects.toThrow('slot unavailable');
  expect(sendJumiaSingleHttpsAttempt).not.toHaveBeenCalled();
});
it.each([
  250,
  -1,
  Number.NaN,
])('rejects stale or invalid elapsed time %s', async (elapsed) => {
  const { send } = setup();
  vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValue(elapsed);
  await expect(send(`${origin}/orders`, read)).rejects.toThrow(
    'slot unavailable'
  );
  expect(sendJumiaSingleHttpsAttempt).not.toHaveBeenCalled();
});
it('does not authorize stock or other origins', async () => {
  const { send, rpc } = setup();
  for (const url of [
    `${origin}/feeds/products/stock`,
    'https://other.invalid/orders',
  ])
    await expect(send(url, read)).rejects.toThrow('Invalid');
  expect(rpc).not.toHaveBeenCalled();
  expect(sendJumiaSingleHttpsAttempt).not.toHaveBeenCalled();
});
it('waits for one new admission after explicit pressure, never on an ambiguous result', async () => {
  vi.useFakeTimers();
  const task = setup();
  task.abortSignal.mockResolvedValueOnce({ data: false, error: null });
  const result = task.send(`${origin}/orders`, read);
  const done = expect(result).resolves.toBeInstanceOf(Response);
  await vi.advanceTimersByTimeAsync(1249);
  expect(task.rpc).toHaveBeenCalledTimes(1);
  expect(sendJumiaSingleHttpsAttempt).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  await done;
  expect(task.rpc).toHaveBeenCalledTimes(2);
  expect(sendJumiaSingleHttpsAttempt).toHaveBeenCalledTimes(1);
  const unclear = setup(false, { message: 'unavailable' });
  await expect(unclear.send(`${origin}/orders`, read)).rejects.toThrow();
  expect(unclear.rpc).toHaveBeenCalledTimes(1);
});
