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
import { handleUniqueOwnerClaimInTxn } from './edge-shard-owner-claim';

export interface ProvisionalOwnerRecord {
  ownerId: string;
  provisionalExpiresAtMs?: number;
  checkInRequestId?: string;
  finalizedByAttemptId?: string;
  rollbackProvisional?: {
    ownerId: string;
    provisionalExpiresAtMs?: number;
    checkInRequestId?: string;
  };
}

export type EdgeShardClaimRequest =
  | {
      kind: 'unique_owner';
      key: string;
      ownerId: string;
      conflictCode: string;
      conflictMessage: string;
      retentionExpiresAtMs?: number;
      provisionalExpiresAtMs?: number;
      checkInRequestId?: string;
      requireProvisionalRequestId?: string;
      finalizeAttemptId?: string;
      expectedFinalizeAttemptId?: string;
      sealPermanent?: boolean;
      restoreProvisional?: ProvisionalOwnerRecord;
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
      kind: 'email_fence';
      key: string;
      customerKey?: string;
      normalizedEmailHash: string;
      retentionExpiresAtMs?: number;
    }
  | {
      kind: 'finalize_admission';
      key: string;
      checkInRequestId: string;
      admissionId?: string;
      deviceHash?: string;
      promotedEmailHashes?: string[];
      deletionFenceKey?: string;
      retentionExpiresAtMs: number;
    }
  | {
      kind: 'customer_admission';
      key: string;
      deletionFenceKey?: string;
      emailFenceKey?: string;
      clearEmailHash?: string;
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
      previousProvisional?: ProvisionalOwnerRecord;
      replacedProvisional?: {
        deviceHashes: string[];
        normalizedEmailHashes: string[];
        replacedRequestId?: string;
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

  const { outcome, mutated, previousValue, writtenValue, nextExpiry } =
    await runAtomic<{
      outcome: EdgeShardClaimOutcome;
      mutated: boolean;
      previousValue?: unknown;
      writtenValue?: unknown;
      nextExpiry: number;
    }>(storage, async (txn) => {
      const result = await (async () => {
        if (req.kind === 'deletion_fence') {
          const existing = await txn.get<number>(req.key);
          if (existing === undefined) await txn.put(req.key, req.nowMs);
          return {
            outcome: {
              ok: true as const,
              created: existing === undefined,
            },
            mutated: false,
            nextExpiry: await bumpTracked(txn, retAt),
          };
        }
        if (req.kind === 'email_fence') {
          if (req.customerKey) {
            const existing = await txn.get<StoredEdgeAdmission>(
              req.customerKey
            );
            if (existing?.deviceHash) {
              return {
                outcome: {
                  ok: false as const,
                  code: 'QUIZ_ADMISSION_CONFLICT',
                  error: 'Admission created concurrently during email reindex',
                  status: 409,
                },
                mutated: false,
                nextExpiry: retAt,
              };
            }
          }
          const prev = await txn.get<string>(req.key);
          await txn.put(req.key, req.normalizedEmailHash);
          return {
            outcome: { ok: true as const, created: prev === undefined },
            mutated: true,
            ...(prev !== undefined ? { previousValue: prev } : {}),
            nextExpiry: await bumpTracked(txn, retAt),
          };
        }
        if (req.kind === 'finalize_admission') {
          return handleFinalizeAdmissionInTxn(txn, req, retAt, bumpTracked);
        }
        if (req.kind === 'unique_owner') {
          return handleUniqueOwnerClaimInTxn(txn, req, retAt, bumpTracked);
        }
        if (req.kind === 'single_use') {
          if ((await txn.get<number>(req.key)) !== undefined) {
            return {
              outcome: {
                ok: false as const,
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
            outcome: { ok: true as const, created: true },
            mutated: true,
            nextExpiry: await bumpTracked(txn, retAt),
          };
        }
        return handleCustomerAdmissionInTxn(txn, req, retAt, bumpTracked);
      })();
      const wrote = result.mutated
        ? await txn.get<unknown>(req.key)
        : undefined;
      return { ...result, writtenValue: wrote };
    });

  if (outcome.ok) {
    try {
      await ensureShardAlarmAt(storage, nextExpiry);
    } catch (alarmError) {
      if ((mutated && req.kind !== 'deletion_fence') || retentionAdvanced) {
        await runAtomic(storage, async (txn) => {
          if (mutated && req.kind !== 'deletion_fence') {
            const cur = await txn.get<unknown>(req.key);
            if (JSON.stringify(cur) === JSON.stringify(writtenValue)) {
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
