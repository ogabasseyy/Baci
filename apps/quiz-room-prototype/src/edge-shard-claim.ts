import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import {
  DEFAULT_EDGE_CLAIM_RETENTION_MS,
  EDGE_CLAIM_RETENTION_KEY,
  ensureShardAlarmAt,
} from './edge-admission-purge';
import type { StoredEdgeAdmission } from './edge-admission-store';

export type EdgeShardClaimRequest =
  | {
      kind: 'unique_owner';
      key: string;
      ownerId: string;
      conflictCode: string;
      conflictMessage: string;
      retentionExpiresAtMs?: number;
    }
  | {
      kind: 'single_use';
      key: string;
      nowMs: number;
      conflictCode: string;
      conflictMessage: string;
      retentionExpiresAtMs?: number;
    }
  | {
      kind: 'deletion_fence';
      key: string;
      nowMs: number;
      retentionExpiresAtMs?: number;
    }
  | {
      kind: 'customer_admission';
      key: string;
      deletionFenceKey?: string;
      record: StoredEdgeAdmission;
      retentionExpiresAtMs?: number;
    };

export type EdgeShardClaimOutcome =
  | { ok: true; created?: boolean; admissionId?: string; reused?: boolean }
  | { ok: false; code: string; error: string; status: number };

function runAtomic<T>(
  storage: CoordinatorEdgeStorageLike,
  fn: (
    txn: Pick<CoordinatorEdgeStorageLike, 'get' | 'put' | 'delete'>
  ) => Promise<T>
): Promise<T> {
  return typeof storage.transaction === 'function'
    ? storage.transaction(fn)
    : fn(storage);
}

async function bumpRetentionInTxn(
  txn: Pick<CoordinatorEdgeStorageLike, 'get' | 'put'>,
  retAt: number
): Promise<number> {
  const existing = await txn.get<number>(EDGE_CLAIM_RETENTION_KEY);
  const nextExpiry = Math.max(existing ?? 0, retAt);
  if (existing === undefined || nextExpiry > existing) {
    await txn.put(EDGE_CLAIM_RETENTION_KEY, nextExpiry);
  }
  return nextExpiry;
}

/**
 * Atomic sharded DO claim used across 256-way sharded DOs (`edge-adm-*`, `edge-att-*`).
 * Persists claim + retention metadata in one transaction and rolls back a newly created
 * key if alarm scheduling fails so callers never observe orphaned claims.
 */
export async function claimAtomicKeyInShard(
  storage: CoordinatorEdgeStorageLike,
  req: EdgeShardClaimRequest
): Promise<EdgeShardClaimOutcome> {
  const baseMs =
    req.kind === 'single_use' || req.kind === 'deletion_fence'
      ? req.nowMs
      : req.kind === 'customer_admission'
        ? req.record.admittedAtMs
        : Date.now();
  const minRet = baseMs + DEFAULT_EDGE_CLAIM_RETENTION_MS;
  const retAt =
    typeof req.retentionExpiresAtMs === 'number' &&
    Number.isFinite(req.retentionExpiresAtMs)
      ? Math.max(req.retentionExpiresAtMs, minRet)
      : minRet;

  const { outcome, createdNew, nextExpiry } = await runAtomic<{
    outcome: EdgeShardClaimOutcome;
    createdNew: boolean;
    nextExpiry: number;
  }>(storage, async (txn) => {
    if (req.kind === 'deletion_fence') {
      const existing = await txn.get<number>(req.key);
      if (existing === undefined) await txn.put(req.key, req.nowMs);
      const exp = await bumpRetentionInTxn(txn, retAt);
      return {
        outcome: { ok: true, created: existing === undefined },
        createdNew: existing === undefined,
        nextExpiry: exp,
      };
    }

    if (req.kind === 'unique_owner') {
      const existingOwner = await txn.get<string>(req.key);
      if (existingOwner && existingOwner !== req.ownerId) {
        return {
          outcome: {
            ok: false,
            code: req.conflictCode,
            error: req.conflictMessage,
            status: 409,
          },
          createdNew: false,
          nextExpiry: retAt,
        };
      }
      const created = !existingOwner;
      if (created) await txn.put(req.key, req.ownerId);
      const exp = await bumpRetentionInTxn(txn, retAt);
      return {
        outcome: { ok: true, created },
        createdNew: created,
        nextExpiry: exp,
      };
    }

    if (req.kind === 'single_use') {
      const existing = await txn.get<number>(req.key);
      if (existing !== undefined) {
        return {
          outcome: {
            ok: false,
            code: req.conflictCode,
            error: req.conflictMessage,
            status: 403,
          },
          createdNew: false,
          nextExpiry: retAt,
        };
      }
      await txn.put(req.key, req.nowMs);
      const exp = await bumpRetentionInTxn(txn, retAt);
      return {
        outcome: { ok: true, created: true },
        createdNew: true,
        nextExpiry: exp,
      };
    }

    if (
      req.deletionFenceKey &&
      (await txn.get<number>(req.deletionFenceKey)) !== undefined
    ) {
      return {
        outcome: {
          ok: false,
          code: 'QUIZ_CUSTOMER_DELETED',
          error: 'Account is no longer eligible for this quiz',
          status: 403,
        },
        createdNew: false,
        nextExpiry: retAt,
      };
    }

    const existing = await txn.get<StoredEdgeAdmission>(req.key);
    if (existing) {
      if (existing.deviceHash !== req.record.deviceHash) {
        return {
          outcome: {
            ok: false,
            code: 'QUIZ_DEVICE_BINDING_CONFLICT',
            error: 'This account is already checked in on another device',
            status: 409,
          },
          createdNew: false,
          nextExpiry: retAt,
        };
      }
      const exp = await bumpRetentionInTxn(txn, retAt);
      return {
        outcome: { ok: true, admissionId: existing.admissionId, reused: true },
        createdNew: false,
        nextExpiry: exp,
      };
    }
    await txn.put(req.key, req.record);
    const exp = await bumpRetentionInTxn(txn, retAt);
    return {
      outcome: { ok: true, admissionId: req.record.admissionId, reused: false },
      createdNew: true,
      nextExpiry: exp,
    };
  });

  if (outcome.ok) {
    try {
      await ensureShardAlarmAt(storage, nextExpiry);
    } catch (alarmError) {
      if (createdNew && req.kind !== 'deletion_fence') {
        await runAtomic(storage, async (txn) => {
          const cur = await txn.get<unknown>(req.key);
          const matches =
            (req.kind === 'unique_owner' && cur === req.ownerId) ||
            (req.kind === 'single_use' && cur === req.nowMs) ||
            (req.kind === 'customer_admission' &&
              (cur as StoredEdgeAdmission | undefined)?.checkInRequestId ===
                req.record.checkInRequestId);
          if (matches) await txn.delete(req.key);
        }).catch(() => undefined);
      }
      throw alarmError;
    }
  }
  return outcome;
}
