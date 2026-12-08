import type { SupabaseClient } from '@supabase/supabase-js';
import { invalidateEdgeStorefrontRoutingCacheForSlug } from '@/lib/proxy/edge-storefront-routing';
import {
  assertCustomDomainRouteTokenReady,
  detachRetiredCustomDomainRoutes,
  type WfpLifecycleBrokerDeps,
  type WfpTenantDescriptorPayload,
} from './wfp-custom-domain-routes';
import { withDistributedMerchantR2Lease } from './wfp-distributed-merchant-lease';
import {
  insertWorkerAuditIdempotently,
  probeCommittedWorkerAuditAttempt,
} from './wfp-release-assets';
import { syncBrokerEdgeServingState } from './wfp-routing-activation';
import { resolveAndVerifyBrokerRoutingContext } from './wfp-routing-context';
import {
  buildPreviewKeysToRetire,
  buildVersionedPreviewHostLabel,
  inferR2SnapshotContentType,
} from './wfp-snapshot-content-type';
import {
  detachOrRecordUnpublishRoutes,
  readPendingRouteDetachDomains,
  recordAndRethrowEdgeStateRollbackError,
  restoreRetiredSnapshotsOrRecord,
  WFP_UNPUBLISH_ROLLBACK_INCOMPLETE_PREFIX,
} from './wfp-unpublish-rollback';
import { createBrokerUnpublishAuditWriter } from './wfp-worker-audit-log';

export {
  buildPreviewKeysToRetire,
  buildVersionedPreviewHostLabel,
  type WfpLifecycleBrokerDeps,
  type WfpTenantDescriptorPayload,
};
export const DEFAULT_PREVIEW_TTL_MS = 24 * 60 * 60 * 1000;

export async function retirePublishedRoutingDescriptors(options: {
  slugKey: string;
  actorUserId: string;
  merchantId: string;
  merchantSlug: string;
  brokerAuditToken?: string;
  domainsToRetire: readonly string[];
  previewKeysToRetire?: readonly string[];
  previewContentTypes?: ReadonlyMap<string, string>;
  getR2Object?: (key: string) => Promise<Uint8Array | null>;
  getR2ObjectContentType?: (
    key: string
  ) => Promise<string | null> | string | null;
  putR2Object?: (k: string, b: Uint8Array, ct: string) => Promise<void>;
  deleteR2Object: (key: string) => Promise<void>;
  insertAuditRow: (
    row: Record<string, unknown>
  ) => PromiseLike<{ error: unknown }>;
  hasCommittedAuditAttempt?: (attemptId: string) => Promise<boolean>;
}): Promise<{ retiredKeys: string[] }> {
  const auditAttemptId = crypto.randomUUID();
  const retiredKeys: string[] = [];
  const priorDeleted: [string, Uint8Array, string][] = [];
  const snapshotAndDelete = async (key: string) => {
    if (options.getR2Object) {
      const prior = await options.getR2Object(key);
      if (prior !== null) {
        const metaCt =
          (await options.getR2ObjectContentType?.(key)) ??
          options.previewContentTypes?.get(key) ??
          null;
        priorDeleted.push([
          key,
          prior,
          inferR2SnapshotContentType(key, prior, metaCt),
        ]);
      }
    }
    await options.deleteR2Object(key);
    retiredKeys.push(key);
  };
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
  const runUnpublish = async (): Promise<{ retiredKeys: string[] }> => {
    const getR2 = deps.getR2Object;
    const delR2 = deps.deleteR2Object;
    if (!getR2 || !delR2)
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
    const pendingRouteDetach = await readPendingRouteDetachDomains(
      input.merchantId,
      input.merchantSlug,
      deps.getR2Object
    );
    const domainsToRetire = Array.from(
      new Set([
        ...(ctx.previousR2Domain ? [ctx.previousR2Domain] : []),
        ...ctx.previousR2Domains,
        ...ctx.pendingSupersededDomains,
        ...ctx.effectiveDomains,
        ...pendingRouteDetach.domains,
      ])
    );
    if (
      deps.saasZoneId?.trim() ||
      process.env.CLOUDFLARE_SAAS_ZONE_ID?.trim()
    ) {
      assertCustomDomainRouteTokenReady({
        saasZoneId: deps.saasZoneId,
        cloudflareRouteToken: deps.cloudflareRouteToken,
        prodToken: deps.prodToken,
        previewToken: deps.previewToken,
        domains: domainsToRetire,
      });
    }
    const previewContentTypes = new Map<string, string>();
    const previewKeysToRetire = await buildPreviewKeysToRetire(
      input.merchantId,
      input.merchantSlug,
      input.previewBuildDigests,
      deps.getR2Object,
      previewContentTypes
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
        previewContentTypes,
        getR2Object: getR2,
        getR2ObjectContentType: deps.getR2ObjectContentType,
        putR2Object: deps.putR2Object,
        deleteR2Object: delR2,
        insertAuditRow: createBrokerUnpublishAuditWriter({
          supabase: input.supabase,
          merchantId: input.merchantId,
          merchantSlug: input.merchantSlug,
          brokerAuditToken: deps.brokerAuditToken,
        }),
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
    await detachOrRecordUnpublishRoutes({
      merchantId: input.merchantId,
      merchantSlug: input.merchantSlug,
      domainsToRetire,
      hadPendingMarker: pendingRouteDetach.hasMarker,
      detachFn: () =>
        detachRetiredCustomDomainRoutes({
          saasZoneId: deps.saasZoneId,
          apiToken: deps.cloudflareRouteToken,
          fetchImpl: deps.fetchImpl,
          domainsToRetire,
        }),
      putR2Object: deps.putR2Object,
      deleteR2Object: delR2,
    });
    invalidateEdgeStorefrontRoutingCacheForSlug(input.merchantSlug);
    return retired;
  };
  if (deps.putR2ObjectIfMatch && deps.getR2ObjectEtag) {
    return await withDistributedMerchantR2Lease({
      merchantId: input.merchantId,
      getR2Object: deps.getR2Object,
      getR2ObjectEtag: deps.getR2ObjectEtag,
      putR2ObjectIfMatch: deps.putR2ObjectIfMatch,
      deleteR2Object: deps.deleteR2Object,
      fn: runUnpublish,
    });
  }
  return await runUnpublish();
}
