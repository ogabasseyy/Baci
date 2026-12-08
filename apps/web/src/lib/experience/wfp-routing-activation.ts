import type { SupabaseClient } from '@supabase/supabase-js';
import { invalidateEdgeStorefrontRoutingCacheForSlug } from '@/lib/proxy/edge-storefront-routing';
import {
  extractVerifiedReleaseIdentity,
  resolveVerifiedClaimedRoutes,
  type VerifiedWorkerRelease,
} from './verify-worker-release';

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
  let r2Err: unknown;
  let routeErr: unknown;
  let dbErr: unknown;
  try {
    await rollbackR2();
  } catch (err) {
    r2Err = err;
  }
  if (rollbackRoutes) {
    try {
      await rollbackRoutes();
    } catch (err) {
      routeErr = err;
    }
  }
  if (shouldDisableDbState()) {
    try {
      await disableDbState();
    } catch (err) {
      dbErr = err;
    }
  }
  const firstErr = r2Err ?? routeErr ?? dbErr;
  if (firstErr) throw firstErr;
}

export async function writeMerchantPreviewGrantIndex(options: {
  merchantId: string;
  merchantSlug: string;
  buildDigest: string;
  getR2Object: (key: string) => Promise<Uint8Array | null>;
  writeJsonObject: (key: string, value: unknown) => Promise<void>;
}): Promise<{ grantKey: string; priorGrantBytes: Uint8Array | null }> {
  const grantKey = `routing/previews/merchants/${options.merchantId.toLowerCase()}.json`;
  const priorGrantBytes = await options.getR2Object(grantKey);
  const existingDigests: string[] = [];
  if (priorGrantBytes) {
    try {
      const parsed = JSON.parse(new TextDecoder().decode(priorGrantBytes)) as {
        activeDigests?: unknown;
      };
      if (Array.isArray(parsed.activeDigests)) {
        for (const d of parsed.activeDigests) {
          if (typeof d === 'string' && /^[a-f0-9]{64}$/i.test(d)) {
            existingDigests.push(d.toLowerCase());
          }
        }
      }
    } catch {
      // Rebuild clean grant index below.
    }
  }
  const activeDigests = Array.from(
    new Set([options.buildDigest.toLowerCase(), ...existingDigests])
  ).slice(0, 32);
  await options.writeJsonObject(grantKey, {
    merchantId: options.merchantId,
    merchantSlug: options.merchantSlug,
    activeDigests,
  });
  return { grantKey, priorGrantBytes };
}

export async function preparePromotionRollbackSnapshot(options: {
  slugKey: string;
  effectiveDomains: readonly string[];
  previousR2Domain: string | null;
  previousR2Domains: readonly string[];
  pendingSupersededDomains: readonly string[];
  getR2Object?: (key: string) => Promise<Uint8Array | null>;
  putR2Object: (
    key: string,
    bytes: Uint8Array,
    contentType: string
  ) => Promise<void>;
  deleteR2Object?: (key: string) => Promise<void>;
}): Promise<() => Promise<void>> {
  const { getR2Object, putR2Object, deleteR2Object } = options;
  if (!getR2Object || !deleteR2Object) {
    throw new Error('WFP_DOMAIN_ROLLBACK_SNAPSHOT_REQUIRED');
  }
  const priorSnapshots = new Map<string, Uint8Array | null>();
  for (const dom of [
    ...options.effectiveDomains,
    ...(options.previousR2Domain ? [options.previousR2Domain] : []),
    ...options.previousR2Domains,
    ...options.pendingSupersededDomains,
  ]) {
    if (!dom) continue;
    const domKey = `routing/domains/${dom}.json`;
    if (!priorSnapshots.has(domKey)) {
      priorSnapshots.set(domKey, await getR2Object(domKey));
    }
  }
  priorSnapshots.set(options.slugKey, await getR2Object(options.slugKey));
  return async () => {
    let failedCount = 0;
    for (const [key, prior] of priorSnapshots) {
      try {
        if (prior !== null) {
          await putR2Object(key, prior, 'application/json; charset=utf-8');
        } else if (deleteR2Object) {
          await deleteR2Object(key);
        }
      } catch {
        failedCount++;
      }
    }
    if (failedCount > 0) {
      throw new Error('WFP_ROUTING_ROLLBACK_INCOMPLETE');
    }
  };
}

export interface ActivatePromotedRoutingDescriptorsOptions {
  slugKey: string;
  effectiveDomain: string | null;
  effectiveDomains?: readonly string[];
  previousR2Domain: string | null;
  previousR2Domains?: readonly string[];
  pendingSupersededDomains?: readonly string[];
  descriptor: Record<string, unknown>;
  writeJsonObject: (key: string, value: unknown) => Promise<void>;
  getR2Object?: (key: string) => Promise<Uint8Array | null>;
  putR2Object: (
    key: string,
    bytes: Uint8Array,
    contentType: string
  ) => Promise<void>;
  deleteR2Object?: (key: string) => Promise<void>;
}

/**
 * Writes every active custom-domain descriptor before the slug descriptor during promotion,
 * persists `pendingSupersededDomains` on `slugKey` BEFORE deleting superseded domains
 * so retries never lose track of failed cleanups, and restores/deletes written `domainKey`s
 * on slug-write failure only when a pre-write R2 snapshot proves their prior state.
 */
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
  if (supersededDomains.length > 0 && !options.deleteR2Object) {
    throw new Error('WFP_DOMAIN_DESCRIPTOR_DELETE_UNAVAILABLE');
  }

  const routingKeys: string[] = [];
  const wroteDomainKeys: string[] = [];
  const hasPriorDomainSnapshot = Boolean(options.getR2Object);
  const priorDomainBytesByKey = new Map<string, Uint8Array | null>();

  const rollbackWrittenDomains = async () => {
    if (!hasPriorDomainSnapshot) return;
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
  };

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

    const baseSlugDescriptor =
      targetDomains.length > 0
        ? { ...options.descriptor, activeDomains: targetDomains }
        : options.descriptor;
    const slugDescriptorWithCleanupMarker =
      supersededDomains.length > 0
        ? { ...baseSlugDescriptor, pendingSupersededDomains: supersededDomains }
        : baseSlugDescriptor;

    await options.writeJsonObject(
      options.slugKey,
      slugDescriptorWithCleanupMarker
    );
  } catch (writeErr) {
    await rollbackWrittenDomains();
    throw writeErr;
  }

  routingKeys.push(options.slugKey);
  if (supersededDomains.length > 0 && options.deleteR2Object) {
    for (const oldDom of supersededDomains) {
      await options.deleteR2Object(`routing/domains/${oldDom}.json`);
    }
    const cleanSlugDescriptor =
      targetDomains.length > 0
        ? { ...options.descriptor, activeDomains: targetDomains }
        : options.descriptor;
    try {
      await options.writeJsonObject(options.slugKey, cleanSlugDescriptor);
    } catch {
      // Deletion already succeeded; idempotent marker cleanup is non-fatal.
    }
  }
  return routingKeys;
}
