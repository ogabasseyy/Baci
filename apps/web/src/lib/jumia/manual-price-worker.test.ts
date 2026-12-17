import { describe, expect, it, vi } from 'vitest';
import { retrievedProduct } from '@/schemas/jumia/catalog-products.test-fixtures';
import {
  type ManualPriceFrame,
  makeDormantJumiaManualPriceWorker,
} from './manual-price-worker';

const id = (n: number) =>
  `50000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const variation = retrievedProduct.variations[0];
const client = variation.businessClients[0];
const frame: ManualPriceFrame = {
  requestId: id(1),
  operation: 'price',
  sourceDigest: 'a'.repeat(64),
  authorizationId: id(19),
  grantRevision: '9007199254740993',
  value: 9500,
  environment: 'staging',
  shopId: retrievedProduct.shop.id,
  sellerSku: variation.sellerSku,
  parentSku: retrievedProduct.parentSku,
  variation: variation.variation,
  businessClientCode: client.code,
  countryCode: 'NG',
  productId: retrievedProduct.id,
  variationId: variation.id,
};
const feedId = id(3);
const attemptId = id(2);
function catalog(value: number, qc = 'APPROVED') {
  return {
    requestCursor: null,
    observedAt: Date.now(),
    body: {
      isLastPage: true,
      nextToken: null,
      products: [
        {
          ...retrievedProduct,
          variations: [
            {
              ...variation,
              globalPrice: { currency: 'USD', value: 17 },
              businessClients: [
                {
                  ...client,
                  countryCode: 'NG',
                  status: 'ACTIVE',
                  qc: { ...client.qc, status: qc },
                  price: { localValue: value, localCurrency: 'NGN' },
                },
              ],
            },
          ],
        },
      ],
    },
  };
}

function setup() {
  const ports = {
    loadQueued: vi.fn().mockResolvedValue(frame),
    readCatalog: vi.fn().mockImplementation(async () => catalog(7500)),
    proveScope: vi.fn().mockResolvedValue({
      proof: 'target-only-price',
      validUntil: Date.now() + 8000,
    }),
    claim: vi
      .fn()
      .mockImplementation(
        async (
          prepared: ManualPriceFrame,
          _observedAt: number,
          deadline: number
        ) => ({
          kind: 'committed',
          frame: prepared,
          attemptId,
          dispatchBefore: deadline,
        })
      ),
    postOnce: vi.fn().mockResolvedValue({ feedId }),
    recordReceipt: vi.fn().mockResolvedValue(true),
    readFeed: vi.fn().mockResolvedValue({
      feedSid: feedId,
      feedType: 'PRICE_UPDATE',
      feedSource: 'SYNTHETIC',
      status: 'COMPLETED',
      total: 1,
      completed: 1,
      failed: 0,
      createdBy: { sid: id(4), name: 'Synthetic', email: 'test@example.test' },
      feedItems: [
        {
          sellerSKU: frame.sellerSku,
          productSid: frame.productId,
          status: 'COMPLETED',
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
    }),
    finish: vi.fn().mockResolvedValue(true),
  };
  const worker = makeDormantJumiaManualPriceWorker(ports);
  return { ports, worker, signal: new AbortController().signal };
}

describe('dormant manual price worker (synthetic ports only)', () => {
  it('dispatches one explicitly scoped canonical price after a fresh exact check and durable claim', async () => {
    const { worker, ports, signal } = setup();
    expect(await worker.dispatch(frame.requestId, signal)).toBe('submitted');
    const [wire, permit] = ports.postOnce.mock.calls[0] ?? [];
    expect(wire).toEqual({
      id: frame.productId,
      sellerSku: frame.sellerSku,
      price: { currency: 'USD', value: 17 },
      businessClients: [
        {
          businessClientCode: frame.businessClientCode,
          price: { currency: 'NGN', value: 9500 },
        },
      ],
    });
    expect(permit.attemptId).toBe(attemptId);
    expect(ports.postOnce).toHaveBeenCalledOnce();
  });

  it.each([
    'PENDING',
    'REJECTED',
  ])('does not claim or send for %s exact listing', async (qc) => {
    const { worker, ports, signal } = setup();
    ports.readCatalog.mockResolvedValue(catalog(7500, qc));
    expect(await worker.dispatch(frame.requestId, signal)).toBe('held');
    expect(ports.claim).not.toHaveBeenCalled();
  });

  it('never mistakes exact approval for write-scope proof', async () => {
    const { worker, ports, signal } = setup();
    ports.proveScope.mockResolvedValue(null);
    expect(await worker.dispatch(frame.requestId, signal)).toBe('held');
    expect(ports.claim).not.toHaveBeenCalled();
  });

  it('reloads current canonical price only after a conclusive stale pre-claim result', async () => {
    const { worker, ports, signal } = setup();
    ports.claim.mockResolvedValueOnce({ kind: 'stale' });
    ports.loadQueued.mockResolvedValueOnce(frame).mockResolvedValueOnce({
      ...frame,
      value: 10500,
      sourceDigest: 'b'.repeat(64),
      grantRevision: '9007199254740994',
    });
    expect(await worker.dispatch(frame.requestId, signal)).toBe('submitted');
    expect(ports.readCatalog).toHaveBeenCalledTimes(2);
    expect(ports.proveScope.mock.calls[1]?.[0]?.grantRevision).toBe(
      '9007199254740994'
    );
    expect(
      ports.postOnce.mock.calls[0]?.[0]?.businessClients[0]?.price?.value
    ).toBe(10500);
  });

  it.each([
    'response',
    'receipt',
  ])('does not retry the write after losing its %s', async (loss) => {
    const { worker, ports, signal } = setup();
    if (loss === 'response')
      ports.postOnce.mockRejectedValueOnce(new Error('lost response'));
    else ports.recordReceipt.mockResolvedValueOnce(false);
    ports.loadQueued.mockResolvedValueOnce(frame).mockResolvedValueOnce(null);
    expect(await worker.dispatch(frame.requestId, signal)).toBe(
      'outcome-unknown'
    );
    expect(await worker.dispatch(frame.requestId, signal)).toBe('held');
    expect(ports.postOnce).toHaveBeenCalledOnce();
    expect(ports.recordReceipt).toHaveBeenCalledTimes(
      loss === 'response' ? 0 : 1
    );
  });

  it('holds the losing worker and only the durable-claim winner can call the provider', async () => {
    const { worker, ports, signal } = setup();
    let winner = false;
    ports.claim.mockImplementation(
      async (
        prepared: ManualPriceFrame,
        _observedAt: number,
        deadline: number
      ) => {
        if (winner) return { kind: 'held' };
        winner = true;
        return {
          kind: 'committed',
          frame: prepared,
          attemptId,
          dispatchBefore: deadline,
        };
      }
    );
    expect(
      await Promise.all([
        worker.dispatch(frame.requestId, signal),
        worker.dispatch(frame.requestId, signal),
      ])
    ).toEqual(['submitted', 'held']);
    expect(ports.postOnce).toHaveBeenCalledOnce();
  });

  it('does not permit a committed grant with an extended shared-slot handoff', async () => {
    const { worker, ports, signal } = setup();
    ports.claim.mockImplementation(async (prepared: ManualPriceFrame) => ({
      kind: 'committed',
      frame: prepared,
      attemptId,
      dispatchBefore: Date.now() + 1000,
    }));
    expect(await worker.dispatch(frame.requestId, signal)).toBe(
      'outcome-unknown'
    );
    expect(ports.postOnce).not.toHaveBeenCalled();
  });

  it('never rebuilds on lost SQL acknowledgement, and definitive deferral is held', async () => {
    const { worker, ports, signal } = setup();
    ports.claim
      .mockResolvedValueOnce({ kind: 'held' })
      .mockResolvedValueOnce(null);
    expect(await worker.dispatch(frame.requestId, signal)).toBe('held');
    expect(await worker.dispatch(frame.requestId, signal)).toBe(
      'outcome-unknown'
    );
    expect(ports.claim).toHaveBeenCalledTimes(2);
    expect(ports.postOnce).not.toHaveBeenCalled();
  });

  it('requires an exact terminal receipt AND matching fresh readback; never sends during reconciliation', async () => {
    const { worker, ports, signal } = setup();
    const held = { frame, attemptId, feedId };
    expect(await worker.reconcile({ ...held, feedId: null }, signal)).toBe(
      'held'
    );
    expect(ports.readFeed).not.toHaveBeenCalled();
    expect(await worker.reconcile(held, signal)).toBe('held');
    expect(ports.readCatalog).toHaveBeenCalled();
    expect(ports.finish).not.toHaveBeenCalled();
    ports.readCatalog.mockResolvedValue({
      ...catalog(frame.value),
      observedAt: Date.now() - 1000,
    });
    expect(await worker.reconcile(held, signal)).toBe('held');
    expect(ports.finish).not.toHaveBeenCalled();
    ports.readCatalog.mockImplementation(async () => catalog(frame.value));
    expect(await worker.reconcile(held, signal)).toBe('confirmed');
    expect(ports.finish).toHaveBeenCalledOnce();
    expect(ports.postOnce).not.toHaveBeenCalled();
  });
});
