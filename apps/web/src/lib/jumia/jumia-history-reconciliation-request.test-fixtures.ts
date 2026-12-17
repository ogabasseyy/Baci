import { vi } from 'vitest';
import type { AcquireCreateSession } from './jumia-create-commit-store';
import type { JumiaCreateCheckpoint } from './jumia-create-settlement';
import { work } from './jumia-create-settlement.test-fixtures';
import { durableFixture } from './jumia-history-pass-store.test-fixtures';
import type { JumiaHistoryReconciliationRecord } from './jumia-history-reconciliation-request';

export function reconciliationInfrastructure(
  merchantId?: string,
  batchId?: string
) {
  const seeded = work();
  let committed = {
    ...seeded,
    batchId: batchId ?? seeded.batchId,
    scope: {
      ...seeded.scope,
      merchantId: merchantId ?? seeded.scope.merchantId,
    },
  };
  const target = { attemptId: committed.attemptId, feedId: committed.feedId };
  const persistence = durableFixture<JumiaHistoryReconciliationRecord>();
  const acquireR4: AcquireCreateSession = () => {
    let state: 'T' | 'I' = 'I';
    let staged: JumiaCreateCheckpoint | undefined;
    return Promise.resolve({
      getTransactionStatus: () => state,
      dispose: () => true,
      query(sql, values) {
        const command = sql.split(' ')[0];
        if (command === 'BEGIN') state = 'T';
        if (command === 'COMMIT' || command === 'ROLLBACK') {
          state = 'I';
          if (command === 'COMMIT' && staged)
            committed = { ...committed, checkpoint: staged };
        }
        if (command === 'SHOW')
          return Promise.resolve({ command, rows: [{ fsync: 'on' }] });
        if (command !== 'SELECT') return Promise.resolve({ command, rows: [] });
        let receipt: unknown;
        if (sql.includes('load_create_settlement')) {
          receipt = values?.[0] === target.attemptId ? committed : null;
        } else if (
          sql.includes('reserve_create_settlement_read') &&
          committed.checkpoint.stage !== 'finished'
        ) {
          staged = {
            ...committed.checkpoint,
            revision: committed.checkpoint.revision + 1,
            spent: committed.checkpoint.spent + 1,
          };
          receipt = {
            work: { ...committed, checkpoint: staged },
            read: JSON.parse(String(values?.[1])),
            readUntil: Date.now() + 4_000,
          };
        } else if (sql.includes('complete_create_settlement_read')) {
          staged = JSON.parse(String(values?.[1])) as JumiaCreateCheckpoint;
          receipt = {
            ...target,
            generation: committed.generation,
            revision: staged.revision,
          };
        }
        return Promise.resolve({ command, rows: [{ receipt }] });
      },
    });
  };
  const credential = vi.fn(() =>
    Promise.resolve({
      scope: committed.scope,
      activeBusinessClientCodes: [committed.scope.businessClientCode],
      accessToken: 'synthetic-test-token',
      expiresAt: committed.expiresAt,
    })
  );
  const receipt = vi.fn(() => Promise.resolve(target));
  return {
    ...persistence,
    acquireR4,
    credential,
    receipt,
    target,
    savedWork: () => committed,
  };
}
