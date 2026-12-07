import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { invalidateEdgeStorefrontRoutingCacheForSlug } from '@/lib/proxy/edge-storefront-routing';
import { syncBrokerEdgeServingState } from './wfp-routing-activation';
import { resolveAndVerifyBrokerRoutingContext } from './wfp-routing-context';

export const DEFAULT_PREVIEW_TTL_MS = 24 * 60 * 60 * 1000;

export interface WfpTenantDescriptorPayload {
  merchantId: string;
  merchantSlug: string;
  mode?: 'composable' | 'full-code';
  scriptName: string;
  buildDigest: string;
  previousBuildDigest?: string | null;
  claimedRoutes: readonly string[];
  customDomain?: string | null;
  frameAncestorOrigins?: readonly string[];
  cspAllowlist?: {
    scriptOrigins: readonly string[];
    connectOrigins: readonly string[];
    imgOrigins: readonly string[];
  };
  edgeSwitchedAt?: string | null;
  previewExpiresAt?: string | null;
  requirePublishedState?: boolean;
}

export interface WfpLifecycleBrokerDeps {
  accountId: string;
  previewToken?: string;
  prodToken?: string;
  brokerAuditToken?: string;
  previewDomain?: string;
  isolatedStoreDomain?: string;
  fetchImpl?: typeof fetch;
  putR2Object: (
    key: string,
    bytes: Uint8Array,
    contentType: string
  ) => Promise<void>;
  getR2Object?: (key: string) => Promise<Uint8Array | null>;
  deleteR2Object?: (key: string) => Promise<void>;
}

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
  putR2Object?: (
    key: string,
    bytes: Uint8Array,
    contentType: string
  ) => Promise<void>;
  deleteR2Object: (key: string) => Promise<void>;
  insertAuditRow: (row: Record<string, unknown>) => PromiseLike<{
    error: unknown;
  }>;
}): Promise<{ retiredKeys: string[] }> {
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
        ...(brokerToken ? { brokerToken } : {}),
      },
      status,
      ...(errorMessage ? { error_message: errorMessage } : {}),
    });

  // Delete custom-domain and preview descriptors BEFORE slug descriptor so `slugKey` stays discoverable on retry.
  try {
    for (const dom of options.domainsToRetire) {
      await snapshotAndDelete(`routing/domains/${dom}.json`);
    }
    for (const previewKey of options.previewKeysToRetire ?? []) {
      await snapshotAndDelete(previewKey);
    }
    await snapshotAndDelete(options.slugKey);
  } catch {
    const failAudit = await writeUnpublishAudit(
      'failure',
      'R2 routing descriptor deletion failed during storefront unpublish'
    );
    if (failAudit.error) {
      throw new Error('WFP_UNPUBLISH_AND_AUDIT_FAILED');
    }
    throw new Error('WFP_UNPUBLISH_FAILED');
  }
  let auditInsert = await writeUnpublishAudit('success');
  if (auditInsert.error) {
    auditInsert = await writeUnpublishAudit('success');
  }
  if (auditInsert.error) {
    const failedRestoreKeys: string[] = [];
    if (options.putR2Object) {
      for (const [k, b] of [...priorDeleted].reverse()) {
        try {
          await options.putR2Object(k, b, 'application/json; charset=utf-8');
        } catch {
          failedRestoreKeys.push(k);
        }
      }
    }
    if (failedRestoreKeys.length > 0) {
      throw new Error(
        `WFP_UNPUBLISH_ROLLBACK_INCOMPLETE:${failedRestoreKeys.join(',')}`,
        { cause: new Error('WFP_AUDIT_LOG_WRITE_FAILED') }
      );
    }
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
  if (!deps.deleteR2Object || !deps.getR2Object) {
    throw new Error('WFP_DOMAIN_DESCRIPTOR_DELETE_UNAVAILABLE');
  }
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
  await syncBrokerEdgeServingState({
    supabase: input.supabase,
    merchantId: input.merchantId,
    merchantSlug: input.merchantSlug,
    edgeEnabled: false,
    brokerAuditToken: deps.brokerAuditToken,
    errorCode: 'WFP_EDGE_STATE_DEACTIVATION_FAILED',
  });
  let retired: { retiredKeys: string[] };
  try {
    retired = await retirePublishedRoutingDescriptors({
      slugKey,
      actorUserId: input.actorUserId,
      merchantId: input.merchantId,
      merchantSlug: input.merchantSlug,
      brokerAuditToken: deps.brokerAuditToken,
      domainsToRetire: Array.from(
        new Set([
          ...(ctx.previousR2Domain ? [ctx.previousR2Domain] : []),
          ...ctx.previousR2Domains,
          ...ctx.pendingSupersededDomains,
        ])
      ),
      previewKeysToRetire: await buildPreviewKeysToRetire(
        input.merchantId,
        input.merchantSlug,
        input.previewBuildDigests,
        deps.getR2Object
      ),
      getR2Object: deps.getR2Object,
      putR2Object: deps.putR2Object,
      deleteR2Object: deps.deleteR2Object,
      insertAuditRow: (row) => input.supabase.from('audit_logs').insert(row),
    });
  } catch (err) {
    if (
      ctx.wasEdgeEnabled &&
      err instanceof Error &&
      err.message === 'WFP_AUDIT_LOG_WRITE_FAILED'
    ) {
      await syncBrokerEdgeServingState({
        supabase: input.supabase,
        merchantId: input.merchantId,
        merchantSlug: input.merchantSlug,
        edgeEnabled: true,
        brokerAuditToken: deps.brokerAuditToken,
        switchedAt: ctx.effectiveSwitchedAt,
        errorCode: 'WFP_EDGE_STATE_ROLLBACK_FAILED',
      });
    }
    throw err;
  }
  invalidateEdgeStorefrontRoutingCacheForSlug(input.merchantSlug);
  return retired;
}
