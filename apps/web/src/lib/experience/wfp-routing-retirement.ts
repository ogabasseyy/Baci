import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { invalidateEdgeStorefrontRoutingCacheForSlug } from '@/lib/proxy/edge-storefront-routing';
import {
  detachRetiredCustomDomainRoutes,
  type WfpLifecycleBrokerDeps,
  type WfpTenantDescriptorPayload,
} from './wfp-custom-domain-routes';
import {
  insertWorkerAuditIdempotently,
  probeCommittedWorkerAuditAttempt,
} from './wfp-release-assets';
import { syncBrokerEdgeServingState } from './wfp-routing-activation';
import { resolveAndVerifyBrokerRoutingContext } from './wfp-routing-context';
import {
  recordAndRethrowEdgeStateRollbackError,
  restoreRetiredSnapshotsOrRecord,
  WFP_UNPUBLISH_ROLLBACK_INCOMPLETE_PREFIX,
} from './wfp-unpublish-rollback';

export type { WfpLifecycleBrokerDeps, WfpTenantDescriptorPayload };
export const DEFAULT_PREVIEW_TTL_MS = 24 * 60 * 60 * 1000;

export function buildVersionedPreviewHostLabel(
  merchantSlug: string,
  buildDigest: string
): string {
  const prefix = buildDigest.slice(0, 12).toLowerCase();
  if (merchantSlug.length <= 49) return `${merchantSlug}--${prefix}`;
  const slugHash = createHash('sha256')
    .update(merchantSlug)
    .digest('hex')
    .slice(0, 8);
  const head = merchantSlug.slice(0, 39).replace(/-+$/, '') || 'store';
  return `${head}-${slugHash}--${prefix}`;
}

export async function buildPreviewKeysToRetire(
  merchantId: string,
  merchantSlug: string,
  previewBuildDigests?: readonly string[],
  getR2Object?: (key: string) => Promise<Uint8Array | null>
): Promise<string[]> {
  const normId = merchantId.toLowerCase();
  const dec = new TextDecoder();
  const grantKey = `routing/previews/merchants/${normId}.json`;
  const digestSet = new Set<string>();
  const addDigest = (raw: unknown) => {
    if (typeof raw === 'string' && /^[a-f0-9]{64}$/i.test(raw))
      digestSet.add(raw.toLowerCase());
  };
  for (const raw of previewBuildDigests ?? []) addDigest(raw);
  let hasGrantIndex = false;
  if (getR2Object) {
    const grantBytes = await getR2Object(grantKey);
    if (grantBytes) {
      hasGrantIndex = true;
      try {
        const parsed = JSON.parse(dec.decode(grantBytes)) as {
          activeDigests?: unknown;
        };
        if (Array.isArray(parsed.activeDigests))
          for (const d of parsed.activeDigests) addDigest(d);
      } catch {
        // Still retire grantKey below even if index JSON was corrupt.
      }
    }
  }
  const keys: string[] = [];
  for (const clean of digestSet) {
    const label = buildVersionedPreviewHostLabel(merchantSlug, clean);
    const base = `releases/${normId}/previews/${clean}`;
    const catalogKey = `${base}/catalog.json`;
    keys.push(`routing/previews/hosts/${label}.json`);
    if (getR2Object) {
      const catBytes = await getR2Object(catalogKey);
      if (catBytes) {
        try {
          const parsed = JSON.parse(dec.decode(catBytes)) as {
            shardCount?: unknown;
          };
          if (
            typeof parsed.shardCount === 'number' &&
            Number.isInteger(parsed.shardCount) &&
            parsed.shardCount > 0 &&
            parsed.shardCount <= 512
          ) {
            for (let i = 0; i < parsed.shardCount; i++) {
              keys.push(`${base}/shards/shard-${i}.json`);
            }
          }
        } catch {
          // Proceed to delete catalog.json even if manifest JSON was malformed.
        }
      }
    }
    keys.push(catalogKey);
  }
  if (hasGrantIndex) keys.push(grantKey);
  return keys;
}

