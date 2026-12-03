import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import type { StoredEdgeAdmission } from './edge-admission-store';
import type {
  EdgeShardClaimOutcome,
  EdgeShardClaimRequest,
} from './edge-shard-claim';
import { collectEmailHashes } from './edge-shard-customer-claim';

type Txn = Pick<CoordinatorEdgeStorageLike, 'get' | 'put' | 'delete'>;

function failClaim(code: string, error: string, status: number, retAt: number) {
  return {
    outcome: { ok: false as const, code, error, status },
    mutated: false,
    nextExpiry: retAt,
  };
}

function conflict(code: string, error: string, retAt: number) {
  return failClaim(code, error, 409, retAt);
}

export async function handleFinalizeAdmissionInTxn(
  txn: Txn,
  req: Extract<EdgeShardClaimRequest, { kind: 'finalize_admission' }>,
  retAt: number,
  bumpRetention: (txn: Txn, retAt: number) => Promise<number>
): Promise<{
  outcome: EdgeShardClaimOutcome;
  mutated: boolean;
  previousValue?: unknown;
  nextExpiry: number;
}> {
  if (
    req.deletionFenceKey &&
    (await txn.get(req.deletionFenceKey)) !== undefined
  ) {
    return failClaim('QUIZ_CUSTOMER_DELETED', 'Account ineligible', 403, retAt);
  }
  const existing = await txn.get<StoredEdgeAdmission>(req.key);
  if (!existing) {
    return failClaim('QUIZ_ADMISSION_NOT_FOUND', 'No reservation', 404, retAt);
  }
  if (existing.releasing) {
    return conflict('QUIZ_ADMISSION_CONFLICT', 'Reservation releasing', retAt);
  }
  const staleEmails = new Set(existing.staleEmailHashes ?? []);
  const activeEmailHashes = collectEmailHashes(existing).filter(
    (h) => !staleEmails.has(h)
  );
  let promoted = false;
  if (existing.provisional) {
    if (existing.checkInRequestId !== req.checkInRequestId) {
      return conflict(
        'QUIZ_ADMISSION_CONFLICT',
        'Reservation superseded',
        retAt
      );
    }
    const nowMs = req.nowMs ?? Date.now();
    if (req.claimFinalizerLeaseMs && req.finalizeAttemptId) {
      if (
        existing.finalizingAttemptId &&
        existing.finalizingAttemptId !== req.finalizeAttemptId &&
        typeof existing.finalizingExpiresAtMs === 'number' &&
        nowMs < existing.finalizingExpiresAtMs
      ) {
        return conflict(
          'QUIZ_ADMISSION_CONFLICT',
          'Finalization active',
          retAt
        );
      }
      const nextGeneration = (existing.finalizingGeneration ?? 0) + 1;
      await txn.put(req.key, {
        ...existing,
        finalizingAttemptId: req.finalizeAttemptId,
        finalizingExpiresAtMs: nowMs + req.claimFinalizerLeaseMs,
        finalizingGeneration: nextGeneration,
      });
      return {
        outcome: {
          ok: true,
          admissionId: existing.admissionId,
          deviceHash: existing.deviceHash,
          normalizedEmailHashes: activeEmailHashes,
          finalizingGeneration: nextGeneration,
        },
        mutated: true,
        previousValue: existing,
        nextExpiry: await bumpRetention(txn, retAt),
      };
    }
    if (
      req.finalizeAttemptId &&
      existing.finalizingAttemptId &&
      existing.finalizingAttemptId !== req.finalizeAttemptId
    ) {
      return conflict('QUIZ_ADMISSION_CONFLICT', 'Finalizer superseded', retAt);
    }
    if (req.deviceHash && existing.deviceHash !== req.deviceHash) {
      return conflict(
        'QUIZ_ADMISSION_CONFLICT',
        'Reservation device changed',
        retAt
      );
    }
    if (req.promotedEmailHashes) {
      const promotedSet = new Set(req.promotedEmailHashes);
      if (activeEmailHashes.some((h) => !promotedSet.has(h))) {
        return conflict('QUIZ_ADMISSION_CONFLICT', 'Email set changed', retAt);
      }
    }
    await txn.put(req.key, {
      ...existing,
      admissionId: req.admissionId ?? existing.admissionId,
      provisional: false,
      provisionalExpiresAtMs: undefined,
      finalizingAttemptId: undefined,
      finalizingExpiresAtMs: undefined,
    });
    promoted = true;
  } else if (req.deviceHash && existing.deviceHash !== req.deviceHash) {
    return conflict(
      'QUIZ_DEVICE_BINDING_CONFLICT',
      'Committed admission is bound to another device',
      retAt
    );
  } else if (
    !req.deviceHash &&
    existing.checkInRequestId !== req.checkInRequestId &&
    (!req.admissionId || existing.admissionId !== req.admissionId)
  ) {
    return conflict(
      'QUIZ_ADMISSION_CONFLICT',
      'Committed admission does not match finalization request',
      retAt
    );
  }
  return {
    outcome: {
      ok: true,
      admissionId: existing.provisional
        ? (req.admissionId ?? existing.admissionId)
        : existing.admissionId,
      deviceHash: existing.deviceHash,
      normalizedEmailHashes: activeEmailHashes,
    },
    mutated: promoted,
    ...(promoted ? { previousValue: existing } : {}),
    nextExpiry: await bumpRetention(txn, retAt),
  };
}

