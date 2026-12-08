import {
  parsePreviewGrantState,
  serializePreviewGrantPayload,
} from './wfp-preview-grant-index';
import type { WfpLifecycleBrokerDeps } from './wfp-routing-retirement';
import {
  buildVersionedPreviewHostLabel,
  collectPreviewDigestKeysToRetire,
} from './wfp-snapshot-content-type';

const MAX_REAP_CAS_ATTEMPTS = 5;

function isExpiredAt(
  digest: string,
  expiresAtByDigest: Readonly<Record<string, string>>,
  nowMs: number
): boolean {
  const raw = expiresAtByDigest[digest];
  if (!raw) return false;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) && nowMs > parsed;
}

/**
 * Reaps expired preview catalog snapshots (`previews/releases/<merchantId>/<digest>/*`),
 * host descriptors, and grant-index digests keyed off `previewExpiresAt`.
 *
 * Deletes expired R2 objects in retry-safe order (shards -> catalog.json ->
 * declared/bundle assets -> assets-manifest.json -> host descriptor) BEFORE
 * removing the digest from the grant index via version-consistent ETag CAS so
 * any mid-cleanup failure remains discoverable (including fallback `previewExpiresAt`
 * on the host descriptor) and retryable.
 */
export async function reapExpiredMerchantPreviewSnapshots(options: {
  merchantId: string;
  merchantSlug: string;
  nowMs?: number;
  getR2Object: (key: string) => Promise<Uint8Array | null>;
  getR2ObjectEtag: (key: string) => Promise<string | null> | string | null;
  putR2ObjectIfMatch: (
    key: string,
    bytes: Uint8Array,
    contentType: string,
    expectedEtag: string | null
  ) => Promise<boolean>;
  deleteR2Object: (key: string) => Promise<void>;
}): Promise<{ reapedDigests: string[]; deletedKeys: string[] }> {
  const normId = options.merchantId.toLowerCase();
  const grantKey = `routing/previews/merchants/${normId}.json`;
  const nowMs = options.nowMs ?? Date.now();
  const dec = new TextDecoder();

  const probeInitialBytes = await options.getR2Object(grantKey);
  if (probeInitialBytes === null) {
    return { reapedDigests: [], deletedKeys: [] };
  }
  const initialState = parsePreviewGrantState(probeInitialBytes);
  const discoveredExpiry: Record<string, string> = {
    ...initialState.expiresAtByDigest,
  };
  for (const d of initialState.digests) {
    if (discoveredExpiry[d]) continue;
    const hostKey = `routing/previews/hosts/${buildVersionedPreviewHostLabel(options.merchantSlug, d)}.json`;
    const hostBytes = await options.getR2Object(hostKey);
    if (!hostBytes) continue;
    try {
      const hp = JSON.parse(dec.decode(hostBytes)) as {
        previewExpiresAt?: unknown;
      };
      if (
        typeof hp.previewExpiresAt === 'string' &&
        Number.isFinite(Date.parse(hp.previewExpiresAt))
      ) {
        discoveredExpiry[d] = hp.previewExpiresAt;
      }
    } catch {
      // Ignore malformed host descriptor when probing fallback expiry.
    }
  }

  const candidateExpired = initialState.digests.filter((d) =>
    isExpiredAt(d, discoveredExpiry, nowMs)
  );
  if (candidateExpired.length === 0) {
    return { reapedDigests: [], deletedKeys: [] };
  }

  // 1. Delete all R2 artifacts for expired digests (host descriptor last so fallback expiry survives mid-delete retries) BEFORE removing grant-index discovery entries.
  const deletedKeys: string[] = [];
  for (const d of candidateExpired) {
    const hostKey = `routing/previews/hosts/${buildVersionedPreviewHostLabel(options.merchantSlug, d)}.json`;
    const releaseKeys = await collectPreviewDigestKeysToRetire(
      normId,
      d,
      options.getR2Object
    );
    for (const k of [...releaseKeys, hostKey]) {
      await options.deleteR2Object(k);
      deletedKeys.push(k);
    }
  }

  // 2. Remove the cleaned expired digests from the grant index using version-consistent ETag + body reads.
  const reapedSet = new Set(candidateExpired);
  for (let attempt = 0; attempt < MAX_REAP_CAS_ATTEMPTS; attempt++) {
    const etagBefore = await options.getR2ObjectEtag(grantKey);
    const curBytes = await options.getR2Object(grantKey);
    if (curBytes === null) {
      return { reapedDigests: candidateExpired, deletedKeys };
    }
    const etagAfter = await options.getR2ObjectEtag(grantKey);
    if (!etagBefore || etagBefore !== etagAfter) {
      continue;
    }
    const cur = parsePreviewGrantState(curBytes);
    const activeDigests = cur.digests.filter((d) => !reapedSet.has(d));
    if (activeDigests.length === cur.digests.length) {
      return { reapedDigests: candidateExpired, deletedKeys };
    }
    const mergedExpiry = { ...discoveredExpiry, ...cur.expiresAtByDigest };
    const ok = await options.putR2ObjectIfMatch(
      grantKey,
      serializePreviewGrantPayload(
        options.merchantId,
        options.merchantSlug,
        activeDigests,
        mergedExpiry
      ),
      'application/json; charset=utf-8',
      etagBefore
    );
    if (ok) {
      return { reapedDigests: candidateExpired, deletedKeys };
    }
  }
  throw new Error('WFP_PREVIEW_GRANT_CONFLICT');
}

export async function reapBrokerMerchantPreviews(
  deps: Pick<
    WfpLifecycleBrokerDeps,
    'getR2Object' | 'getR2ObjectEtag' | 'putR2ObjectIfMatch' | 'deleteR2Object'
  >,
  merchantId: string,
  merchantSlug: string,
  nowMs?: number
) {
  if (
    !deps.getR2Object ||
    !deps.getR2ObjectEtag ||
    !deps.putR2ObjectIfMatch ||
    !deps.deleteR2Object
  ) {
    throw new Error('WFP_PREVIEW_GRANT_CAS_REQUIRED');
  }
  return await reapExpiredMerchantPreviewSnapshots({
    merchantId,
    merchantSlug,
    nowMs,
    getR2Object: deps.getR2Object,
    getR2ObjectEtag: deps.getR2ObjectEtag,
    putR2ObjectIfMatch: deps.putR2ObjectIfMatch,
    deleteR2Object: deps.deleteR2Object,
  });
}

export async function reapBrokerMerchantPreviewsBestEffort(
  deps: Pick<
    WfpLifecycleBrokerDeps,
    'getR2Object' | 'getR2ObjectEtag' | 'putR2ObjectIfMatch' | 'deleteR2Object'
  >,
  merchantId: string,
  merchantSlug: string
): Promise<void> {
  await reapBrokerMerchantPreviews(deps, merchantId, merchantSlug).catch(
    (err: unknown) => {
      console.warn(
        JSON.stringify({
          event: 'wfp_preview_reap_failed',
          merchantId,
          error: err instanceof Error ? err.message : 'unknown_error',
        })
      );
    }
  );
}
