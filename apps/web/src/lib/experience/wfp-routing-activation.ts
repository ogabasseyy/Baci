import type { SupabaseClient } from '@supabase/supabase-js';
import { invalidateEdgeStorefrontRoutingCacheForSlug } from '@/lib/proxy/edge-storefront-routing';
import {
  extractVerifiedReleaseIdentity,
  resolveVerifiedClaimedRoutes,
  type VerifiedWorkerRelease,
} from './verify-worker-release';
import { writeMerchantPreviewGrantIndex } from './wfp-preview-grant-index';
import {
  type PromotionRollbackSnapshotHandle,
  preparePromotionRollbackSnapshot,
} from './wfp-promotion-rollback-snapshot';

export {
  type PromotionRollbackSnapshotHandle,
  preparePromotionRollbackSnapshot,
  writeMerchantPreviewGrantIndex,
};

export function verifySignedBrokerRelease(
  rel: VerifiedWorkerRelease,
  routes?: readonly string[]
) {
  const claimedRoutes = resolveVerifiedClaimedRoutes(rel, routes);
  const identity = extractVerifiedReleaseIdentity(rel);
  if (!identity?.cspAllowlist)
    throw new Error('WFP_RELEASE_UNSIGNED_CSP_ALLOWLIST');
  return { claimedRoutes, identity, cspAllowlist: identity.cspAllowlist };
}

export async function syncBrokerEdgeServingState(options: {
  supabase: SupabaseClient;
  merchantId: string;
  merchantSlug: string;
  edgeEnabled: boolean;
  brokerAuditToken?: string;
  switchedAt?: string | null;
  clearSwitchedAt?: boolean;
  errorCode: string;
}): Promise<void> {
  const brokerToken =
    options.brokerAuditToken?.trim() ||
    process.env.WFP_BROKER_AUDIT_TOKEN?.trim() ||
    '';
  const res = await options.supabase.rpc('set_storefront_edge_serving_state', {
    p_merchant_id: options.merchantId,
    p_edge_enabled: options.edgeEnabled,
    p_broker_token: brokerToken,
    p_switched_at: options.switchedAt ?? null,
    ...(options.clearSwitchedAt ? { p_clear_switched_at: true } : {}),
  });
  if (res.error) throw new Error(options.errorCode);
  invalidateEdgeStorefrontRoutingCacheForSlug(options.merchantSlug);
}

export async function runDualPromotionRollback(
  rollbackR2: () => Promise<void>,
  shouldDisableDbState: () => boolean,
  disableDbState: () => Promise<void>,
  rollbackRoutes?: () => Promise<void>
): Promise<void> {
  const capture = async (fn?: () => Promise<void>) =>
    fn
      ? fn().then(
          () => undefined,
          (e: unknown) => e
        )
      : undefined;
  const r2Err = await capture(rollbackR2);
  const routeErr = await capture(rollbackRoutes);
  const dbErr = shouldDisableDbState()
    ? await capture(disableDbState)
    : undefined;
  const firstErr = r2Err ?? routeErr ?? dbErr;
  if (firstErr) throw firstErr;
}

export interface ActivatePromotedRoutingDescriptorsOptions {
  slugKey: string;
  effectiveDomain: string | null;
  effectiveDomains?: readonly string[];
  previousR2Domain: string | null;
  previousR2Domains?: readonly string[];
  pendingSupersededDomains?: readonly string[];
  descriptor: Record<string, unknown>;
  expectedSlugEtag?: string | null;
  onSlugEtagCommitted?: (etag: string | null) => void;
  writeJsonObject: (key: string, value: unknown) => Promise<void>;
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
}

