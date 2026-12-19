import { afterEach, expect, it, vi } from 'vitest';
import type { AcquireCreateSession } from './jumia-create-commit-store';
import { makeJumiaCreateObserver } from './jumia-create-observer';
import { id, work } from './jumia-create-settlement.test-fixtures';
import { createJumiaHistoryReconciliationRequest } from './jumia-history-reconciliation-request';
import { reconciliationInfrastructure } from './jumia-history-reconciliation-request.test-fixtures';

afterEach(() => vi.restoreAllMocks());

// load_create_settlement can clear an expired reservation, advance the
// generation and renew the lease. These effects must remain provisional.
function session(onLoad?: () => void, onCommit?: () => void) {
  const source = work();
  const before = {
    generation: '1',
    readUntil: Date.now() - 1,
    expiresAt: Date.now() - 1,
  };
  const persisted = { ...before };
  const dispose = vi.fn(() => true);
  const acquire: AcquireCreateSession = () => {
    let state: 'I' | 'T' = 'I';
    return Promise.resolve({
      getTransactionStatus: () => state,
      dispose,
      query(sql: string) {
        const command = sql.split(' ')[0];
        if (command === 'BEGIN') state = 'T';
        if (command === 'COMMIT') {
          state = 'I';
          Object.assign(persisted, {
            generation: '2',
            readUntil: null,
            expiresAt: source.expiresAt,
          });
          onCommit?.();
        }
        if (command === 'SHOW')
          return Promise.resolve({ command, rows: [{ fsync: 'on' }] });
        if (sql.includes('load_create_settlement')) {
          onLoad?.();
          return Promise.resolve({
            command,
            rows: [{ receipt: { ...source, generation: '2' } }],
          });
        }
        return Promise.resolve({ command, rows: [] });
      },
    });
  };
  return { source, acquire, before, persisted, dispose };
}

it.each([
  'lease',
  'destination',
] as const)('discards provisional renewal for stale %s before COMMIT', async (fault) => {
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  const h = session(() => {
    if (fault === 'lease') clock.mockReturnValue(now + 5000);
  });
  const credential = vi.fn(() => Promise.resolve(null));
  const observe = makeJumiaCreateObserver(h.acquire, credential);
  const { scope, batchId, feedId, attemptId } = h.source;
  expect(
    await observe(attemptId, new AbortController().signal, {
      scope: fault === 'destination' ? { ...scope, shopId: id(100) } : scope,
      merchantId: scope.merchantId,
      batchId,
      feedId,
      leaseDeadline: now + 5000,
    })
  ).toBe('held');
  expect(h.persisted).toEqual(h.before);
  expect(h.dispose).toHaveBeenCalledExactlyOnceWith('discard');
  expect(credential).not.toHaveBeenCalled();
});

it('discards renewal if history resolved a different original feed', async () => {
  const h = session();
  const infra = reconciliationInfrastructure();
  infra.receipt.mockResolvedValueOnce({ ...infra.target, feedId: id(101) });
  const request = createJumiaHistoryReconciliationRequest({
    ...infra,
    acquireR4: h.acquire,
  });
  expect(
    await request.request(
      {
        actorId: 'viewer',
        merchantId: h.source.scope.merchantId,
        batchId: h.source.batchId,
        refreshId: id(102),
        maxProviderGets: 8,
      },
      new AbortController().signal
    )
  ).toBeNull();
  expect(h.persisted).toEqual(h.before);
  expect(h.dispose).toHaveBeenCalledExactlyOnceWith('discard');
  expect(infra.rows.size).toBe(0);
});

it('rechecks the lease after an authorized COMMIT before any credential read', async () => {
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  const h = session(undefined, () => {
    clock.mockReturnValue(now + 5000);
  });
  const credential = vi.fn(() => Promise.resolve(null));
  const observe = makeJumiaCreateObserver(h.acquire, credential);
  const { scope, batchId, feedId, attemptId } = h.source;
  expect(
    await observe(attemptId, new AbortController().signal, {
      scope,
      merchantId: scope.merchantId,
      batchId,
      feedId,
      leaseDeadline: now + 5000,
    })
  ).toBe('held');
  expect(h.persisted.generation).toBe('2');
  expect(h.dispose).toHaveBeenCalledExactlyOnceWith('reuse');
  expect(credential).not.toHaveBeenCalled();
});