export async function retirePublishedRoutingDescriptors(options: {
  slugKey: string;
  actorUserId: string;
  merchantId: string;
  merchantSlug: string;
  brokerAuditToken?: string;
  domainsToRetire: readonly string[];
  previewKeysToRetire?: readonly string[];
  getR2Object?: (key: string) => Promise<Uint8Array | null>;
  putR2Object?: (k: string, b: Uint8Array, ct: string) => Promise<void>;
  deleteR2Object: (key: string) => Promise<void>;
  insertAuditRow: (
    row: Record<string, unknown>
  ) => PromiseLike<{ error: unknown }>;
  hasCommittedAuditAttempt?: (attemptId: string) => Promise<boolean>;
}): Promise<{ retiredKeys: string[] }> {
  const auditAttemptId = crypto.randomUUID();
  const retiredKeys: string[] = [];
  const priorDeleted: [string, Uint8Array][] = [];
  const snapshotAndDelete = async (key: string) => {
    if (options.getR2Object) {
      const prior = await options.getR2Object(key);
      if (prior !== null) priorDeleted.push([key, prior]);
    }
    await options.deleteR2Object(key);
    retiredKeys.push(key);
  };
  const brokerToken =
    options.brokerAuditToken?.trim() ||
    process.env.WFP_BROKER_AUDIT_TOKEN?.trim() ||
    '';
  const writeUnpublishAudit = (
    status: 'success' | 'failure',
    errorMessage?: string
  ) =>
    options.insertAuditRow({
      user_id: options.actorUserId,
      merchant_id: options.merchantId,
      action: 'storefront_worker_unpublish',
      resource_type: 'storefront_worker',
      resource_id: options.merchantSlug,
      changes: {
        retiredKeys,
        merchantSlug: options.merchantSlug,
        ...(status === 'success' ? { auditAttemptId } : {}),
        ...(brokerToken ? { brokerToken } : {}),
      },
      status,
      ...(errorMessage ? { error_message: errorMessage } : {}),
    });

  try {
    for (const dom of options.domainsToRetire)
      await snapshotAndDelete(`routing/domains/${dom}.json`);
    for (const previewKey of options.previewKeysToRetire ?? [])
      await snapshotAndDelete(previewKey);
    await snapshotAndDelete(options.slugKey);
  } catch {
    const failAudit = await writeUnpublishAudit(
      'failure',
      'R2 routing descriptor deletion failed during storefront unpublish'
    );
    const reason = failAudit.error
      ? 'WFP_UNPUBLISH_AND_AUDIT_FAILED'
      : 'WFP_UNPUBLISH_FAILED';
    await restoreRetiredSnapshotsOrRecord({
      priorDeleted,
      retiredKeys,
      merchantId: options.merchantId,
      merchantSlug: options.merchantSlug,
      reason,
      putR2Object: options.putR2Object,
    });
    throw new Error(reason);
  }
  const auditInsert = await insertWorkerAuditIdempotently({
    insertFn: () => writeUnpublishAudit('success'),
    hasCommittedAttempt: options.hasCommittedAuditAttempt
      ? () =>
          options.hasCommittedAuditAttempt?.(auditAttemptId) ??
          Promise.resolve(false)
      : undefined,
  });
  if (auditInsert.error) {
    await restoreRetiredSnapshotsOrRecord({
      priorDeleted,
      retiredKeys,
      merchantId: options.merchantId,
      merchantSlug: options.merchantSlug,
      reason: 'WFP_AUDIT_LOG_WRITE_FAILED',
      putR2Object: options.putR2Object,
    });
    throw new Error('WFP_AUDIT_LOG_WRITE_FAILED');
  }
  return { retiredKeys };
}

export async function executeBrokerUnpublish(
  deps: WfpLifecycleBrokerDeps,
  input: {
    actorUserId: string;
    merchantId: string;
    merchantSlug: string;
    previewBuildDigests?: readonly string[];
    supabase: SupabaseClient;
  }
): Promise<{ retiredKeys: string[] }> {
  if (!deps.deleteR2Object || !deps.getR2Object)
    throw new Error('WFP_DOMAIN_DESCRIPTOR_DELETE_UNAVAILABLE');
  const slugKey = `routing/slugs/${input.merchantSlug}.json`;
  const ctx = await resolveAndVerifyBrokerRoutingContext({
    slugKey,
    actorUserId: input.actorUserId,
    merchantId: input.merchantId,
    merchantSlug: input.merchantSlug,
    requestedDomain: undefined,
    requestedSwitchedAt: undefined,
    getR2Object: deps.getR2Object,
    supabase: input.supabase,
  });
  const domainsToRetire = Array.from(
    new Set([
      ...(ctx.previousR2Domain ? [ctx.previousR2Domain] : []),
      ...ctx.previousR2Domains,
      ...ctx.pendingSupersededDomains,
    ])
  );
  const previewKeysToRetire = await buildPreviewKeysToRetire(
    input.merchantId,
    input.merchantSlug,
    input.previewBuildDigests,
    deps.getR2Object
  );
  const setEdgeState = (edgeEnabled: boolean, errorCode: string) =>
    syncBrokerEdgeServingState({
      supabase: input.supabase,
      merchantId: input.merchantId,
      merchantSlug: input.merchantSlug,
      edgeEnabled,
      brokerAuditToken: deps.brokerAuditToken,
      ...(edgeEnabled ? { switchedAt: ctx.effectiveSwitchedAt } : {}),
      errorCode,
    });
  await setEdgeState(false, 'WFP_EDGE_STATE_DEACTIVATION_FAILED');
  let retired: { retiredKeys: string[] };
  try {
    retired = await retirePublishedRoutingDescriptors({
      slugKey,
      actorUserId: input.actorUserId,
      merchantId: input.merchantId,
      merchantSlug: input.merchantSlug,
      brokerAuditToken: deps.brokerAuditToken,
      domainsToRetire,
      previewKeysToRetire,
      getR2Object: deps.getR2Object,
      putR2Object: deps.putR2Object,
      deleteR2Object: deps.deleteR2Object,
      insertAuditRow: (row) => input.supabase.from('audit_logs').insert(row),
      hasCommittedAuditAttempt: (attemptId) =>
        probeCommittedWorkerAuditAttempt(
          input.supabase.from('audit_logs'),
          input.merchantId,
          attemptId
        ),
    });
  } catch (err) {
    if (
      ctx.wasEdgeEnabled &&
      !(
        err instanceof Error &&
        err.message.startsWith(WFP_UNPUBLISH_ROLLBACK_INCOMPLETE_PREFIX)
      )
    ) {
      try {
        await setEdgeState(true, 'WFP_EDGE_STATE_ROLLBACK_FAILED');
      } catch (reErr) {
        return recordAndRethrowEdgeStateRollbackError({
          merchantId: input.merchantId,
          merchantSlug: input.merchantSlug,
          originalErr: err,
          rollbackErr: reErr,
          putR2Object: deps.putR2Object,
        });
      }
    }
    throw err;
  }
  await detachRetiredCustomDomainRoutes({
    saasZoneId: deps.saasZoneId,
    apiToken: deps.cloudflareRouteToken ?? deps.prodToken,
    fetchImpl: deps.fetchImpl,
    domainsToRetire,
  });
  invalidateEdgeStorefrontRoutingCacheForSlug(input.merchantSlug);
  return retired;
}
