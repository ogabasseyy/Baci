import { beforeEach, expect, it, vi } from 'vitest';
import {
  one,
  two,
  URL,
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

const { post } = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: post,
}));
vi.mock('@/env', () => ({ getExpoAccessToken: () => 'synthetic-bearer' }));
const receipts = 'https://exp.host/--/api/v2/push/getReceipts';
const rejected = { status: 'error', details: { error: 'DeviceNotRegistered' } };
const ok = { status: 'ok' };
const receipt = (data: unknown) => wire(JSON.stringify({ data }), {}, receipts);
beforeEach(() => {
  post.mockReset();
});

function fixture(lose?: 'tickets' | 'confirm' | 'wrong-ack') {
  const input = work();
  const { leaseId, jumiaOrderId, canonicalId, attemptId, expiresAt } =
    input.claim;
  const scope = { leaseId, jumiaOrderId, canonicalId };
  let pending: Record<string, unknown> | null = null;
  let delivered = false;
  let claimed = false;
  const confirmed: unknown[] = [];
  const execute: ExecuteJumiaExpoSql = async (_, { action, request }) => {
    if (action === 'read') return null;
    if (action === 'pending') return pending;
    if (!('nonce' in request)) throw Error('missing nonce');
    const { nonce } = request;
    if (action === 'bind') return { status: 'bound', nonce };
    if (action === 'tickets' && 'ticketIds' in request) {
      pending = {
        ...scope,
        expiresAt,
        nonce,
        ticketIds: request.ticketIds,
        status: 'pending',
      };
      if (lose === 'tickets') throw Error('lost');
      return { status: 'pending', nonce };
    }
    if (action === 'confirm' && 'outcomes' in request) {
      confirmed.push(request);
      delivered = request.outcomes.includes('ok');
      if (lose === 'confirm') throw Error('lost');
      return {
        status: delivered ? 'delivered' : 'no-reachable-devices',
        nonce: lose === 'wrong-ack' ? attemptId : nonce,
      };
    }
    throw Error('unexpected action');
  };
  const claim = createJumiaWebOrderNotificationDelivery({
    expoTerminal: createJumiaWebOrderExpoSettlement(execute, async () => input),
    sendNotification: async () => {
      throw Error('legacy send');
    },
    write_jumia_order_scheduler_notification: async () => {
      if (claimed) return delivered ? { status: 'delivered' } : null;
      claimed = true;
      return { status: 'claimed', attemptId, expiresAt };
    },
  });
  const signal = new AbortController().signal;
  const run = () => claim(leaseId, jumiaOrderId, canonicalId, signal);
  return {
    run,
    confirmed,
    signal,
    scope,
    async send(tickets: unknown[]) {
      post.mockResolvedValueOnce(wire(JSON.stringify({ data: tickets })));
      const value = await run();
      if (value?.status !== 'claimed') throw Error('not claimed');
      return value.sendAndRecordOnce(signal);
    },
  };
}
it.each([
  [
    [one, rejected],
    [one.id, null],
    { [one.id]: ok },
    ['ok', 'DeviceNotRegistered'],
  ],
  [
    [rejected, two],
    [null, two.id],
    { [two.id]: ok },
    ['DeviceNotRegistered', 'ok'],
  ],
  [
    [one, two],
    [one.id, two.id],
    { [two.id]: ok, [one.id]: rejected },
    ['DeviceNotRegistered', 'ok'],
  ],
] as const)('confirms the accepted subset in registration order %#', async (tickets, ticketIds, data, outcomes) => {
  const f = fixture();
  const first = f.send([...tickets]);
  post.mockResolvedValueOnce(receipt(data));
  expect(await first).toBe(true);
  expect(f.confirmed).toEqual([
    { ...f.scope, nonce: expect.any(String), ticketIds, outcomes },
  ]);
  expect(post.mock.calls.map(([url]) => url)).toEqual([URL, receipts]);
});
it('keeps a later rejection distinct from delivery', async () => {
  const f = fixture();
  const first = f.send([one, rejected]);
  post.mockResolvedValueOnce(receipt({ [one.id]: rejected }));
  expect(await first).toBe('no-reachable-devices');
});
it.each([
  'tickets',
  'confirm',
  'unavailable',
] as const)('recovers %s loss without another send', async (loss) => {
  const f = fixture(loss === 'unavailable' ? undefined : loss);
  const first = f.send([one, rejected]);
  if (loss !== 'tickets')
    post.mockResolvedValueOnce(
      receipt(loss === 'unavailable' ? {} : { [one.id]: ok })
    );
  expect(await first).toBe(false);
  if (loss !== 'confirm') expect(f.confirmed).toEqual([]);
  post.mockResolvedValueOnce(receipt({ [one.id]: ok }));
  expect(await f.run()).toEqual({ status: 'delivered' });
  expect(post.mock.calls.filter(([url]) => url === URL)).toHaveLength(1);
  expect(f.confirmed).toHaveLength(1);
});
it('holds a mismatched confirmation nonce', async () => {
  const f = fixture('wrong-ack');
  const first = f.send([one, rejected]);
  post.mockResolvedValueOnce(receipt({ [one.id]: ok }));
  expect(await first).toBe(false);
  expect(f.confirmed).toHaveLength(1);
});

it.each([
  'current',
  'expired',
] as const)('resumes only a %s original native claim without sending', async (state) => {
  const f = native(null);
  const {
    leaseId,
    jumiaOrderId,
    canonicalId,
    attemptId: nonce,
    expiresAt,
  } = work().claim;
  const scope = { leaseId, jumiaOrderId, canonicalId };
  const ticketIds = [null, two.id];
  const normal = f.query.getMockImplementation();
  const confirmations: unknown[] = [];
  const selected = (result: unknown) =>
    Promise.resolve({ command: 'SELECT', rows: [{ result }] });
  f.query.mockImplementation((sql, values) => {
    if (
      sql.startsWith(
        'SELECT jumia_order_private.claim_native_oauth_order_notification('
      )
    )
      return selected(null);
    if (sql.startsWith('SELECT jumia_order_private.order_expo_terminal(')) {
      const action = values?.[0];
      if (action === 'read') return selected(null);
      if (action === 'pending')
        return selected({
          ...scope,
          nonce,
          ticketIds,
          status: 'pending',
          expiresAt: state === 'expired' ? Date.now() - 1 : expiresAt,
        });
      if (action === 'confirm') {
        confirmations.push(JSON.parse(String(values?.[1])));
        return selected({ status: 'delivered', nonce });
      }
      throw Error('no second permit');
    }
    if (!normal) throw Error('missing native fixture');
    return normal(sql, values);
  });
  const never = vi.fn(async () => null);
  const claim = createJumiaWebNativeOAuthOrderNotification(
    f.acquire,
    never,
    never
  );
  const resume = () => claim(leaseId, jumiaOrderId, canonicalId, f.signal);
  post
    .mockRejectedValueOnce(Error('interrupted lookup'))
    .mockResolvedValueOnce(receipt({ [two.id]: ok }));
  expect(await resume()).toBeNull();
  expect(confirmations).toHaveLength(0);
  expect(await resume()).toEqual(
    state === 'expired' ? null : { status: 'delivered' }
  );
  expect(confirmations).toEqual(
    state === 'expired'
      ? []
      : [
          {
            ...scope,
            nonce,
            ticketIds,
            outcomes: ['DeviceNotRegistered', 'ok'],
          },
        ]
  );
  expect(post.mock.calls.map(([url]) => url)).toEqual(
    state === 'expired' ? [] : [receipts, receipts]
  );
  expect(never).not.toHaveBeenCalled();
});
