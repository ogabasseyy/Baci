import { beforeEach, expect, it, vi } from 'vitest';
import {
  held,
  one,
  wire,
  work,
} from './web-order-expo-acceptance.test-support';
import {
  createJumiaWebOrderExpoSettlement,
  type ExecuteJumiaExpoSql,
} from './web-order-expo-settlement';
import { createJumiaWebOrderNotificationDelivery } from './web-order-notification-delivery';

const send = vi.hoisted(() => vi.fn());
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: send,
}));
const rejection = {
  status: 'error',
  details: { error: 'DeviceNotRegistered' },
};
beforeEach(() => send.mockReset());

function fixture(
  options: { lose?: 'bind' | 'settle'; mismatch?: boolean } = {}
) {
  const input = work();
  const { leaseId, jumiaOrderId, canonicalId, attemptId, expiresAt } =
    input.claim;
  const status = 'no-reachable-devices';
  const signal = new AbortController().signal;
  const commands: string[] = [];
  let recorded = false;
  const execute: ExecuteJumiaExpoSql = async (op, args) => {
    if (op !== 'order_expo_terminal') throw Error('unexpected command');
    const { action, request } = args;
    commands.push(action);
    if (action === 'read')
      return recorded ? { status, leaseId, jumiaOrderId, canonicalId } : null;
    if (!('nonce' in request)) throw Error('missing attempt nonce');
    if (action === 'settle') recorded = true;
    if (options.lose === action) throw Error('lost commit ack');
    return {
      status: action === 'bind' ? 'bound' : status,
      nonce: options.mismatch ? attemptId : request.nonce,
    };
  };
  const legacy = vi.fn(async () => true);
  const write = vi
    .fn()
    .mockResolvedValueOnce({ status: 'claimed', attemptId, expiresAt })
    .mockResolvedValue(null);
  const claim = () =>
    createJumiaWebOrderNotificationDelivery({
      write_jumia_order_scheduler_notification: write,
      sendNotification: legacy,
      expoTerminal: createJumiaWebOrderExpoSettlement(
        execute,
        async () => input
      ),
    })(leaseId, jumiaOrderId, canonicalId, signal);
  async function run(data: unknown) {
    const first = await claim();
    if (first?.status !== 'claimed') throw Error('expected original claim');
    send.mockResolvedValueOnce(wire(JSON.stringify({ data })));
    const outcome = await first.sendAndRecordOnce(signal);
    expect(await first.sendAndRecordOnce(signal)).toBe(false);
    expect(legacy).not.toHaveBeenCalled();
    return outcome;
  }
  return { run, claim, commands, input };
}

it('only acknowledges the exact committed negative outcome and reads it without a second send', async () => {
  const f = fixture();
  expect(await f.run([rejection, rejection])).toBe('no-reachable-devices');
  expect(await f.claim()).toEqual({ status: 'no-reachable-devices' });
  expect(f.commands).toEqual(['bind', 'settle', 'read']);
  expect(send).toHaveBeenCalledTimes(1);
});

it.each([
  ['mixed', [one, rejection]],
  ['unknown', [rejection, held]],
  ['short', [rejection]],
])('keeps %s held', async (_label, data) => {
  const f = fixture();
  expect(await f.run(data)).toBe(false);
  expect(await f.claim()).toBeNull();
  expect(f.commands).toEqual(['bind', 'read']);
  expect(send).toHaveBeenCalledTimes(1);
});

it.each([
  'bind',
  'settle',
] as const)('does not resend after a lost %s acknowledgement', async (lose) => {
  const f = fixture({ lose });
  expect(await f.run([rejection, rejection])).toBe(false);
  expect(await f.claim()).toEqual(
    lose === 'settle' ? { status: 'no-reachable-devices' } : null
  );
  expect(send).toHaveBeenCalledTimes(lose === 'settle' ? 1 : 0);
});

it('requires the exact bind nonce before sending', async () => {
  const f = fixture({ mismatch: true });
  expect(await f.run([rejection, rejection])).toBe(false);
  expect(send).not.toHaveBeenCalled();
});
