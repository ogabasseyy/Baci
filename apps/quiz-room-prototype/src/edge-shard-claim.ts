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
      kind: 'finalize_admission';
      key: string;
      checkInRequestId: string;
      admissionId: string;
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

function collectEmailHashes(record: StoredEdgeAdmission): string[] {
  const set = new Set<string>(record.normalizedEmailHashes ?? []);
  if (record.normalizedEmailHash) set.add(record.normalizedEmailHash);
  return Array.from(set).filter(Boolean);
}

function fail(
  code: string,
  error: string,
  status: number,
  retAt: number
): { outcome: EdgeShardClaimOutcome; createdNew: false; nextExpiry: number } {
  return {
    outcome: { ok: false, code, error, status },
    createdNew: false,
    nextExpiry: retAt,
  };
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
      const existing = await txn.get<StoredEdgeAdmission>(req.key);
      if (!existing) {
        return fail(
          'QUIZ_ADMISSION_NOT_FOUND',
          'No admission reservation found to finalize',
          404,
          retAt
        );
      }
      if (
        existing.provisional &&
        existing.checkInRequestId === req.checkInRequestId
      ) {
        await txn.put(req.key, {
          ...existing,
          admissionId: req.admissionId,
          provisional: false,
          provisionalExpiresAtMs: undefined,
        });
      }
      return {
        outcome: {
          ok: true,
          admissionId: existing.provisional
            ? req.admissionId
            : existing.admissionId,
          deviceHash: existing.deviceHash,
          normalizedEmailHashes: collectEmailHashes(existing),
        },
        createdNew: false,
        nextExpiry: await bumpRetentionInTxn(txn, retAt),
      };
    }

    if (req.kind === 'unique_owner') {
      const existingOwner = await txn.get<string>(req.key);
      if (existingOwner && existingOwner !== req.ownerId) {
        return fail(req.conflictCode, req.conflictMessage, 409, retAt);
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
        return fail(req.conflictCode, req.conflictMessage, 403, retAt);
      }
      await txn.put(req.key, req.nowMs);
      return {
        outcome: { ok: true, created: true },
        createdNew: true,
        nextExpiry: await bumpRetentionInTxn(txn, retAt),
      };
    }

    if (
      req.deletionFenceKey &&
      (await txn.get<number>(req.deletionFenceKey)) !== undefined
    ) {
      return fail(
        'QUIZ_CUSTOMER_DELETED',
        'Account is no longer eligible for this quiz',
        403,
        retAt
      );
    }

    const existing = await txn.get<StoredEdgeAdmission>(req.key);
    const existingExpiredProvisional =
      existing?.provisional === true &&
      typeof existing.provisionalExpiresAtMs === 'number' &&
      req.record.admittedAtMs >= existing.provisionalExpiresAtMs;

    if (existing && !existingExpiredProvisional) {
      if (existing.provisional) {
        if (
          req.record.provisional &&
          existing.checkInRequestId === req.record.checkInRequestId
        ) {
          return {
            outcome: {
              ok: true,
              admissionId: existing.admissionId,
              reused: true,
            },
            createdNew: false,
            nextExpiry: await bumpRetentionInTxn(txn, retAt),
          };
        }
        return fail(
          'QUIZ_ADMISSION_IN_PROGRESS',
          'Check-in is already in progress; please retry shortly',
          409,
          retAt
        );
      }
      if (existing.deviceHash !== req.record.deviceHash) {
        return fail(
          'QUIZ_DEVICE_BINDING_CONFLICT',
          'This account is already checked in on another device',
          409,
          retAt
        );
      }
      const tracked = collectEmailHashes(existing);
      if (
        req.record.normalizedEmailHash &&
        !tracked.includes(req.record.normalizedEmailHash)
      ) {
        tracked.push(req.record.normalizedEmailHash);
        await txn.put(req.key, { ...existing, normalizedEmailHashes: tracked });
      }
      return {
        outcome: { ok: true, admissionId: existing.admissionId, reused: true },
        createdNew: false,
        nextExpiry: await bumpRetentionInTxn(txn, retAt),
      };
    }

    await txn.put(req.key, req.record);
    return {
      outcome: {
        ok: true,
        admissionId: req.record.admissionId,
        reused: false,
        ...(existing && existingExpiredProvisional
          ? {
              replacedProvisional: {
                deviceHash: existing.deviceHash,
                normalizedEmailHashes: collectEmailHashes(existing),
              },
            }
          : {}),
      },
      createdNew: true,
      nextExpiry: await bumpRetentionInTxn(txn, retAt),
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
