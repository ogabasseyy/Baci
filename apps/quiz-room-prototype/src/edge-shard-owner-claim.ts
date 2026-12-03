import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import type { StoredEdgeAdmission } from './edge-admission-store';
import type {
  EdgeShardClaimOutcome,
  EdgeShardClaimRequest,
  ProvisionalOwnerRecord,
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
        'Provisional reservation was superseded',
        retAt
      );
    }
    if (req.deviceHash && existing.deviceHash !== req.deviceHash) {
      return conflict(
        'QUIZ_ADMISSION_CONFLICT',
        'Reservation device changed during finalization',
        retAt
      );
    }
    if (req.promotedEmailHashes) {
      const promotedSet = new Set(req.promotedEmailHashes);
      if (activeEmailHashes.some((h) => !promotedSet.has(h))) {
        return conflict(
          'QUIZ_ADMISSION_CONFLICT',
          'Reservation email set changed during finalization',
          retAt
        );
      }
    }
    await txn.put(req.key, {
      ...existing,
      admissionId: req.admissionId ?? existing.admissionId,
      provisional: false,
      provisionalExpiresAtMs: undefined,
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

export async function handleUniqueOwnerClaimInTxn(
  txn: Txn,
  req: Extract<EdgeShardClaimRequest, { kind: 'unique_owner' }>,
  retAt: number,
  bumpRetention: (txn: Txn, retAt: number) => Promise<number>
): Promise<{
  outcome: EdgeShardClaimOutcome;
  mutated: boolean;
  previousValue?: unknown;
  nextExpiry: number;
}> {
  const rawExisting = await txn.get<string | ProvisionalOwnerRecord>(req.key);

  if (req.sealPermanent) {
    if (rawExisting === req.ownerId) {
      return {
        outcome: { ok: true, created: false },
        mutated: false,
        nextExpiry: await bumpRetention(txn, retAt),
      };
    }
    const canSealObj =
      typeof rawExisting === 'object' &&
      rawExisting !== null &&
      rawExisting.ownerId === req.ownerId &&
      (typeof rawExisting.provisionalExpiresAtMs !== 'number' ||
        !rawExisting.checkInRequestId ||
        rawExisting.checkInRequestId === req.requireProvisionalRequestId);
    if (canSealObj) {
      await txn.put(req.key, req.ownerId);
      return {
        outcome: { ok: true, created: false },
        mutated: true,
        previousValue: rawExisting,
        nextExpiry: await bumpRetention(txn, retAt),
      };
    }
    return conflict(
      'QUIZ_ADMISSION_CONFLICT',
      'Dependent owner claim could not be sealed permanently',
      retAt
    );
  }

  if (req.restoreProvisional) {
    const canRestoreFenced =
      req.expectedFinalizeAttemptId !== undefined
        ? typeof rawExisting === 'object' &&
          rawExisting !== null &&
          rawExisting.ownerId === req.ownerId &&
          typeof rawExisting.provisionalExpiresAtMs !== 'number' &&
          rawExisting.finalizedByAttemptId === req.expectedFinalizeAttemptId
        : rawExisting === req.ownerId;
    if (canRestoreFenced) {
      await txn.put(req.key, req.restoreProvisional);
      return {
        outcome: { ok: true, created: false },
        mutated: true,
        previousValue: rawExisting,
        nextExpiry: await bumpRetention(txn, retAt),
      };
    }
    return {
      outcome: { ok: true, created: false },
      mutated: false,
      nextExpiry: retAt,
    };
  }

  if (req.requireProvisionalRequestId !== undefined) {
    if (rawExisting === undefined) {
      return conflict(
        'QUIZ_ADMISSION_CONFLICT',
        'Provisional owner claim was already released or purged',
        retAt
      );
    }
    const existingOwner =
      typeof rawExisting === 'string' ? rawExisting : rawExisting.ownerId;
    if (existingOwner !== req.ownerId) {
      return conflict(req.conflictCode, req.conflictMessage, retAt);
    }
    // Already sealed as irreversible permanent bare string: never retag or attach rollback provenance.
    if (typeof rawExisting === 'string') {
      return {
        outcome: { ok: true, created: false },
        mutated: false,
        nextExpiry: await bumpRetention(txn, retAt),
      };
    }
    const isProvisionalObj =
      typeof rawExisting.provisionalExpiresAtMs === 'number';
    if (
      isProvisionalObj &&
      rawExisting.checkInRequestId &&
      rawExisting.checkInRequestId !== req.requireProvisionalRequestId
    ) {
      return conflict(
        'QUIZ_ADMISSION_CONFLICT',
        'Provisional owner claim was superseded by another request',
        retAt
      );
    }
    const rollbackProvisional = isProvisionalObj
      ? {
          ownerId: rawExisting.ownerId,
          provisionalExpiresAtMs: rawExisting.provisionalExpiresAtMs,
          ...(rawExisting.checkInRequestId
            ? { checkInRequestId: rawExisting.checkInRequestId }
            : {}),
        }
      : rawExisting.rollbackProvisional;
    const promotedValue: string | ProvisionalOwnerRecord = req.finalizeAttemptId
      ? {
          ownerId: req.ownerId,
          finalizedByAttemptId: req.finalizeAttemptId,
          ...(rollbackProvisional ? { rollbackProvisional } : {}),
        }
      : req.ownerId;
    if (isProvisionalObj || req.finalizeAttemptId) {
      await txn.put(req.key, promotedValue);
    }
    return {
      outcome: {
        ok: true,
        created: false,
        ...(rollbackProvisional
          ? { previousProvisional: rollbackProvisional }
          : {}),
      },
      mutated: Boolean(isProvisionalObj || req.finalizeAttemptId),
      ...(isProvisionalObj || req.finalizeAttemptId
        ? { previousValue: rawExisting }
        : {}),
      nextExpiry: await bumpRetention(txn, retAt),
    };
  }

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
    return conflict(req.conflictCode, req.conflictMessage, retAt);
  }
  const created = !existingOwner;
  const valueToStore: string | ProvisionalOwnerRecord =
    typeof req.provisionalExpiresAtMs === 'number'
      ? {
          ownerId: req.ownerId,
          provisionalExpiresAtMs: req.provisionalExpiresAtMs,
          ...(req.checkInRequestId
            ? { checkInRequestId: req.checkInRequestId }
            : {}),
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
    nextExpiry: await bumpRetention(txn, retAt),
  };
}
