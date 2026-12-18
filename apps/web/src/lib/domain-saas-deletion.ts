import 'server-only';
import { revalidateTag } from 'next/cache';
import {
  type CloudflareSaasConfig,
  deleteCloudflareCustomHostnameVerified,
  findCloudflareCustomHostnameByName,
} from '@/lib/cloudflare-saas';
import type { DomainBindingRow } from '@/lib/domain-lifecycle-writer';
import type { DomainOrchestratorDeps } from '@/lib/domain-saas-provisioning';
import { getStorefrontPublicationResponseCacheTag } from '@/lib/proxy/public-cache-policy';
import { buildStorefrontMerchantLookupTags } from '@/lib/tenant-cache-tags';
import { vercel } from '@/lib/vercel';
import { purgeVercelStorefrontPublicationCache } from '@/lib/vercel-storefront-publication-cache';

export interface ReconcileDeletionResult {
  released: boolean;
  binding: DomainBindingRow;
}

/**
 * Reconciles a `deleting` or `deleting_reconciling` binding across Cloudflare
 * and Vercel. Only releases the hostname when both providers are confirmed
 * terminal; never releases early while an unresolved create is still pending.
 */
export async function reconcileDeletingBinding(
  initialBinding: DomainBindingRow,
  deps: DomainOrchestratorDeps
): Promise<ReconcileDeletionResult> {
  const { cfConfig, writer, vercelClient = vercel } = deps;
  const operationId = initialBinding.current_operation_id;
  if (!operationId) {
    return { released: false, binding: initialBinding };
  }

  let binding = initialBinding;

  // 1. Cloudflare cleanup
  if (
    binding.cloudflare_create_state !== 'deleted' &&
    binding.cloudflare_create_state !== 'none'
  ) {
    const wasUnresolved =
      binding.cloudflare_create_state === 'in_flight' ||
      binding.cloudflare_create_state === 'indeterminate';

    try {
      const targetConfig: CloudflareSaasConfig = {
        ...cfConfig,
        zoneId: binding.cloudflare_zone_id ?? cfConfig.zoneId,
      };

      // If no Cloudflare hostname ID was persisted yet (e.g. an unresolved create
      // that finished late), discover and persist the ID through the fenced writer
      // BEFORE issuing DELETE. That way, if DELETE succeeds on Cloudflare but its
      // response is lost, the next sweep sees the persisted ID and treats 404 as
      // terminal instead of looping in `indeterminate` forever.
      if (!binding.cloudflare_hostname_id) {
        const discovered = await findCloudflareCustomHostnameByName(
          binding.hostname,
          targetConfig
        );
        if (!discovered) {
          if (!wasUnresolved) {
            binding = await writer.recordProviderResult({
              domainId: binding.domain_id,
              operationId,
              provider: 'cloudflare',
              state: 'deleted',
            });
          } else {
            // Unresolved create with no known ID not visible yet: schedule another check.
            binding = await writer.recordProviderResult({
              domainId: binding.domain_id,
              operationId,
              provider: 'cloudflare',
              state: 'indeterminate',
              nextReconcileSeconds: 120,
            });
          }
        } else {
          binding = await writer.recordProviderResult({
            domainId: binding.domain_id,
            operationId,
            provider: 'cloudflare',
            state: 'indeterminate',
            cloudflareZoneId: targetConfig.zoneId,
            cloudflareHostnameId: discovered.id,
            nextReconcileSeconds: 120,
          });
        }
      }

      if (
        binding.cloudflare_hostname_id &&
        binding.cloudflare_create_state !== 'deleted'
      ) {
        await deleteCloudflareCustomHostnameVerified(
          binding.hostname,
          binding.cloudflare_hostname_id,
          targetConfig
        );
        // A 404 on an already-known Cloudflare hostname ID is terminal (the object
        // was deleted on an earlier attempt whose response was lost).
        binding = await writer.recordProviderResult({
          domainId: binding.domain_id,
          operationId,
          provider: 'cloudflare',
          state: 'deleted',
        });
      }
    } catch {
      binding = await writer.recordProviderResult({
        domainId: binding.domain_id,
        operationId,
        provider: 'cloudflare',
        state: 'indeterminate',
        nextReconcileSeconds: 120,
      });
    }
  }

  // 2. Vercel cleanup
  if (
    binding.vercel_create_state !== 'deleted' &&
    binding.vercel_create_state !== 'none'
  ) {
    const vercelWasUnresolved =
      binding.vercel_create_state === 'in_flight' ||
      binding.vercel_create_state === 'indeterminate';

    try {
      await vercelClient.removeDomain(binding.hostname, {
        signal: AbortSignal.timeout(8_000),
      });
      binding = await writer.recordProviderResult({
        domainId: binding.domain_id,
        operationId,
        provider: 'vercel',
        state: 'deleted',
      });
    } catch (error) {
      const message = error instanceof Error ? error.message.toLowerCase() : '';
      const isNotFound =
        message.includes('not found') || message.includes('404');
      if (isNotFound && !vercelWasUnresolved) {
        // Not-found on Vercel DELETE is terminal only when the Vercel domain
        // was previously confirmed (e.g. deleted on an earlier attempt whose
        // response was lost). When an earlier create was unresolved
        // (`in_flight` / `indeterminate`), a single 404 cannot prove the late
        // create will not still land, so keep `indeterminate`.
        binding = await writer.recordProviderResult({
          domainId: binding.domain_id,
          operationId,
          provider: 'vercel',
          state: 'deleted',
        });
      } else {
        // Preserve `confirmed` when creation was already confirmed before cleanup
        // began so a lost DELETE response followed by 404 on retry can still
        // terminate cleanly instead of getting stuck in `indeterminate`.
        binding = await writer.recordProviderResult({
          domainId: binding.domain_id,
          operationId,
          provider: 'vercel',
          state: vercelWasUnresolved ? 'indeterminate' : 'confirmed',
          nextReconcileSeconds: 120,
        });
      }
    }
  }

  // 3. Purge storefront publication cache BEFORE finalizing deletion so a
  // failed Vercel tag purge leaves the binding in `deleting_reconciling` and
  // the cron reconciler retries the purge until it succeeds.
  const cloudflareTerminal =
    binding.cloudflare_create_state === 'deleted' ||
    binding.cloudflare_create_state === 'none';
  const vercelTerminal =
    binding.vercel_create_state === 'deleted' ||
    binding.vercel_create_state === 'none';

  if (cloudflareTerminal && vercelTerminal) {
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
    const purgeResult = await purgeVercelStorefrontPublicationCache(purgeTags, {
      mode: 'delete',
    });
    if (!purgeResult.ok) {
      return { released: false, binding };
    }
  }

  const released = await writer.finalizeDomainDeletion(
    binding.domain_id,
    operationId,
    false
  );

  return { released, binding };
}
