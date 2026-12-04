import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createJumiaWebOrderNotificationDelivery } from './web-order-notification-delivery';

const now = 1_800_000_000_000;
const leaseId = '3ecaa900-49d5-43ef-b9db-3562ea1a9acf';
const nextLeaseId = '0324bf35-1e59-421f-8ad9-a3ad3f90022c';
const jumiaOrderId = 'order-123';
const canonicalId = 'd5644f4f-e96f-4d37-81e9-14c8d4f02e8c';
const attemptId = 'a94f6989-5092-41a8-80b6-4e55abd80ac1';
const delivered = { status: 'delivered' } as const;
const claimed = {
  status: 'claimed',
  attemptId,
  expiresAt: now + 1_000,
} as const;
const binding = {
  p_lease_id: leaseId,
  p_order_id: jumiaOrderId,
  p_baci_order_id: canonicalId,
};
type Ports = Parameters<typeof createJumiaWebOrderNotificationDelivery>[0];
type ReceiptRpc = Ports['write_jumia_order_scheduler_notification'];

function setup(reply: unknown = claimed) {
  const rpc = vi.fn<ReceiptRpc>();
  rpc.mockResolvedValueOnce(reply).mockResolvedValue(delivered);
  const send = vi.fn<Ports['sendNotification']>(async () => true);
  const controller = new AbortController();
  const claim = () =>
    createJumiaWebOrderNotificationDelivery({
      write_jumia_order_scheduler_notification: rpc,
      sendNotification: send,
    })(leaseId, jumiaOrderId, canonicalId, controller.signal);
  return { rpc, send, controller, claim };
}

async function requireClaim(fixture: ReturnType<typeof setup>) {
  const claim = await fixture.claim();
  if (claim?.status !== 'claimed') throw Error('Expected exactly one claim');
  return claim.sendAndRecordOnce;
}

