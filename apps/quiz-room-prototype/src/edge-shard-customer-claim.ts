import type { CoordinatorEdgeStorageLike } from './coordinator-edge-internal';
import type { StoredEdgeAdmission } from './edge-admission-store';
import type {
  EdgeShardClaimOutcome,
  EdgeShardClaimRequest,
} from './edge-shard-claim';

type Txn = Pick<CoordinatorEdgeStorageLike, 'get' | 'put' | 'delete'>;

export function collectEmailHashes(record: StoredEdgeAdmission): string[] {
  const set = new Set<string>(record.normalizedEmailHashes ?? []);
  if (record.normalizedEmailHash) set.add(record.normalizedEmailHash);
  return Array.from(set).filter(Boolean);
}

export {
  handleEmailFenceInTxn,
  handleFinalizeAdmissionInTxn,
} from './edge-shard-finalize-claim';

function fail(code: string, error: string, status: number, retAt: number) {
  return {
    outcome: { ok: false as const, code, error, status },
    mutated: false,
    nextExpiry: retAt,
  };
}

async function mergeEmailIntoExisting(
  txn: Txn,
  key: string,
  existing: StoredEdgeAdmission,
  curEmail?: string,
  clearEmailHash?: string,
  stageEmailHash?: string
): Promise<{ mutated: boolean; updated: StoredEdgeAdmission }> {
  const tracked = collectEmailHashes(existing);
  const prevStaleEmails = existing.staleEmailHashes ?? [];
  let nextStale = [...prevStaleEmails];
  let changed = false;

  if (stageEmailHash) {
    const wasActive =
      tracked.includes(stageEmailHash) && !nextStale.includes(stageEmailHash);
    if (!tracked.includes(stageEmailHash)) {
      tracked.push(stageEmailHash);
      changed = true;
    }
    if (!wasActive && !nextStale.includes(stageEmailHash)) {
      nextStale.push(stageEmailHash);
      changed = true;
    }
  }
  if (clearEmailHash && !nextStale.includes(clearEmailHash)) {
    nextStale.push(clearEmailHash);
    changed = true;
  }
  if (curEmail) {
    const reactivatedStale = nextStale.includes(curEmail);
    if (!tracked.includes(curEmail)) {
      tracked.push(curEmail);
      changed = true;
    }
    if (reactivatedStale) {
      nextStale = nextStale.filter((h) => h !== curEmail);
      changed = true;
    }
  }
  if (!changed) return { mutated: false, updated: existing };
  const updated: StoredEdgeAdmission = {
    ...existing,
    ...(clearEmailHash && existing.normalizedEmailHash === clearEmailHash
      ? { normalizedEmailHash: undefined }
      : {}),
    normalizedEmailHashes: tracked,
    staleEmailHashes: nextStale.length > 0 ? nextStale : undefined,
  };
  await txn.put(key, updated);
  return { mutated: true, updated };
}

function pendingCleanupFrom(
  existing: StoredEdgeAdmission,
  currentEmailHash?: string
):
  | {
      deviceHashes: string[];
      normalizedEmailHashes: string[];
      replacedRequestId?: string;
    }
  | undefined {
  const deviceHashes = (existing.staleDeviceHashes ?? []).filter(
    (d) => d && d !== existing.deviceHash
  );
  const normalizedEmailHashes = (existing.staleEmailHashes ?? []).filter(
    (h) => h && h !== currentEmailHash
  );
  return deviceHashes.length > 0 || normalizedEmailHashes.length > 0
    ? {
        deviceHashes,
        normalizedEmailHashes,
        replacedRequestId: existing.checkInRequestId,
      }
    : undefined;
}

