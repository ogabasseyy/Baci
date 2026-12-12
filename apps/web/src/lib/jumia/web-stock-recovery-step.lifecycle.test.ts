import { afterEach, expect, it, vi } from 'vitest';
import { fixture, now, quota, wire } from './web-stock-lifecycle.test-helpers';
import {
  attemptId,
  batchId,
  feedId,
} from './web-stock-post-transport.test-helpers';
import { runJumiaWebStockRecoveryStep } from './web-stock-recovery-step';

vi.mock('@/env', () => ({}));
vi.mock('./jumia-quota-client', () => ({ reserveJumiaRequestSlot: vi.fn() }));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: vi.fn(),
}));

afterEach(() => {
  vi.restoreAllMocks();
  wire.mockReset();
  quota.mockReset();
});

it('finds committed acceptance on the next tick and only reads the retained feed', async () => {
  const f = fixture('oauth', { loseAcceptanceAck: true });
  const lifecycle = f.make();
  const signal = new AbortController().signal;
  const ports = {
    ...lifecycle,
    read_native_issued_stock_work_hint: vi.fn(() =>
      Promise.resolve({
        status: 'committed',
        value: {
          new: {
            kind: 'reuse_new',
            batchId,
            proofId: f.issued.proofId,
            proofExpiresAt: f.issued.proofExpiresAt,
            observationId: f.observation.leaseId,
          },
          accepted: {
            kind: 'reconcile',
            batchId,
            attemptId,
            feedId,
            mappingId: f.selected.mappingId,
            sellerSku: f.selected.sellerSku,
            marketplace: f.selected.marketplace,
            observationId: f.observation.leaseId,
          },
          unknown: null,
          settled: null,
        }[f.state()],
      })
    ),
    readOriginalObservation: vi.fn(() => Promise.resolve(f.observation)),
    observeFresh: vi.fn(() => {
      vi.mocked(Date.now).mockReturnValue(now + 10);
      return Promise.resolve(f.later);
    }),
  };
  const tick = () =>
    runJumiaWebStockRecoveryStep({ selected: f.selected, ports, signal });
  expect(await tick()).toBe('held');
  expect(f.state()).toBe('accepted');
  expect(ports.observeFresh).not.toHaveBeenCalled();
  expect(f.events.filter((event) => event === 'POST')).toHaveLength(1);

  expect(await tick()).toBe('settled');
  expect(f.state()).toBe('settled');
  expect(await tick()).toBe('held');
  expect(ports.read_native_issued_stock_work_hint).toHaveBeenCalledTimes(3);
  expect(ports.readOriginalObservation).toHaveBeenCalledTimes(1);
  expect(ports.observeFresh).toHaveBeenCalledTimes(1);
  expect(f.admissionStatements).toHaveLength(1);
  expect(
    f.events.filter((event) => ['POST', 'GET quota', 'GET'].includes(event))
  ).toEqual(['POST', 'GET quota', 'GET']);
});