describe('Jumia Web order notification delivery', () => {
  beforeEach(() => vi.spyOn(Date, 'now').mockReturnValue(now));
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('uses the exact signed operations and one bound send even when the closure races', async () => {
    const fixture = setup();
    const { rpc, send, controller } = fixture;
    const { signal } = controller;
    const pending = Promise.withResolvers<unknown>();
    send.mockReturnValueOnce(pending.promise);
    const sendAndRecordOnce = await requireClaim(fixture);

    const first = sendAndRecordOnce(signal);
    const senderSignal = send.mock.calls[0]?.[1];
    expect(senderSignal).toBeInstanceOf(AbortSignal);
    expect(senderSignal).not.toBe(signal);
    await expect(sendAndRecordOnce(signal)).resolves.toBe(false);
    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      'notification_claim',
      { ...binding, p_attempt_id: null },
      signal
    );
    expect(send).toHaveBeenCalledExactlyOnceWith(
      { leaseId, jumiaOrderId, canonicalId },
      senderSignal
    );
    pending.resolve(true);

    await expect(first).resolves.toBe(true);
    expect(rpc).toHaveBeenNthCalledWith(
      2,
      'notification_confirm',
      { ...binding, p_attempt_id: attemptId },
      senderSignal
    );
    await expect(sendAndRecordOnce(signal)).resolves.toBe(false);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('returns a strict durable delivered receipt without sending again', async () => {
    const { claim, rpc, send } = setup(delivered);
    await expect(claim()).resolves.toEqual(delivered);
    expect(send).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    null,
    { status: 'ambiguous' },
    { ...delivered, attemptId },
    { ...claimed, attemptId: 'invalid' },
    { ...claimed, expiresAt: now },
    { ...claimed, expiresAt: now + 0.5 },
    { ...claimed, expiresAt: Number.MAX_VALUE },
    { ...claimed, expiresAt: String(now + 1_000) },
    { ...claimed, extra: 'unbound' },
  ])('does not authorize send for an invalid or held receipt: %j', async (reply) => {
    const { claim, rpc, send } = setup(reply);
    await expect(claim()).resolves.toBeNull();
    expect(send).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    false,
    1,
    { ok: true },
  ])('requires a literal true send acknowledgment, got %j', async (reply) => {
    const fixture = setup();
    fixture.send.mockResolvedValueOnce(reply);
    const sendAndRecordOnce = await requireClaim(fixture);
    await expect(sendAndRecordOnce(fixture.controller.signal)).resolves.toBe(
      false
    );
    expect(fixture.rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    null,
    true,
    claimed,
    { ...delivered, extra: true },
  ])('does not treat an unconfirmed RPC reply as success: %j', async (reply) => {
    const fixture = setup();
    fixture.rpc.mockResolvedValue(reply);
    const sendAndRecordOnce = await requireClaim(fixture);
    await expect(sendAndRecordOnce(fixture.controller.signal)).resolves.toBe(
      false
    );
    expect(fixture.rpc).toHaveBeenCalledTimes(2);
  });

  it('never exposes a claim expired during RPC wait even after wall-clock rewind', async () => {
    const { claim, rpc, send } = setup();
    const monotonic = vi.spyOn(performance, 'now').mockReturnValue(0);
    rpc.mockReset().mockImplementationOnce(async () => {
      monotonic.mockReturnValue(1_000);
      vi.mocked(Date.now).mockReturnValue(now - 5_000);
      return claimed;
    });
    await expect(claim()).resolves.toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('gives an in-flight sender an abortable budget shortened by claim wait', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const fixture = setup();
    let at = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => at);
    fixture.rpc.mockReset().mockImplementationOnce(async () => {
      at = 350;
      return claimed;
    });
    const sendAndRecordOnce = await requireClaim(fixture);
    const pending = Promise.withResolvers<unknown>();
    fixture.send.mockReturnValueOnce(pending.promise);
    const result = sendAndRecordOnce(fixture.controller.signal);
    const senderSignal = fixture.send.mock.calls[0]?.[1];
    expect(senderSignal?.aborted).toBe(false);
    at = 1_000;
    await vi.advanceTimersByTimeAsync(650);
    expect(senderSignal?.aborted).toBe(true);
    pending.resolve(true);
    await expect(result).resolves.toBe(false);
    expect(fixture.rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    false,
    true,
  ])('never confirms after a wall expiry (in-flight: %s)', async (inFlight) => {
    const fixture = setup();
    const sendAndRecordOnce = await requireClaim(fixture);
    const expire = () => {
      vi.mocked(Date.now).mockReturnValue(claimed.expiresAt);
      return true;
    };
    if (inFlight) fixture.send.mockImplementationOnce(async () => expire());
    else expire();
    await expect(sendAndRecordOnce(fixture.controller.signal)).resolves.toBe(
      false
    );
    expect(fixture.send).toHaveBeenCalledTimes(inFlight ? 1 : 0);
    expect(fixture.rpc).toHaveBeenCalledTimes(1);
  });
  it('does not start a claim for an already-aborted caller', async () => {
    const { claim, controller, rpc } = setup();
    controller.abort();
    await expect(claim()).resolves.toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('does not expose a receipt acknowledged after the claim signal aborts', async () => {
    const { claim, controller, rpc } = setup();
    const pending = Promise.withResolvers<unknown>();
    rpc.mockReset().mockReturnValueOnce(pending.promise);
    const result = claim();
    controller.abort();
    pending.resolve(claimed);
    await expect(result).resolves.toBeNull();
  });

  it('consumes an aborted closure invocation without later reuse', async () => {
    const fixture = setup();
    const sendAndRecordOnce = await requireClaim(fixture);
    await expect(sendAndRecordOnce(AbortSignal.abort())).resolves.toBe(false);
    await expect(sendAndRecordOnce(fixture.controller.signal)).resolves.toBe(
      false
    );
    expect(fixture.send).not.toHaveBeenCalled();
    expect(fixture.rpc).toHaveBeenCalledTimes(1);
  });

  it('propagates the original claim abort during a send with a different signal', async () => {
    const fixture = setup();
    const pending = Promise.withResolvers<unknown>();
    fixture.send.mockReturnValueOnce(pending.promise);
    const sendAndRecordOnce = await requireClaim(fixture);
    const result = sendAndRecordOnce(new AbortController().signal);
    fixture.controller.abort();
    expect(fixture.send).toHaveBeenCalledExactlyOnceWith(
      { leaseId, jumiaOrderId, canonicalId },
      expect.objectContaining({ aborted: true })
    );
    pending.resolve(true);
    await expect(result).resolves.toBe(false);
    expect(fixture.rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    'claim-ack',
    'send-ack',
    'confirm-ack',
  ] as const)('uses the persistent receipt after losing %s and recreating the adapter', async (lost) => {
    // The store models one logical delivery shared by separately leased workers.
    let receipt: 'none' | 'held' | 'delivered' = 'none';
    const rpc: ReceiptRpc = async (operation, args, signal) => {
      if (
        signal.aborted ||
        args.p_order_id !== jumiaOrderId ||
        args.p_baci_order_id !== canonicalId
      )
        return null;
      if (operation === 'notification_claim' && args.p_attempt_id === null) {
        if (receipt === 'delivered') return delivered;
        if (receipt === 'held') return null;
        receipt = 'held';
        if (lost === 'claim-ack')
          throw Error('Synthetic lost claim acknowledgment');
        return claimed;
      }
      if (
        operation === 'notification_confirm' &&
        args.p_lease_id === leaseId &&
        args.p_attempt_id === attemptId &&
        receipt === 'held'
      ) {
        receipt = 'delivered';
        if (lost === 'confirm-ack')
          throw Error('Synthetic lost confirmation acknowledgment');
        return delivered;
      }
      return null;
    };
    const send = vi.fn(async () => {
      if (lost === 'send-ack')
        throw Error('Synthetic lost send acknowledgment');
      return true;
    });
    const restart = () =>
      createJumiaWebOrderNotificationDelivery({
        write_jumia_order_scheduler_notification: rpc,
        sendNotification: send,
      });
    const signal = new AbortController().signal;

    const first = await restart()(leaseId, jumiaOrderId, canonicalId, signal);
    if (lost === 'claim-ack') {
      expect(first).toBeNull();
    } else {
      expect(first?.status).toBe('claimed');
      if (first?.status !== 'claimed') throw Error('Expected a claim');
      await expect(first.sendAndRecordOnce(signal)).resolves.toBe(false);
    }

    // The latter lease starts after the original window. Expiry does not
    // turn a held receipt into a retry, nor erase a committed confirmation.
    vi.mocked(Date.now).mockReturnValue(claimed.expiresAt + 1);
    await expect(
      restart()(nextLeaseId, jumiaOrderId, canonicalId, signal)
    ).resolves.toEqual(lost === 'confirm-ack' ? delivered : null);
    expect(send).toHaveBeenCalledTimes(lost === 'claim-ack' ? 0 : 1);
    expect(receipt).toBe(lost === 'confirm-ack' ? 'delivered' : 'held');
  });
});
