import {
  collectPreviewDigestKeysToRetire,
  inferR2SnapshotContentType,
} from './wfp-snapshot-content-type';

export { collectPreviewDigestKeysToRetire, inferR2SnapshotContentType };

export const WFP_UNPUBLISH_ROLLBACK_INCOMPLETE_PREFIX =
  'WFP_UNPUBLISH_ROLLBACK_INCOMPLETE:';

export function buildUnpublishRouteReconKey(
  merchantId: string,
  merchantSlug: string
): string {
  return `reconciliation/unpublish-routes/${merchantId.toLowerCase()}/${merchantSlug}.json`;
}

export async function readPendingRouteDetachDomains(
  merchantId: string,
  merchantSlug: string,
  getR2Object?: (key: string) => Promise<Uint8Array | null>
): Promise<{ hasMarker: boolean; domains: string[] }> {
  if (!getR2Object) return { hasMarker: false, domains: [] };
  const bytes = await getR2Object(
    buildUnpublishRouteReconKey(merchantId, merchantSlug)
  );
  if (!bytes) return { hasMarker: false, domains: [] };
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as {
      domainsToRetire?: unknown;
    };
    const domains = Array.isArray(parsed.domainsToRetire)
      ? parsed.domainsToRetire
          .filter((d): d is string => typeof d === 'string')
          .map((d) => d.trim().toLowerCase())
          .filter((d) => d.length > 0 && !d.includes('/'))
      : [];
    return { hasMarker: true, domains };
  } catch {
    return { hasMarker: true, domains: [] };
  }
}

export async function detachOrRecordUnpublishRoutes(options: {
  merchantId: string;
  merchantSlug: string;
  domainsToRetire: readonly string[];
  hadPendingMarker: boolean;
  detachFn: () => Promise<unknown>;
  putR2Object: (
    key: string,
    bytes: Uint8Array,
    contentType: string
  ) => Promise<void>;
  deleteR2Object: (key: string) => Promise<void>;
}): Promise<void> {
  const reconKey = buildUnpublishRouteReconKey(
    options.merchantId,
    options.merchantSlug
  );
  try {
    await options.detachFn();
  } catch (err) {
    await options
      .putR2Object(
        reconKey,
        new TextEncoder().encode(
          JSON.stringify({
            merchantId: options.merchantId,
            merchantSlug: options.merchantSlug,
            domainsToRetire: options.domainsToRetire,
            reason: err instanceof Error ? err.message : 'route_detach_failed',
            recordedAt: new Date().toISOString(),
          })
        ),
        'application/json; charset=utf-8'
      )
      .catch(() => undefined);
    throw err;
  }
  if (options.hadPendingMarker) {
    await options.deleteR2Object(reconKey).catch(() => undefined);
  }
}

export async function writeUnpublishReconciliationMarker(options: {
  merchantId: string;
  merchantSlug: string;
  reason: string;
  cause?: string;
  retiredKeys?: readonly string[];
  failedRestoreKeys?: readonly string[];
  putR2Object?: (
    key: string,
    bytes: Uint8Array,
    contentType: string
  ) => Promise<void>;
}): Promise<void> {
  if (!options.putR2Object) return;
  await options
    .putR2Object(
      `reconciliation/unpublish/${options.merchantId.toLowerCase()}/${options.merchantSlug}.json`,
      new TextEncoder().encode(
        JSON.stringify({
          merchantId: options.merchantId,
          merchantSlug: options.merchantSlug,
          reason: options.reason,
          ...(options.cause ? { cause: options.cause } : {}),
          ...(options.retiredKeys ? { retiredKeys: options.retiredKeys } : {}),
          ...(options.failedRestoreKeys
            ? { failedRestoreKeys: options.failedRestoreKeys }
            : {}),
          recordedAt: new Date().toISOString(),
        })
      ),
      'application/json; charset=utf-8'
    )
    .catch(() => undefined);
}

export async function recordAndRethrowEdgeStateRollbackError(options: {
  merchantId: string;
  merchantSlug: string;
  originalErr: unknown;
  rollbackErr: unknown;
  putR2Object?: (
    key: string,
    bytes: Uint8Array,
    contentType: string
  ) => Promise<void>;
}): Promise<never> {
  await writeUnpublishReconciliationMarker({
    merchantId: options.merchantId,
    merchantSlug: options.merchantSlug,
    reason: 'WFP_EDGE_STATE_ROLLBACK_FAILED',
    cause:
      options.originalErr instanceof Error
        ? options.originalErr.message
        : 'unknown',
    putR2Object: options.putR2Object,
  });
  throw new Error(
    options.rollbackErr instanceof Error
      ? options.rollbackErr.message
      : 'WFP_EDGE_STATE_ROLLBACK_FAILED',
    { cause: options.originalErr }
  );
}

export async function restoreRetiredSnapshotsOrRecord(options: {
  priorDeleted: readonly (
    | readonly [string, Uint8Array]
    | readonly [string, Uint8Array, string]
  )[];
  retiredKeys: readonly string[];
  merchantId: string;
  merchantSlug: string;
  reason: string;
  putR2Object?: (
    key: string,
    bytes: Uint8Array,
    contentType: string
  ) => Promise<void>;
}): Promise<void> {
  if (options.priorDeleted.length === 0) return;
  const failed: string[] = [];
  if (!options.putR2Object) {
    for (const [k] of [...options.priorDeleted].reverse()) failed.push(k);
  } else {
    for (const [k, b, ct] of [...options.priorDeleted].reverse()) {
      try {
        await options.putR2Object(
          k,
          b,
          inferR2SnapshotContentType(k, b, ct ?? null)
        );
      } catch {
        failed.push(k);
      }
    }
  }
  if (failed.length === 0) return;
  await writeUnpublishReconciliationMarker({
    merchantId: options.merchantId,
    merchantSlug: options.merchantSlug,
    reason: options.reason,
    retiredKeys: options.retiredKeys,
    failedRestoreKeys: failed,
    putR2Object: options.putR2Object,
  });
  throw new Error(
    `${WFP_UNPUBLISH_ROLLBACK_INCOMPLETE_PREFIX}${failed.join(',')}`,
    { cause: new Error(options.reason) }
  );
}
