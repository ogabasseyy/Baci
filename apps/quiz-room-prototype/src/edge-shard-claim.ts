import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import {
  DEFAULT_EDGE_CLAIM_RETENTION_MS,
  EDGE_CLAIM_RETENTION_KEY,
  ensureShardAlarmAt,
} from './edge-admission-purge';
import type { StoredEdgeAdmission } from './edge-admission-store';
import {
  handleCustomerAdmissionInTxn,
  handleFinalizeAdmissionInTxn,
} from './edge-shard-customer-claim';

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
      kind: 'finalize_admission';
      key: string;
      checkInRequestId: string;
      admissionId?: string;
      retentionExpiresAtMs: number;
    }
  | {
      kind: 'customer_admission';
      key: string;
      deletionFenceKey?: string;
      record: StoredEdgeAdmission;
      retentionExpiresAtMs?: number;
    };

export type EdgeShardClaimOutcome =
  | {
      ok: true;
      created?: boolean;
      admissionId?: string;
      reused?: boolean;
      deviceHash?: string;
      normalizedEmailHashes?: string[];
      replacedProvisional?: {
        deviceHash: string;
        normalizedEmailHashes: string[];
      };
    }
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
      return {
        outcome: { ok: true, created: existing === undefined },
        createdNew: existing === undefined,
        nextExpiry: await bumpRetentionInTxn(txn, retAt),
      };
    }
    if (req.kind === 'finalize_admission') {
      return handleFinalizeAdmissionInTxn(txn, req, retAt, bumpRetentionInTxn);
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
      return {
        outcome: { ok: true, created },
        createdNew: created,
        nextExpiry: await bumpRetentionInTxn(txn, retAt),
      };
    }
    if (req.kind === 'single_use') {
      if ((await txn.get<number>(req.key)) !== undefined) {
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
      return {
        outcome: { ok: true, created: true },
        createdNew: true,
        nextExpiry: await bumpRetentionInTxn(txn, retAt),
      };
    }
    return handleCustomerAdmissionInTxn(txn, req, retAt, bumpRetentionInTxn);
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
