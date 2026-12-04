import { beforeEach, describe, expect, it, vi } from 'vitest';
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
import { native } from './web-order-native-oauth-effects.test-helpers';
import { createJumiaWebNativeOAuthOrderNotification } from './web-order-native-oauth-notification';
import { createJumiaWebOrderNotificationDelivery } from './web-order-notification-delivery';

const send = vi.hoisted(() => vi.fn());
vi.mock('@/env', () => ({}));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: send,
}));
const rejection = {
  status: 'error',
  details: { error: 'DeviceNotRegistered' },
};
beforeEach(() => send.mockReset());

type Phase = 'bind' | 'read' | 'settle';
function fixture(
  options: {
    lose?: 'bind' | 'settle';
    mismatch?: boolean;
    project?: (phase: Phase, ack: Record<string, string>) => unknown;
  } = {}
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
    const project = (value: Record<string, string>) =>
      options.project ? options.project(action, value) : value;
    if (action === 'read')
      return recorded
        ? project({ status, leaseId, jumiaOrderId, canonicalId })
        : null;
    if (!('nonce' in request)) throw Error('missing attempt nonce');
    if (action === 'settle') recorded = true;
    if (options.lose === action) throw Error('lost commit ack');
    return project({
      status: action === 'bind' ? 'bound' : status,
      nonce: options.mismatch ? attemptId : request.nonce,
    });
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

describe.each([
  'bind',
  'read',
  'settle',
] as const)('%s disposition', (phase) => {
  it.each([
    'inherited',
    'accessor',
    'hidden',
    'symbol',
    'proxy',
  ] as const)('holds %s SQL acknowledgements without inspecting their values', async (kind) => {
    const invoked = vi.fn();
    const f = fixture({
      project: (current, ack) => {
        if (current !== phase) return ack;
        switch (kind) {
          case 'inherited':
            return Object.create(ack);
          case 'accessor':
            return Object.defineProperty({ ...ack }, 'status', {
              get() {
                invoked();
                return ack.status;
              },
              enumerable: true,
            });
          case 'hidden':
            return Object.defineProperty({ ...ack }, 'status', {
              value: ack.status,
              enumerable: false,
            });
          case 'symbol':
            return { ...ack, [Symbol('unbound')]: true };
          case 'proxy':
            return new Proxy(ack, {
              getPrototypeOf() {
                invoked();
                throw Error('not a decoded SQL object');
              },
            });
        }
      },
    });
    expect(await f.run([rejection, rejection])).toBe(
      phase === 'read' ? 'no-reachable-devices' : false
    );
    if (phase === 'read') expect(await f.claim()).toBeNull();
    if (phase === 'bind') expect(f.commands).toEqual(['bind']);
    expect(send).toHaveBeenCalledTimes(phase === 'bind' ? 0 : 1);
    expect(invoked).not.toHaveBeenCalled();
  });
});

it('accepts exact own enumerable data on null-prototype SQL objects', async () => {
  const f = fixture({
    project: (_phase, ack) => Object.assign(Object.create(null), ack),
  });
  expect(await f.run([rejection, rejection])).toBe('no-reachable-devices');
  expect(await f.claim()).toEqual({ status: 'no-reachable-devices' });
});

it('holds a native Expo read when session release is asynchronous and handles its later rejection once', async () => {
  const f = native(null);
  const { leaseId, jumiaOrderId, canonicalId } = work().claim;
  const release = Promise.withResolvers<boolean>();
  // Observe independently to keep the red test from leaking a rejection; the
  // native boundary must also attach its own rejection handler.
  void release.promise.catch(() => undefined);
  const observed = vi.spyOn(release.promise, 'then');
  let released = 0;
  const session = {
    ...f.session,
    dispose: (mode: 'reuse' | 'discard') => {
      f.dispose(mode);
      return ++released === 1 || (release.promise as unknown as boolean);
    },
  };
  const normal = f.query.getMockImplementation();
  f.query.mockImplementation((sql, values) => {
    if (
      sql.startsWith(
        'SELECT jumia_order_private.claim_native_oauth_order_notification('
      )
    )
      return Promise.resolve({ command: 'SELECT', rows: [{ result: null }] });
    if (
      sql ===
      'SELECT jumia_order_private.order_expo_terminal($1::text,$2::jsonb) AS result'
    )
      return Promise.resolve({
        command: 'SELECT',
        rows: [
          {
            result: {
              status: 'no-reachable-devices',
              leaseId,
              jumiaOrderId,
              canonicalId,
            },
          },
        ],
      });
    if (!normal) throw Error('missing fixture');
    return normal(sql, values);
  });
  const notification = createJumiaWebNativeOAuthOrderNotification(
    async () => session,
    async () => true,
    async () => null
  );
  expect(
    await notification(leaseId, jumiaOrderId, canonicalId, f.signal)
  ).toBeNull();
  release.reject(Error('late synthetic release'));
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(observed).toHaveBeenCalledOnce();
  expect(f.dispose.mock.calls).toEqual([['reuse'], ['reuse']]);
  expect(send).not.toHaveBeenCalled();
});
