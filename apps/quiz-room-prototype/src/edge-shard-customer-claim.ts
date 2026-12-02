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

function fail(code: string, error: string, status: number, retAt: number) {
  return {
    outcome: { ok: false as const, code, error, status },
    createdNew: false,
    nextExpiry: retAt,
  };
}

export async function handleFinalizeAdmissionInTxn(
  txn: Txn,
  req: Extract<EdgeShardClaimRequest, { kind: 'finalize_admission' }>,
  retAt: number,
  bumpRetention: (txn: Txn, retAt: number) => Promise<number>
): Promise<{
  outcome: EdgeShardClaimOutcome;
  createdNew: boolean;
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
  const existing = await txn.get<StoredEdgeAdmission>(req.key);
  if (!existing) {
    return fail(
      'QUIZ_ADMISSION_NOT_FOUND',
      'No admission reservation found to finalize',
      404,
      retAt
    );
  }
  if (existing.releasing) {
    return fail(
      'QUIZ_ADMISSION_CONFLICT',
      'Provisional reservation is currently being released',
      409,
      retAt
    );
  }
  if (existing.provisional) {
    if (existing.checkInRequestId !== req.checkInRequestId) {
      return fail(
        'QUIZ_ADMISSION_CONFLICT',
        'Provisional reservation was superseded by another request',
        409,
        retAt
      );
    }
    await txn.put(req.key, {
      ...existing,
      admissionId: req.admissionId ?? existing.admissionId,
      provisional: false,
      provisionalExpiresAtMs: undefined,
    });
  } else if (req.deviceHash && existing.deviceHash !== req.deviceHash) {
    return fail(
      'QUIZ_DEVICE_BINDING_CONFLICT',
      'Committed admission is bound to another device',
      409,
      retAt
    );
  } else if (
    !req.deviceHash &&
    existing.checkInRequestId !== req.checkInRequestId &&
    (!req.admissionId || existing.admissionId !== req.admissionId)
  ) {
    return fail(
      'QUIZ_ADMISSION_CONFLICT',
      'Committed admission does not match finalization request',
      409,
      retAt
    );
  }
  const staleEmails = new Set(existing.staleEmailHashes ?? []);
  const activeEmailHashes = collectEmailHashes(existing).filter(
    (h) => !staleEmails.has(h)
  );
  return {
    outcome: {
      ok: true,
      admissionId: existing.provisional
        ? (req.admissionId ?? existing.admissionId)
        : existing.admissionId,
      deviceHash: existing.deviceHash,
      normalizedEmailHashes: activeEmailHashes,
    },
    createdNew: false,
    nextExpiry: await bumpRetention(txn, retAt),
  };
}

function pendingCleanupFrom(
  existing: StoredEdgeAdmission,
  currentEmailHash?: string
): { deviceHashes: string[]; normalizedEmailHashes: string[] } | undefined {
  const deviceHashes = (existing.staleDeviceHashes ?? []).filter(
    (d) => d && d !== existing.deviceHash
  );
  const normalizedEmailHashes = (existing.staleEmailHashes ?? []).filter(
    (h) => h && h !== currentEmailHash
  );
  return deviceHashes.length > 0 || normalizedEmailHashes.length > 0
    ? { deviceHashes, normalizedEmailHashes }
    : undefined;
}

export async function handleCustomerAdmissionInTxn(
  txn: Txn,
  req: Extract<EdgeShardClaimRequest, { kind: 'customer_admission' }>,
  retAt: number,
  bumpRetention: (txn: Txn, retAt: number) => Promise<number>
): Promise<{
  outcome: EdgeShardClaimOutcome;
  createdNew: boolean;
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

  const existing = await txn.get<StoredEdgeAdmission>(req.key);
  if (existing?.releasing) {
    return fail(
      'QUIZ_ADMISSION_IN_PROGRESS',
      'Previous reservation is being released; please retry shortly',
      409,
      retAt
    );
  }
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
        const pending = pendingCleanupFrom(
          existing,
          req.record.normalizedEmailHash
        );
        return {
          outcome: {
            ok: true,
            admissionId: existing.admissionId,
            reused: true,
            ...(pending ? { replacedProvisional: pending } : {}),
          },
          createdNew: false,
          nextExpiry: await bumpRetention(txn, retAt),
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
    const curEmail = req.record.normalizedEmailHash;
    const prevStaleEmails = existing.staleEmailHashes ?? [];
    const reactivatedStale =
      Boolean(curEmail) && prevStaleEmails.includes(curEmail ?? '');
    if (curEmail && (!tracked.includes(curEmail) || reactivatedStale)) {
      if (!tracked.includes(curEmail)) tracked.push(curEmail);
      const nextStale = reactivatedStale
        ? prevStaleEmails.filter((h) => h !== curEmail)
        : prevStaleEmails;
      await txn.put(req.key, {
        ...existing,
        normalizedEmailHashes: tracked,
        staleEmailHashes: nextStale.length > 0 ? nextStale : undefined,
      });
    }
    const pending = pendingCleanupFrom(
      existing,
      req.record.normalizedEmailHash
    );
    return {
      outcome: {
        ok: true,
        admissionId: existing.admissionId,
        reused: true,
        ...(pending ? { replacedProvisional: pending } : {}),
      },
      createdNew: false,
      nextExpiry: await bumpRetention(txn, retAt),
    };
  }

  const staleDevices =
    existing && existingExpiredProvisional
      ? Array.from(
          new Set([
            ...(existing.staleDeviceHashes ?? []),
            ...(existing.deviceHash !== req.record.deviceHash
              ? [existing.deviceHash]
              : []),
          ])
        )
      : [];
  const staleEmails =
    existing && existingExpiredProvisional
      ? Array.from(
          new Set([
            ...(existing.staleEmailHashes ?? []),
            ...collectEmailHashes(existing).filter(
              (h) => h !== req.record.normalizedEmailHash
            ),
          ])
        )
      : [];
  const mergedEmails =
    existing && existingExpiredProvisional
      ? Array.from(
          new Set([
            ...collectEmailHashes(existing),
            ...collectEmailHashes(req.record),
          ])
        )
      : [];
  const recordToStore: StoredEdgeAdmission =
    existing && existingExpiredProvisional
      ? {
          ...req.record,
          ...(staleDevices.length > 0
            ? { staleDeviceHashes: staleDevices }
            : {}),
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
      ...(existing && existingExpiredProvisional
        ? {
            replacedProvisional: {
              deviceHashes: staleDevices,
              normalizedEmailHashes: staleEmails,
            },
          }
        : {}),
    },
    createdNew: true,
    ...(existing && existingExpiredProvisional
      ? { previousValue: existing }
      : {}),
    nextExpiry: await bumpRetention(txn, retAt),
  };
}
