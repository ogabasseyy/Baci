const SLUG_TOMBSTONE_BYTES = new TextEncoder().encode(
  JSON.stringify({ tombstone: true })
);

export interface PromotionRollbackSnapshotHandle {
  initialSlugEtag: string | null;
  markSlugOwned: (etag: string | null) => void;
  shouldCompensateOwnedEffects: () => boolean;
  rollback: () => Promise<void>;
}

export async function preparePromotionRollbackSnapshot(options: {
  slugKey: string;
  effectiveDomains: readonly string[];
  previousR2Domain: string | null;
  previousR2Domains: readonly string[];
  pendingSupersededDomains: readonly string[];
  getR2Object?: (key: string) => Promise<Uint8Array | null>;
  getR2ObjectEtag?: (key: string) => Promise<string | null> | string | null;
  putR2Object: (
    key: string,
    bytes: Uint8Array,
    contentType: string
  ) => Promise<void>;
  putR2ObjectIfMatch?: (
    key: string,
    bytes: Uint8Array,
    contentType: string,
    expectedEtag: string | null
  ) => Promise<boolean>;
  deleteR2Object?: (key: string) => Promise<void>;
}): Promise<PromotionRollbackSnapshotHandle> {
  const { getR2Object, putR2Object, deleteR2Object } = options;
  if (!getR2Object || !deleteR2Object) {
    throw new Error('WFP_DOMAIN_ROLLBACK_SNAPSHOT_REQUIRED');
  }
  const priorDomains = new Map<string, Uint8Array | null>();
  for (const dom of [
    ...options.effectiveDomains,
    ...(options.previousR2Domain ? [options.previousR2Domain] : []),
    ...options.previousR2Domains,
    ...options.pendingSupersededDomains,
  ]) {
    if (!dom) continue;
    const domKey = `routing/domains/${dom}.json`;
    if (!priorDomains.has(domKey)) {
      priorDomains.set(domKey, await getR2Object(domKey));
    }
  }
  const priorSlug = await getR2Object(options.slugKey);
  const initialSlugEtag =
    priorSlug === null
      ? null
      : ((await options.getR2ObjectEtag?.(options.slugKey)) ?? null);
  if (priorSlug !== null && options.getR2ObjectEtag && !initialSlugEtag) {
    throw new Error('WFP_R2_MISSING_ETAG');
  }

  let ownedSlugEtag: string | null | undefined;
  let slugWasSuperseded = false;

  return {
    initialSlugEtag,
    markSlugOwned: (etag) => {
      ownedSlugEtag = etag;
    },
    shouldCompensateOwnedEffects: () =>
      ownedSlugEtag !== undefined && !slugWasSuperseded,
    rollback: async () => {
      if (ownedSlugEtag === undefined) return;
      let failedCount = 0;
      let slugRolledBack = false;
      try {
        if (options.putR2ObjectIfMatch && ownedSlugEtag !== null) {
          const restoreBytes = priorSlug ?? SLUG_TOMBSTONE_BYTES;
          const ok = await options.putR2ObjectIfMatch(
            options.slugKey,
            restoreBytes,
            'application/json; charset=utf-8',
            ownedSlugEtag
          );
          if (!ok) {
            slugWasSuperseded = true;
            return;
          }
        } else if (priorSlug !== null) {
          await putR2Object(
            options.slugKey,
            priorSlug,
            'application/json; charset=utf-8'
          );
        } else {
          await deleteR2Object(options.slugKey);
        }
        slugRolledBack = true;
      } catch {
        failedCount++;
      }
      if (slugRolledBack) {
        for (const [key, prior] of priorDomains) {
          try {
            if (prior !== null) {
              await putR2Object(key, prior, 'application/json; charset=utf-8');
            } else {
              await deleteR2Object(key);
            }
          } catch {
            failedCount++;
          }
        }
      }
      if (failedCount > 0) throw new Error('WFP_ROUTING_ROLLBACK_INCOMPLETE');
    },
  };
}