export async function activatePromotedRoutingDescriptors(
  options: ActivatePromotedRoutingDescriptorsOptions
): Promise<string[]> {
  const targetDomains = Array.from(
    new Set(
      (
        options.effectiveDomains ??
        (options.effectiveDomain ? [options.effectiveDomain] : [])
      )
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean)
    )
  );
  const targetSet = new Set(targetDomains);
  const supersededDomains = Array.from(
    new Set(
      [
        ...(options.previousR2Domain ? [options.previousR2Domain] : []),
        ...(options.previousR2Domains ?? []),
        ...(options.pendingSupersededDomains ?? []),
      ]
        .map((d) => d.trim().toLowerCase())
        .filter((d) => Boolean(d) && !targetSet.has(d))
    )
  );
  if (supersededDomains.length > 0 && !options.deleteR2Object)
    throw new Error('WFP_DOMAIN_DESCRIPTOR_DELETE_UNAVAILABLE');

  const enc = new TextEncoder();
  const routingKeys: string[] = [];
  const wroteDomainKeys: string[] = [];
  const hasPriorDomainSnapshot = Boolean(options.getR2Object);
  const priorDomainBytesByKey = new Map<string, Uint8Array | null>();

  const writeSlugConditionally = async (
    payload: unknown,
    expectedEtag: string | null
  ): Promise<string | null> => {
    if (!options.putR2ObjectIfMatch) {
      await options.writeJsonObject(options.slugKey, payload);
      return (await options.getR2ObjectEtag?.(options.slugKey)) ?? null;
    }
    const ok = await options.putR2ObjectIfMatch(
      options.slugKey,
      enc.encode(JSON.stringify(payload)),
      'application/json; charset=utf-8',
      expectedEtag
    );
    if (!ok) throw new Error('WFP_PROMOTION_CONCURRENT_CONFLICT');
    const nextEtag = (await options.getR2ObjectEtag?.(options.slugKey)) ?? null;
    options.onSlugEtagCommitted?.(nextEtag);
    return nextEtag;
  };

  let committedSlugEtag: string | null = null;
  try {
    for (const dom of targetDomains) {
      const domainKey = `routing/domains/${dom}.json`;
      if (options.getR2Object) {
        priorDomainBytesByKey.set(
          domainKey,
          await options.getR2Object(domainKey)
        );
      }
      await options.writeJsonObject(domainKey, {
        ...options.descriptor,
        customDomain: dom,
        requiresSlugPointer: true,
      });
      wroteDomainKeys.push(domainKey);
      routingKeys.push(domainKey);
    }

    const baseSlug =
      targetDomains.length > 0
        ? { ...options.descriptor, activeDomains: targetDomains }
        : options.descriptor;
    const slugWithMarker =
      supersededDomains.length > 0
        ? { ...baseSlug, pendingSupersededDomains: supersededDomains }
        : baseSlug;
    committedSlugEtag = await writeSlugConditionally(
      slugWithMarker,
      options.expectedSlugEtag ?? null
    );
  } catch (writeErr) {
    if (hasPriorDomainSnapshot) {
      for (const domainKey of [...wroteDomainKeys].reverse()) {
        const priorBytes = priorDomainBytesByKey.get(domainKey) ?? null;
        try {
          if (priorBytes !== null) {
            await options.putR2Object(
              domainKey,
              priorBytes,
              'application/json; charset=utf-8'
            );
          } else if (options.deleteR2Object) {
            await options.deleteR2Object(domainKey);
          }
        } catch {
          // Preserve primary promotion failure for failure-audit path.
        }
      }
    }
    throw writeErr;
  }

  routingKeys.push(options.slugKey);
  if (supersededDomains.length > 0 && options.deleteR2Object) {
    for (const oldDom of supersededDomains) {
      await options.deleteR2Object(`routing/domains/${oldDom}.json`);
    }
    const cleanSlug =
      targetDomains.length > 0
        ? { ...options.descriptor, activeDomains: targetDomains }
        : options.descriptor;
    try {
      await writeSlugConditionally(cleanSlug, committedSlugEtag);
    } catch {
      // Deletion already succeeded; idempotent marker cleanup is non-fatal.
    }
  }
  return routingKeys;
}