export async function handleEmailFenceInTxn(
  txn: Txn,
  req: Extract<EdgeShardClaimRequest, { kind: 'email_fence' }>,
  retAt: number,
  bumpRetention: (txn: Txn, retAt: number) => Promise<number>
): Promise<{
  outcome: EdgeShardClaimOutcome;
  mutated: boolean;
  previousValue?: unknown;
  nextExpiry: number;
}> {
  type CommittedFence = {
    normalizedEmailHash: string;
    revisionId?: string;
    expiresAtMs?: number;
  };
  type FenceVal =
    | string
    | (CommittedFence & {
        pending?: boolean;
        previousCommitted?: CommittedFence;
      });
  const noop = {
    outcome: { ok: true as const, created: false },
    mutated: false,
    nextExpiry: retAt,
  };
  if (req.rollbackRevisionId) {
    await txn.put(`cancelled_ef_rev:${req.rollbackRevisionId}`, 1);
    if (req.cancelOnly) {
      return { ...noop, nextExpiry: await bumpRetention(txn, retAt) };
    }
    const cur = await txn.get<FenceVal>(req.key);
    if (typeof cur === 'object' && cur?.revisionId === req.rollbackRevisionId) {
      if (cur.previousCommitted) {
        await txn.put(req.key, { ...cur.previousCommitted, pending: false });
      } else {
        await txn.delete(req.key);
      }
      return {
        outcome: { ok: true, created: false },
        mutated: true,
        previousValue: cur,
        nextExpiry: await bumpRetention(txn, retAt),
      };
    }
    return { ...noop, nextExpiry: await bumpRetention(txn, retAt) };
  }
  const nowMs = req.nowMs ?? Date.now();
  if (
    req.deletionFenceKey &&
    (await txn.get(req.deletionFenceKey)) !== undefined
  ) {
    return failClaim('QUIZ_CUSTOMER_DELETED', 'Account ineligible', 403, retAt);
  }
  if (req.requireCustomerKey) {
    const existing = await txn.get<StoredEdgeAdmission>(req.requireCustomerKey);
    if (!existing?.deviceHash) {
      return failClaim('QUIZ_CUSTOMER_DELETED', 'Admission purged', 403, retAt);
    }
  }
  if (
    req.pending === true &&
    req.revisionId &&
    (await txn.get<number>(`cancelled_ef_rev:${req.revisionId}`)) !== undefined
  ) {
    return failClaim(
      'QUIZ_ADMISSION_CONFLICT',
      'Email update revision was already cancelled',
      409,
      retAt
    );
  }
  const prev = await txn.get<FenceVal>(req.key);
  if (
    req.pending === false &&
    req.revisionId &&
    typeof prev === 'object' &&
    prev?.revisionId &&
    prev.revisionId !== req.revisionId
  ) {
    return noop;
  }
  if (
    req.pending === true &&
    typeof prev === 'object' &&
    prev !== null &&
    prev.pending === true &&
    prev.revisionId &&
    prev.revisionId !== req.revisionId &&
    (typeof prev.expiresAtMs !== 'number' || nowMs < prev.expiresAtMs)
  ) {
    return failClaim(
      'QUIZ_ADMISSION_CONFLICT',
      'Concurrent email update already in progress',
      409,
      retAt
    );
  }
  if (req.customerKey) {
    const existing = await txn.get<StoredEdgeAdmission>(req.customerKey);
    if (existing?.deviceHash) {
      return failClaim(
        'QUIZ_ADMISSION_CONFLICT',
        'Admission created concurrently during email reindex',
        409,
        retAt
      );
    }
  }
  const previousCommitted: CommittedFence | undefined =
    req.pending === true
      ? typeof prev === 'string'
        ? { normalizedEmailHash: prev }
        : prev &&
            prev.pending !== true &&
            (typeof prev.expiresAtMs !== 'number' || nowMs < prev.expiresAtMs)
          ? {
              normalizedEmailHash: prev.normalizedEmailHash,
              ...(prev.revisionId ? { revisionId: prev.revisionId } : {}),
              ...(typeof prev.expiresAtMs === 'number'
                ? { expiresAtMs: prev.expiresAtMs }
                : {}),
            }
          : prev?.previousCommitted
      : undefined;
  const nextVal: FenceVal = req.revisionId
    ? {
        normalizedEmailHash: req.normalizedEmailHash,
        revisionId: req.revisionId,
        ...(typeof req.pending === 'boolean' ? { pending: req.pending } : {}),
        ...(typeof req.expiresAtMs === 'number'
          ? { expiresAtMs: req.expiresAtMs }
          : {}),
        ...(previousCommitted ? { previousCommitted } : {}),
      }
    : req.normalizedEmailHash;
  await txn.put(req.key, nextVal);
  return {
    outcome: { ok: true, created: prev === undefined },
    mutated: true,
    ...(prev !== undefined ? { previousValue: prev } : {}),
    nextExpiry: await bumpRetention(txn, retAt),
  };
}
