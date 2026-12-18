import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JumiaAcceptedStockReceipt } from './web-stock-issued-work';
import {
  committed,
  fixture,
  id,
  marketplace,
  modes,
  now,
} from './web-stock-recovery-step.test-helpers';

const held = 'held';
describe('one dormant stock recovery step', () => {
  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(now);
    vi.spyOn(performance, 'now').mockReturnValue(0);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(
    modes
  )('reuses only the original still-live %s proof and seal', async (mode) => {
    const f = fixture(mode);
    const send = Promise.withResolvers<JumiaAcceptedStockReceipt>();
    const entered = Promise.withResolvers<void>();
    f.ports.sendIssued.mockImplementationOnce(() => {
      entered.resolve();
      return send.promise;
    });
    const completion = vi.fn();
    const step = f.run().then(completion);
    await entered.promise;
    expect(completion).not.toHaveBeenCalled();
    expect(f.ports.read_native_issued_stock_work_hint.mock.calls).toEqual([
      [
        { p_scope: f.selected.scope, p_mapping: f.selected.mappingId },
        f.signal,
      ],
    ]);
    expect(f.ports.readOriginalObservation.mock.calls).toEqual([
      [
        { scope: f.selected.scope, observationId: f.original.leaseId },
        f.signal,
      ],
    ]);
    expect(f.ports.sendIssued.mock.calls).toEqual([
      [
        {
          selected: f.selected,
          observation: f.original,
          issued: {
            status: 'issued',
            batchId: id(9),
            proofId: id(10),
            proofExpiresAt: now + 6_000,
          },
        },
        f.signal,
      ],
    ]);
    send.resolve(f.accepted);
    await step;
    expect(completion.mock.calls).toEqual([['accepted']]);
    expect(f.ports.observeFresh).not.toHaveBeenCalled();
    expect(f.ports.reconcileAccepted).not.toHaveBeenCalled();
  });

  it.each([
    ['oauth', id(13)],
    ['self_authorization', null],
  ] as const)('only reconciles the %s retained feed after a fresh exact observation', async (mode, previousLeaseId) => {
    const f = fixture(mode);
    const hint = Promise.withResolvers<unknown>();
    const entered = Promise.withResolvers<void>();
    const settled = Promise.withResolvers<'settled'>();
    f.ports.read_native_issued_stock_work_hint.mockReturnValueOnce(
      hint.promise
    );
    f.ports.reconcileAccepted.mockImplementationOnce(() => {
      entered.resolve();
      return settled.promise;
    });
    const completion = vi.fn();
    const result = f.run().then(completion);
    expect(f.ports.observeFresh).not.toHaveBeenCalled();
    hint.resolve(
      committed(
        previousLeaseId
          ? { ...f.reconcile, expectedPreviousLeaseId: previousLeaseId }
          : f.reconcile
      )
    );
    await entered.promise;
    expect(completion).not.toHaveBeenCalled();
    settled.resolve('settled');
    await result;
    expect(completion.mock.calls).toEqual([['settled']]);
    expect(f.ports.observeFresh.mock.calls).toEqual([
      [f.selected.scope, f.signal],
    ]);
    expect(f.ports.reconcileAccepted.mock.calls).toEqual([
      [
        {
          selected: f.selected,
          observation: f.fresh,
          accepted: f.accepted,
          previousLeaseId,
        },
        f.signal,
      ],
    ]);
    expect(f.ports.readOriginalObservation).not.toHaveBeenCalled();
    expect(f.ports.sendIssued).not.toHaveBeenCalled();
  });

  it.each([
    ['committed NULL', committed(null)],
    ['unknown state', committed({ kind: 'unknown' })],
    ['unacknowledged read', { status: 'pending', value: {} }],
    ['missing kind', committed({ batchId: id(9) })],
  ])('holds %s without loading evidence', async (_, reply) => {
    const f = fixture();
    f.ports.read_native_issued_stock_work_hint.mockResolvedValue(reply);
    expect(await f.run()).toBe(held);
    expect(f.ports.read_native_issued_stock_work_hint).toHaveBeenCalledTimes(1);
    expect(f.ports.readOriginalObservation).not.toHaveBeenCalled();
    expect(f.ports.observeFresh).not.toHaveBeenCalled();
    expect(f.ports.sendIssued).not.toHaveBeenCalled();
    expect(f.ports.reconcileAccepted).not.toHaveBeenCalled();
  });

  it.each([
    { proofExpiresAt: now },
    { proofExpiresAt: '1800000006000' },
    { proofId: 'ffffffff-ffff-ffff-ffff-ffffffffffff' },
    { observationId: id(17).toUpperCase().replace('4000', 'A000') },
    { attemptId: id(11) },
  ])('holds a malformed or expired new hint before reading the seal: %j', async (change) => {
    const f = fixture();
    f.ports.read_native_issued_stock_work_hint.mockResolvedValue(
      committed({ ...f.reuse, ...change })
    );
    expect(await f.run()).toBe(held);
    expect(f.ports.readOriginalObservation).not.toHaveBeenCalled();
    expect(f.ports.sendIssued).not.toHaveBeenCalled();
    expect(f.ports.observeFresh).not.toHaveBeenCalled();
  });

  it.each([
    { sellerSku: 'SKU-é' },
    { mappingId: id(13) },
    { marketplace: { marketplaceKey: 'jumia-eg', countryCode: 'EG' } },
    { expectedPreviousLeaseId: null },
    { expectedPreviousLeaseId: undefined },
  ])('holds a crossed or malformed accepted hint before observing: %j', async (change) => {
    const f = fixture();
    f.ports.read_native_issued_stock_work_hint.mockResolvedValue(
      committed({ ...f.reconcile, ...change })
    );
    expect(await f.run()).toBe(held);
    expect(f.ports.readOriginalObservation).not.toHaveBeenCalled();
    expect(f.ports.observeFresh).not.toHaveBeenCalled();
    expect(f.ports.reconcileAccepted).not.toHaveBeenCalled();
  });

  it('holds past the original proof after an asynchronous seal read, even after wall rollback', async () => {
    const f = fixture();
    f.ports.readOriginalObservation.mockImplementationOnce(() => {
      return Promise.resolve().then(() => {
        vi.mocked(Date.now).mockReturnValue(now - 1_000);
        vi.mocked(performance.now).mockReturnValue(6_001);
        return f.original;
      });
    });
    expect(await f.run()).toBe(held);
    expect(f.ports.sendIssued).not.toHaveBeenCalled();
    expect(f.ports.observeFresh).not.toHaveBeenCalled();
  });

  it.each([
    { leaseId: id(8) },
    { expiresAt: now + 5_990 },
    { observedAt: now + 1 },
    { orderCountries: ['NG', 'GH'] },
    { stockMarketplace: { ...marketplace, countryCode: 'GH' } },
    { bearer: 'synthetic rejected field' },
  ])('does not send with a nonmatching original seal: %j', async (change) => {
    const f = fixture();
    f.ports.readOriginalObservation.mockResolvedValue({
      ...f.original,
      ...change,
    });
    expect(await f.run()).toBe(held);
    expect(f.ports.sendIssued).not.toHaveBeenCalled();
    expect(f.ports.reconcileAccepted).not.toHaveBeenCalled();
  });

  it('rejects a same-shop seal from a different OAuth family', async () => {
    const f = fixture();
    f.ports.readOriginalObservation.mockResolvedValue({
      ...f.original,
      scope: { ...f.original.scope, familyId: id(77) },
    });
    expect(await f.run()).toBe(held);
    expect(f.ports.sendIssued).not.toHaveBeenCalled();
  });

  it('does not invoke a hint accessor or accept inherited hint values', async () => {
    const f = fixture();
    const readProof = vi.fn(() => id(10));
    const accessor = Object.defineProperty({ ...f.reuse }, 'proofId', {
      get: readProof,
    });
    f.ports.read_native_issued_stock_work_hint
      .mockResolvedValueOnce(committed(accessor))
      .mockResolvedValueOnce(committed(Object.create(f.reuse)));
    expect(await f.run()).toBe(held);
    expect(await f.run()).toBe(held);
    expect(readProof).not.toHaveBeenCalled();
    expect(f.ports.readOriginalObservation).not.toHaveBeenCalled();
  });

  it.each([
    'lease',
    'sample',
    'scope',
    'expiry',
  ] as const)('holds a non-fresh/current reconcile observation (%s)', async (mismatch) => {
    const f = fixture();
    const crossed = {
      lease: { leaseId: f.original.leaseId },
      sample: { observedAt: now - 1 },
      scope: { scope: { ...f.selected.scope, grantRevision: '7' } },
      expiry: { expiresAt: now + 2 },
    }[mismatch];
    f.ports.read_native_issued_stock_work_hint.mockResolvedValue(
      committed(f.reconcile)
    );
    f.ports.observeFresh.mockImplementation(() => {
      vi.mocked(Date.now).mockReturnValue(now + 2);
      return Promise.resolve({ ...f.fresh, ...crossed });
    });
    expect(await f.run()).toBe(held);
    expect(f.ports.reconcileAccepted).not.toHaveBeenCalled();
    expect(f.ports.sendIssued).not.toHaveBeenCalled();
  });

  it('stops immediately after abort even while the seal port is pending', async () => {
    const f = fixture();
    const seal = Promise.withResolvers<unknown>();
    const entered = Promise.withResolvers<void>();
    f.ports.readOriginalObservation.mockImplementationOnce(() => {
      entered.resolve();
      return seal.promise;
    });
    const result = f.run();
    await entered.promise;
    f.controller.abort();
    expect(await result).toBe(held);
    const inspect = vi.fn(Reflect.ownKeys);
    seal.resolve(new Proxy(f.original, { ownKeys: inspect }));
    await Promise.resolve();
    expect(inspect).not.toHaveBeenCalled();
    expect(f.ports.sendIssued).not.toHaveBeenCalled();
    expect(f.ports.reconcileAccepted).not.toHaveBeenCalled();
  }, 500);

  it('does not reconcile when cancellation wins the new observation', async () => {
    const f = fixture();
    f.ports.read_native_issued_stock_work_hint.mockResolvedValue(
      committed(f.reconcile)
    );
    f.ports.observeFresh.mockImplementationOnce(() => {
      vi.mocked(Date.now).mockReturnValue(now + 2);
      f.controller.abort();
      return Promise.resolve(f.fresh);
    });
    expect(await f.run()).toBe(held);
    expect(f.ports.reconcileAccepted).not.toHaveBeenCalled();
    expect(f.ports.sendIssued).not.toHaveBeenCalled();
  });

  it('does not follow a nullable send reply with recovery in the same tick', async () => {
    const f = fixture();
    f.ports.sendIssued.mockResolvedValueOnce(null);
    expect(await f.run()).toBe(held);
    expect(f.ports.read_native_issued_stock_work_hint).toHaveBeenCalledTimes(1);
    expect(f.ports.sendIssued).toHaveBeenCalledTimes(1);
    expect(f.ports.observeFresh).not.toHaveBeenCalled();
    expect(f.ports.reconcileAccepted).not.toHaveBeenCalled();
  });
});
