import { revalidateTag } from 'next/cache';
import { NextResponse } from 'next/server';
import { readCloudflareSaasConfig } from '@/lib/cloudflare-saas';
import { hasValidCronSecret } from '@/lib/cron-secret-auth';
import { createDomainLifecycleWriter } from '@/lib/domain-lifecycle-writer';
import {
  reconcileDeletingBinding,
  reconcileProvisioningBinding,
} from '@/lib/domain-saas-orchestrator';
import { triggerDomainEdgeConfigSync } from '@/lib/edge-config-sync';
import { getStorefrontPublicationResponseCacheTag } from '@/lib/proxy/public-cache-policy';
import { buildStorefrontMerchantLookupTags } from '@/lib/tenant-cache-tags';
import { purgeVercelStorefrontPublicationCache } from '@/lib/vercel-storefront-publication-cache';

export const maxDuration = 60;
const BATCH_LIMIT = 10;
const LEASE_SECONDS = 30;

/**
 * GET /api/cron/reconcile-domain-bindings
 * Claims due `provisioning`, `deleting`, and `deleting_reconciling` bindings
 * under the restricted `baci_domain_lifecycle_writer` role and reconciles
 * provider state without requiring any merchant browser session or retry.
 */
export async function GET(request: Request): Promise<NextResponse> {
  if (!hasValidCronSecret(request.headers, process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const cfConfig = readCloudflareSaasConfig();
  const writer = createDomainLifecycleWriter();
  if (!cfConfig || !writer) {
    return NextResponse.json({
      claimed: 0,
      reconciled: 0,
      released: 0,
      failed: 0,
      disabled: true,
    });
  }

  const startedAt = Date.now();
  const MAX_RUN_MS = 40_000;
  let claimed = 0;
  let reconciled = 0;
  let released = 0;
  let failed = 0;

  // Claim one due binding at a time right before processing it so later rows
  // never sit idle while their 30-second lease expires behind earlier slow calls.
  while (claimed < BATCH_LIMIT && Date.now() - startedAt < MAX_RUN_MS) {
    let nextBatch: Awaited<ReturnType<typeof writer.claimDueBindings>>;
    try {
      nextBatch = await writer.claimDueBindings(1, LEASE_SECONDS);
    } catch (error) {
      console.error('[reconcile-domain-bindings] Claim failed:', error);
      if (claimed === 0) {
        return NextResponse.json(
          { error: 'Failed to claim due domain bindings' },
          { status: 500 }
        );
      }
      break;
    }

    const binding = nextBatch[0];
    if (!binding) break;
    claimed += 1;

    try {
      if (binding.lifecycle_state === 'provisioning') {
        await reconcileProvisioningBinding(binding, { cfConfig, writer });
        reconciled += 1;
      } else if (
        binding.lifecycle_state === 'verifying_routing' &&
        binding.current_operation_id
      ) {
        // Recover interrupted verifying_routing probes whose lease expired
        await writer.withdrawVerifyingRouting(
          binding.domain_id,
          binding.current_operation_id
        );
        const lookupTags = buildStorefrontMerchantLookupTags(binding.hostname);
        const publicationTag = getStorefrontPublicationResponseCacheTag(
          '/',
          binding.hostname
        );
        const purgeTags = publicationTag
          ? [...lookupTags, publicationTag]
          : lookupTags;
        for (const tag of lookupTags) {
          revalidateTag(tag, { expire: 0 });
        }
        await purgeVercelStorefrontPublicationCache(purgeTags, {
          mode: 'delete',
        }).catch(() => undefined);
        reconciled += 1;
      } else if (
        binding.lifecycle_state === 'deleting' ||
        binding.lifecycle_state === 'deleting_reconciling'
      ) {
        const outcome = await reconcileDeletingBinding(binding, {
          cfConfig,
          writer,
        });
        reconciled += 1;
        if (outcome.released) {
          const lookupTags = buildStorefrontMerchantLookupTags(
            binding.hostname
          );
          const publicationTag = getStorefrontPublicationResponseCacheTag(
            '/',
            binding.hostname
          );
          const purgeTags = publicationTag
            ? [...lookupTags, publicationTag]
            : lookupTags;
          for (const tag of lookupTags) {
            revalidateTag(tag, { expire: 0 });
          }
          await purgeVercelStorefrontPublicationCache(purgeTags, {
            mode: 'delete',
          }).catch(() => undefined);
          released += 1;
        }
      }
    } catch (error) {
      console.error('[reconcile-domain-bindings] Reconciliation failed:', {
        hostname: binding.hostname,
        error,
      });
      failed += 1;
    }
  }

  // Always perform periodic Edge Config reconciliation on each cron sweep so a
  // transient sync failure after a prior finalized deletion or withdrawn probe
  // self-heals on the next tick instead of leaving stale redirects behind.
  await triggerDomainEdgeConfigSync().catch(() => undefined);

  return NextResponse.json({
    claimed,
    reconciled,
    released,
    failed,
  });
}
