import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import type {
  EdgeShardClaimOutcome,
  EdgeShardClaimRequest,
  ProvisionalOwnerRecord,
} from './edge-shard-claim';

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

export { handleFinalizeAdmissionInTxn } from './edge-shard-finalize-claim';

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
          rawExisting.finalizedByAttemptId === req.expectedFinalizeAttemptId &&
          (req.expectedFinalizeGeneration === undefined ||
            rawExisting.finalizedByGeneration ===
              req.expectedFinalizeGeneration)
        : rawExisting === req.ownerId;
    if (canRestoreFenced) {
      const restoredVal =
        typeof rawExisting === 'object' &&
        rawExisting !== null &&
        rawExisting.rollbackProvisional
          ? rawExisting.rollbackProvisional
          : req.restoreProvisional;
      await txn.put(req.key, restoredVal);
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
    if (
      typeof req.finalizeGeneration === 'number' &&
      typeof rawExisting.finalizedByGeneration === 'number' &&
      req.finalizeGeneration < rawExisting.finalizedByGeneration
    ) {
      return conflict(
        'QUIZ_ADMISSION_CONFLICT',
        'Finalizer generation was superseded by a newer leader',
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
          ...(typeof req.finalizeGeneration === 'number'
            ? { finalizedByGeneration: req.finalizeGeneration }
            : {}),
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
  if (
    existingOwner === req.ownerId &&
    typeof rawExisting === 'object' &&
    rawExisting !== null &&
    typeof rawExisting.provisionalExpiresAtMs === 'number' &&
    req.checkInRequestId &&
    rawExisting.checkInRequestId &&
    rawExisting.checkInRequestId !== req.checkInRequestId &&
    !rawExisting.checkInRequestId.startsWith('email-reindex:')
  ) {
    return conflict(
      'QUIZ_ADMISSION_IN_PROGRESS',
      'Another check-in reservation for this player is already in progress',
      retAt
    );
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
  const extendingSameProvisional =
    !created &&
    typeof rawExisting === 'object' &&
    rawExisting !== null &&
    typeof rawExisting.provisionalExpiresAtMs === 'number' &&
    typeof req.provisionalExpiresAtMs === 'number' &&
    req.provisionalExpiresAtMs > rawExisting.provisionalExpiresAtMs &&
    rawExisting.checkInRequestId === req.checkInRequestId;
  const shouldWrite =
    created ||
    extendingSameProvisional ||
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