export async function handleCustomerAdmissionInTxn(
  txn: Txn,
  req: Extract<EdgeShardClaimRequest, { kind: 'customer_admission' }>,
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
    (await txn.get<number>(req.deletionFenceKey)) !== undefined
  ) {
    return fail(
      'QUIZ_CUSTOMER_DELETED',
      'Account is no longer eligible for this quiz',
      403,
      retAt
    );
  }
  if (req.emailFenceKey) {
    const fence = await txn.get<
      | string
      | {
          normalizedEmailHash: string;
          revisionId?: string;
          expiresAtMs?: number;
        }
    >(req.emailFenceKey);
    const fencedEmail =
      typeof fence === 'string'
        ? fence
        : fence &&
            (typeof fence.expiresAtMs !== 'number' ||
              req.record.admittedAtMs < fence.expiresAtMs)
          ? fence.normalizedEmailHash
          : undefined;
    if (
      fencedEmail !== undefined &&
      (req.record.normalizedEmailHash ?? '') !== fencedEmail
    ) {
      return fail(
        'QUIZ_EMAIL_CHANGED',
        'Customer email was updated; retry check-in with updated profile',
        409,
        retAt
      );
    }
  }

  if (
    req.record.provisional === true &&
    (await txn.get<number>(
      `cancelled_chk_req:${req.record.checkInRequestId}`
    )) !== undefined
  ) {
    return fail(
      'QUIZ_ADMISSION_CONFLICT',
      'Check-in reservation was already cancelled; please retry',
      409,
      retAt
    );
  }
  const existing = await txn.get<StoredEdgeAdmission>(req.key);
  const existingExpiredProvisional =
    existing?.provisional === true &&
    typeof existing.provisionalExpiresAtMs === 'number' &&
    req.record.admittedAtMs >= existing.provisionalExpiresAtMs;
  if (existing?.releasing && !existingExpiredProvisional) {
    return fail(
      'QUIZ_ADMISSION_IN_PROGRESS',
      'Previous reservation is being released; please retry shortly',
      409,
      retAt
    );
  }

  if (existing && !existingExpiredProvisional) {
    if (
      existing.provisional &&
      (!req.record.provisional ||
        existing.checkInRequestId !== req.record.checkInRequestId)
    ) {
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
    const { mutated: emailMutated, updated } = await mergeEmailIntoExisting(
      txn,
      req.key,
      existing,
      req.record.normalizedEmailHash,
      req.clearEmailHash,
      req.stageEmailHash
    );
    let extendedProvisional = false;
    if (
      updated.provisional &&
      typeof req.record.provisionalExpiresAtMs === 'number' &&
      (typeof updated.provisionalExpiresAtMs !== 'number' ||
        req.record.provisionalExpiresAtMs > updated.provisionalExpiresAtMs)
    ) {
      await txn.put(req.key, {
        ...updated,
        provisionalExpiresAtMs: req.record.provisionalExpiresAtMs,
      });
      extendedProvisional = true;
    }
    const mutated = emailMutated || extendedProvisional;
    const pending = pendingCleanupFrom(updated, req.record.normalizedEmailHash);
    return {
      outcome: {
        ok: true,
        admissionId: existing.admissionId,
        reused: true,
        ...(pending ? { replacedProvisional: pending } : {}),
      },
      mutated,
      ...(mutated ? { previousValue: existing } : {}),
      nextExpiry: await bumpRetention(txn, retAt),
    };
  }

  const replacing = existing && existingExpiredProvisional ? existing : null;
  const staleDevices = replacing
    ? [
        ...new Set([
          ...(replacing.staleDeviceHashes ?? []),
          replacing.deviceHash,
        ]),
      ].filter((d) => d && d !== req.record.deviceHash)
    : [];
  const staleEmails = replacing
    ? [
        ...new Set([
          ...(replacing.staleEmailHashes ?? []),
          ...collectEmailHashes(replacing),
        ]),
      ].filter((h) => h && h !== req.record.normalizedEmailHash)
    : [];
  const mergedEmails = replacing
    ? [
        ...new Set([
          ...collectEmailHashes(replacing),
          ...collectEmailHashes(req.record),
        ]),
      ]
    : [];
  const recordToStore: StoredEdgeAdmission = replacing
    ? {
        ...req.record,
        ...(staleDevices.length > 0 ? { staleDeviceHashes: staleDevices } : {}),
        ...(staleEmails.length > 0 ? { staleEmailHashes: staleEmails } : {}),
        ...(mergedEmails.length > 0
          ? { normalizedEmailHashes: mergedEmails }
          : {}),
      }
    : req.record;
  await txn.put(req.key, recordToStore);
  return {
    outcome: {
      ok: true,
      admissionId: req.record.admissionId,
      reused: false,
      ...(replacing
        ? {
            replacedProvisional: {
              deviceHashes: staleDevices,
              normalizedEmailHashes: staleEmails,
              replacedRequestId: replacing.checkInRequestId,
            },
          }
        : {}),
    },
    mutated: true,
    ...(replacing ? { previousValue: replacing } : {}),
    nextExpiry: await bumpRetention(txn, retAt),
  };
}
