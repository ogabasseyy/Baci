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
      provisionalExpiresAtMs?: number;
      nowMs?: number;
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
      deviceHash?: string;
      deletionFenceKey?: string;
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
        deviceHashes: string[];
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

  let previousRetention: number | undefined;
  let retentionAdvanced = false;
  const bumpTracked = async (
    txn: Pick<CoordinatorEdgeStorageLike, 'get' | 'put'>,
    target: number
  ): Promise<number> => {
    const existing = await txn.get<number>(EDGE_CLAIM_RETENTION_KEY);
    previousRetention = existing;
    const next = Math.max(existing ?? 0, target);
    if (existing === undefined || next > existing) {
      await txn.put(EDGE_CLAIM_RETENTION_KEY, next);
      retentionAdvanced = true;
    }
    return next;
  };

  const { outcome, mutated, previousValue, nextExpiry } = await runAtomic<{
    outcome: EdgeShardClaimOutcome;
    mutated: boolean;
    previousValue?: unknown;
    nextExpiry: number;
  }>(storage, async (txn) => {
    if (req.kind === 'deletion_fence') {
      const existing = await txn.get<number>(req.key);
      if (existing === undefined) await txn.put(req.key, req.nowMs);
      return {
        outcome: { ok: true, created: existing === undefined },
        mutated: false,
        nextExpiry: await bumpTracked(txn, retAt),
      };
    }
    if (req.kind === 'finalize_admission') {
      return handleFinalizeAdmissionInTxn(txn, req, retAt, bumpTracked);
    }
    if (req.kind === 'unique_owner') {
      const rawExisting = await txn.get<
        string | { ownerId: string; provisionalExpiresAtMs?: number }
      >(req.key);
      const now = req.nowMs ?? Date.now();
      const existingOwner =
        typeof rawExisting === 'string'
          ? rawExisting
          : rawExisting &&
              (typeof rawExisting.provisionalExpiresAtMs !== 'number' ||
                now < rawExisting.provisionalExpiresAtMs)
            ? rawExisting.ownerId
            : undefined;
      if (existingOwner && existingOwner !== req.ownerId) {
        return {
          outcome: {
            ok: false,
            code: req.conflictCode,
            error: req.conflictMessage,
            status: 409,
          },
          mutated: false,
          nextExpiry: retAt,
        };
      }
      const created = !existingOwner;
      const valueToStore =
        typeof req.provisionalExpiresAtMs === 'number'
          ? {
              ownerId: req.ownerId,
              provisionalExpiresAtMs: req.provisionalExpiresAtMs,
            }
          : req.ownerId;
      const shouldWrite =
        created ||
        (typeof rawExisting === 'object' && typeof valueToStore === 'string');
      if (shouldWrite) {
        await txn.put(req.key, valueToStore);
      }
      return {
        outcome: { ok: true, created },
        mutated: shouldWrite,
        ...(shouldWrite && rawExisting !== undefined
          ? { previousValue: rawExisting }
          : {}),
        nextExpiry: await bumpTracked(txn, retAt),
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
          mutated: false,
          nextExpiry: retAt,
        };
      }
      await txn.put(req.key, req.nowMs);
      return {
        outcome: { ok: true, created: true },
        mutated: true,
        nextExpiry: await bumpTracked(txn, retAt),
      };
    }
    return handleCustomerAdmissionInTxn(txn, req, retAt, bumpTracked);
  });

  if (outcome.ok) {
    try {
      await ensureShardAlarmAt(storage, nextExpiry);
    } catch (alarmError) {
      if ((mutated && req.kind !== 'deletion_fence') || retentionAdvanced) {
        await runAtomic(storage, async (txn) => {
          if (mutated && req.kind !== 'deletion_fence') {
            const cur = await txn.get<unknown>(req.key);
            const curOwner =
              typeof cur === 'string'
                ? cur
                : (cur as { ownerId?: string } | undefined)?.ownerId;
            const prevReqId = (previousValue as StoredEdgeAdmission | undefined)
              ?.checkInRequestId;
            const curReqId = (cur as StoredEdgeAdmission | undefined)
              ?.checkInRequestId;
            const matches =
              (req.kind === 'unique_owner' && curOwner === req.ownerId) ||
              (req.kind === 'single_use' && cur === req.nowMs) ||
              (req.kind === 'finalize_admission' &&
                curReqId === req.checkInRequestId &&
                (cur as StoredEdgeAdmission | undefined)?.provisional ===
                  false) ||
              (req.kind === 'customer_admission' &&
                (curReqId === req.record.checkInRequestId ||
                  (prevReqId !== undefined && curReqId === prevReqId)));
            if (matches) {
              if (previousValue !== undefined) {
                await txn.put(req.key, previousValue);
              } else {
                await txn.delete(req.key);
              }
            }
          }
          if (retentionAdvanced) {
            const curRet = await txn.get<number>(EDGE_CLAIM_RETENTION_KEY);
            if (curRet === nextExpiry) {
              if (previousRetention === undefined) {
                await txn.delete(EDGE_CLAIM_RETENTION_KEY);
              } else {
                await txn.put(EDGE_CLAIM_RETENTION_KEY, previousRetention);
              }
            }
          }
        }).catch(() => undefined);
      }
      throw alarmError;
    }
  }
  return outcome;
}
