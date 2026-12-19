import { expect, it, vi } from 'vitest';
import {
  createQuery,
  createSupabaseMock,
  order,
} from './order-sync.test-helpers';
import {
  enqueueJumiaNotification,
  sendJumiaOrderNotification,
} from './order-sync-notifications';

function claimedAttempt(claim: ReturnType<typeof createQuery>) {
  const payload = claim.update.mock.calls[0]?.[0];
  if (
    !payload ||
    typeof payload !== 'object' ||
    !('attempt_id' in payload) ||
    typeof payload.attempt_id !== 'string'
  )
    throw new Error('Missing claim attempt');
  return payload.attempt_id;
}

function fixture(entry: unknown = { state: 'ready' }) {
  const read = createQuery({ data: entry, error: null });
  const claim = createQuery({});
  const settle = createQuery({});
  for (const q of [claim, settle])
    q.maybeSingle.mockImplementation(async () => ({
      data: q.update.mock.calls[0]?.[0],
      error: null,
    }));
  const marker = createQuery({
    data: { jumia_order_id: order.id },
    error: null,
  });
  const db = createSupabaseMock({
    jumia_edge_expo_delivery: [read, claim, settle],
    jumia_orders: [marker],
  });
  const notify = vi.fn().mockResolvedValue({ sent: 1, failed: 0, errors: [] });
  const onNotified = vi.fn();
  const run = (historical = false, signal?: AbortSignal) =>
    sendJumiaOrderNotification(db, {
      historical,
      signal,
      merchantId: 'merchant',
      integrationId: 'integration',
      shopId: 'shop',
      order,
      canonicalOrderId: 'id',
      notificationKey: 'key',
      attemptedNotificationKeys: new Set(),
      existingJumiaOrders: new Map(),
      notifySyncedJumiaOrder: notify,
      buildExistingJumiaCacheEntry: vi.fn(),
      onNotified,
    });
  return { run, notify, read, claim, settle, marker, onNotified };
}
it('enqueues idempotently without resetting another worker', async () => {
  const q = createQuery({ error: null }, { terminalUpsert: true });
  await enqueueJumiaNotification(
    createSupabaseMock({ jumia_edge_expo_delivery: [q] }),
    'merchant',
    'integration',
    'shop',
    'order'
  );
  expect(q.upsert).toHaveBeenCalledWith(
    {
      merchant_id: 'merchant',
      integration_id: 'integration',
      shop_id: 'shop',
      jumia_order_id: 'order',
    },
    { onConflict: 'merchant_id,jumia_order_id', ignoreDuplicates: true }
  );
});
it.each([
  null,
  { state: 'sending' },
  { state: 'accepted', tickets: ['ticket'] },
])('never sends without ready evidence: %j', async (entry) => {
  const f = fixture(entry);
  await expect(f.run()).rejects.toThrow();
  expect(f.notify).not.toHaveBeenCalled();
});
it.each([
  'read',
  'claim',
] as const)('fails closed on lost %s acknowledgement', async (key) => {
  const f = fixture();
  f[key].maybeSingle.mockResolvedValue({
    data: null,
    error: { message: 'lost' },
  });
  await expect(f.run()).rejects.toThrow();
  expect(f.notify).not.toHaveBeenCalled();
});
it.each([
  undefined,
  { sent: 1, failed: 0, errors: [], deliveryOutcome: 'unknown' },
  { sent: 1, failed: 1, errors: [] },
  { sent: 0, failed: 1, errors: ['failure'] },
  {
    sent: 0,
    failed: 0,
    errors: ['failure'],
    deliveryNotStarted: true,
    deliveryOutcome: 'unknown',
  },
  { sent: 1, failed: 0, errors: ['failure'], deliveryNotStarted: true },
])('holds ambiguity without marking or releasing: %j', async (result) => {
  const f = fixture();
  f.notify.mockResolvedValue(result);
  await expect(f.run()).rejects.toThrow();
  expect(f.notify).toHaveBeenCalledOnce();
  expect(f.settle.update).not.toHaveBeenCalled();
  expect(f.marker.update).not.toHaveBeenCalled();
});
it('only reopens a complete rejection for the same attempt', async () => {
  const f = fixture();
  f.notify.mockImplementation(async (_m, _o, _id, options) => {
    await options.onDeliveryRejected();
    return { sent: 0, failed: 1, errors: ['rejected'] };
  });
  await expect(f.run()).rejects.toThrow();
  expect(f.settle.update).toHaveBeenCalledWith(
    expect.objectContaining({ state: 'ready', attempt_id: null })
  );
  expectClaimScope(f.claim);
  expect(f.settle.match).toHaveBeenCalledWith(scope);
  expect(f.settle.eq).toHaveBeenCalledWith('state', 'sending');
  expect(f.settle.eq).toHaveBeenCalledWith('sender', 'vps');
  expect(f.settle.eq).toHaveBeenCalledWith(
    'attempt_id',
    claimedAttempt(f.claim)
  );
  expect(f.marker.update).not.toHaveBeenCalled();
});
it('settles zero recipients without marking delivery', async () => {
  const f = fixture();
  f.notify.mockResolvedValue({ sent: 0, failed: 0, errors: [] });
  await f.run();
  expect(f.settle.update).toHaveBeenCalledWith(
    expect.objectContaining({ state: 'done', vps_delivered: false })
  );
  expect(f.marker.update).not.toHaveBeenCalled();
});
it('repairs a confirmed marker without dispatch', async () => {
  const f = fixture({ state: 'done', vps_delivered: true });
  await f.run();
  expect(f.notify).not.toHaveBeenCalled();
  expect(f.marker.update).toHaveBeenCalledWith({ notification_sent: true });
});
it('rejects a zero-row claim and never sends', async () => {
  const f = fixture();
  f.claim.maybeSingle.mockResolvedValue({ data: null, error: null });
  await expect(f.run()).rejects.toThrow();
  expectClaimScope(f.claim);
  expect(f.notify).not.toHaveBeenCalled();
});
const scope = {
  merchant_id: 'merchant',
  integration_id: 'integration',
  shop_id: 'shop',
  jumia_order_id: order.id,
};
function expectClaimScope(claim: ReturnType<typeof createQuery>) {
  expect(claim.match).toHaveBeenCalledWith(scope);
  expect(claim.eq).toHaveBeenCalledWith('state', 'ready');
  expect(claim.update).toHaveBeenCalledWith({
    state: 'sending',
    sender: 'vps',
    attempt_id: expect.any(String),
  });
}
it('releases only the acknowledged attempt when cancellation arrives during the claim', async () => {
  const f = fixture();
  const controller = new AbortController();
  f.claim.maybeSingle.mockImplementation(async () => {
    controller.abort();
    return { data: f.claim.update.mock.calls[0]?.[0], error: null };
  });
  await f.run(false, controller.signal);
  expect(f.notify).not.toHaveBeenCalled();
  expect(f.settle.match).toHaveBeenCalledWith(scope);
  expect(f.settle.eq).toHaveBeenCalledWith(
    'attempt_id',
    claimedAttempt(f.claim)
  );
  expect(f.settle.update).toHaveBeenCalledWith(
    expect.objectContaining({ state: 'ready', attempt_id: null })
  );
});
it('reopens and reports a confirmed pre-dispatch failure', async () => {
  const f = fixture();
  f.notify.mockResolvedValue({
    sent: 0,
    failed: 0,
    errors: ['lookup failed'],
    deliveryNotStarted: true,
  });
  await expect(f.run()).rejects.toThrow('before dispatch');
  expect(f.settle.update).toHaveBeenCalledWith(
    expect.objectContaining({ state: 'ready', attempt_id: null })
  );
  expect(f.marker.update).not.toHaveBeenCalled();
});
it('still settles a push when cancellation follows dispatch', async () => {
  const f = fixture();
  const controller = new AbortController();
  f.notify.mockImplementation(async () => {
    controller.abort();
    return { sent: 1, failed: 0, errors: [] };
  });
  await f.run(false, controller.signal);
  expect(f.settle.update).toHaveBeenCalledWith(
    expect.objectContaining({ state: 'done', vps_delivered: true })
  );
  expect(f.marker.update).toHaveBeenCalledWith({ notification_sent: true });
});
it('repairs a confirmed marker from a same-shop predecessor', async () => {
  const f = fixture(null);
  f.claim.maybeSingle.mockResolvedValue({
    data: { state: 'done', shop_id: 'shop', vps_delivered: true },
    error: null,
  });
  await f.run();
  expect(f.claim.select).toHaveBeenCalledWith('state,shop_id,vps_delivered');
  expect(f.notify).not.toHaveBeenCalled();
  expect(f.marker.update).toHaveBeenCalledWith({ notification_sent: true });
});
it.each([
  true,
  false,
])('does not park a replacement behind a settled same-shop obligation (historical=%s)', async (historical) => {
  const f = fixture(null);
  f.claim.maybeSingle.mockResolvedValue({
    data: { state: 'done', shop_id: 'shop' },
    error: null,
  });
  await f.run(historical);
  expect(f.notify).not.toHaveBeenCalled();
  expect(f.marker.update).not.toHaveBeenCalled();
});
it('skips historical cache only after confirming no merchant/order obligation', async () => {
  const f = fixture(null);
  f.claim.maybeSingle.mockResolvedValue({ data: null, error: null });
  await f.run(true);
  expect(f.claim.match).toHaveBeenCalledWith({
    merchant_id: 'merchant',
    jumia_order_id: order.id,
  });
  expect(f.notify).not.toHaveBeenCalled();
  expect(f.marker.update).not.toHaveBeenCalled();
});
it.each([
  { data: { state: 'sending' }, error: null },
  { data: { state: 'done', shop_id: 'different' }, error: null },
  { data: null, error: { message: 'offline' } },
  {},
])('holds detached or unverified historical evidence: %j', async (response) => {
  const f = fixture(null);
  f.claim.maybeSingle.mockResolvedValue(response);
  await expect(f.run(true)).rejects.toThrow();
  expect(f.notify).not.toHaveBeenCalled();
});
