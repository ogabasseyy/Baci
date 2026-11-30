import 'server-only';
import {
  type CloudflareSaasConfig,
  CloudflareSaasError,
  createCloudflareCustomHostname,
  extractCloudflareVerificationRecords,
  findCloudflareCustomHostnameByName,
  getCloudflareCustomHostname,
} from '@/lib/cloudflare-saas';
import type {
  DomainBindingRow,
  DomainLifecycleWriter,
} from '@/lib/domain-lifecycle-writer';
import { vercel } from '@/lib/vercel';
import type { DomainVerificationRecord } from '@/schemas/cloudflare-saas';

export interface DomainOrchestratorDeps {
  cfConfig: CloudflareSaasConfig;
  writer: DomainLifecycleWriter;
  vercelClient?: Pick<
    typeof vercel,
    'addDomain' | 'removeDomain' | 'verifyDomain'
  >;
}

export interface ReconcileProvisioningResult {
  binding: DomainBindingRow;
  settled: boolean;
  verificationRecords: DomainVerificationRecord[];
}

function mergeVercelChallengeRecords(
  existing: DomainVerificationRecord[],
  verification?: Array<{
    type: string;
    domain: string;
    value: string;
    reason: string;
  }>
): DomainVerificationRecord[] {
  if (!verification || verification.length === 0) return existing;
  const merged = [...existing];
  for (const item of verification) {
    if (item.type === 'TXT' && item.domain && item.value) {
      const alreadyPresent = merged.some(
        (r) =>
          r.purpose === 'vercel_ownership' &&
          r.name === item.domain &&
          r.value === item.value
      );
      if (!alreadyPresent) {
        merged.push({
          name: item.domain,
          purpose: 'vercel_ownership',
          status: 'pending',
          type: 'TXT',
          value: item.value,
        });
      }
    }
  }
  return merged;
}

/**
 * Reconciles a `provisioning` binding across Cloudflare for SaaS and Vercel.
 * Never issues a second Cloudflare create when an earlier attempt is unresolved
 * (`in_flight` or `indeterminate`); always records `in_flight` before calling
 * an external provider so hard crashes are recovered by the scheduled worker.
 */
export async function reconcileProvisioningBinding(
  initialBinding: DomainBindingRow,
  deps: DomainOrchestratorDeps
): Promise<ReconcileProvisioningResult> {
  const { cfConfig, writer, vercelClient = vercel } = deps;
  const operationId = initialBinding.current_operation_id;
  if (!operationId) {
    return {
      binding: initialBinding,
      settled: false,
      verificationRecords: initialBinding.provider_verification_records,
    };
  }

  let binding = initialBinding;
  let records: DomainVerificationRecord[] =
    binding.provider_verification_records ?? [];

  // 1. Cloudflare Custom Hostname step
  if (binding.cloudflare_create_state !== 'confirmed') {
    const isResumingUnresolved =
      binding.cloudflare_create_state === 'in_flight' ||
      binding.cloudflare_create_state === 'indeterminate';
    let createAttempted = isResumingUnresolved;
    const targetCfConfig: CloudflareSaasConfig = {
      ...cfConfig,
      zoneId: binding.cloudflare_zone_id ?? cfConfig.zoneId,
    };

    try {
      // Perform the read-only lookup BEFORE recording `in_flight` create intent
      // so a transport/timeout failure during GET cannot falsely mark an
      // unissued POST as `indeterminate` and permanently stall onboarding.
      let remote = binding.cloudflare_hostname_id
        ? await getCloudflareCustomHostname(
            binding.cloudflare_hostname_id,
            targetCfConfig
          )
        : await findCloudflareCustomHostnameByName(
            binding.hostname,
            targetCfConfig
          );

      if (!remote && !isResumingUnresolved) {
        binding = await writer.recordProviderResult({
          domainId: binding.domain_id,
          operationId,
          provider: 'cloudflare',
          state: 'in_flight',
          cloudflareZoneId: targetCfConfig.zoneId,
        });
        createAttempted = true;
        remote = await createCloudflareCustomHostname(
          binding.hostname,
          targetCfConfig
        );
      }

      if (remote) {
        const cfRecords = extractCloudflareVerificationRecords(
          binding.hostname,
          remote
        );
        const persistedVercelRecords = records.filter(
          (r) => r.purpose === 'vercel_ownership'
        );
        records = [...cfRecords, ...persistedVercelRecords];
        binding = await writer.recordProviderResult({
          domainId: binding.domain_id,
          operationId,
          provider: 'cloudflare',
          state: 'confirmed',
          cloudflareZoneId: targetCfConfig.zoneId,
          cloudflareHostnameId: remote.id,
          verificationRecords: records,
        });
      } else {
        // Resuming an unresolved attempt that has not appeared yet:
        // do NOT issue a second create; keep indeterminate for next sweep.
        binding = await writer.recordProviderResult({
          domainId: binding.domain_id,
          operationId,
          provider: 'cloudflare',
          state: 'indeterminate',
          nextReconcileSeconds: 120,
        });
      }
    } catch (error) {
      // Reserve `indeterminate` for genuinely ambiguous POST outcomes (timeouts,
      // transport errors, 408, or 5xx). When a read-only GET lookup failed before
      // any POST was issued, or when a definitive 4xx HTTP error (including 429
      // rate limiting) proves Cloudflare rejected the request without creating a
      // hostname, record `failed` (resetting to `none` with backoff) so a later
      // retry can still issue create.
      const isRateLimited =
        !isResumingUnresolved &&
        error instanceof CloudflareSaasError &&
        error.httpStatus === 429;
      const isPermanentClientError =
        !isResumingUnresolved &&
        error instanceof CloudflareSaasError &&
        typeof error.httpStatus === 'number' &&
        error.httpStatus >= 400 &&
        error.httpStatus < 500 &&
        error.httpStatus !== 408 &&
        error.httpStatus !== 429;
      const canSafelyRetryCreate =
        !isResumingUnresolved &&
        (!createAttempted || isRateLimited || isPermanentClientError);

      binding = await writer.recordProviderResult({
        domainId: binding.domain_id,
        operationId,
        provider: 'cloudflare',
        state: canSafelyRetryCreate ? 'failed' : 'indeterminate',
        // Keep 429 rate limits on a 120s retry backoff, while pushing permanent
        // 4xx rejections to a 24h backoff so scheduled sweeps do not hammer
        // Cloudflare with the same rejected hostname.
        nextReconcileSeconds: isPermanentClientError ? 86_400 : 120,
      });
    }
  }

  // 2. Vercel Project Domain step
  if (binding.vercel_create_state !== 'confirmed') {
    const isResumingUnresolved =
      binding.vercel_create_state === 'in_flight' ||
      binding.vercel_create_state === 'indeterminate';

    try {
      if (!isResumingUnresolved) {
        binding = await writer.recordProviderResult({
          domainId: binding.domain_id,
          operationId,
          provider: 'vercel',
          state: 'in_flight',
        });
        const added = await vercelClient.addDomain(binding.hostname, {
          signal: AbortSignal.timeout(8_000),
        });
        records = mergeVercelChallengeRecords(records, added.verification);
        binding = await writer.recordProviderResult({
          domainId: binding.domain_id,
          operationId,
          provider: 'vercel',
          state: 'confirmed',
          verificationRecords: records,
        });
      } else {
        let verified: Awaited<ReturnType<typeof vercelClient.verifyDomain>>;
        try {
          verified = await vercelClient.verifyDomain(binding.hostname, {
            signal: AbortSignal.timeout(8_000),
          });
        } catch (verifyError) {
          const msg =
            verifyError instanceof Error
              ? verifyError.message.toLowerCase()
              : '';
          const isNotFound = msg.includes('not found') || msg.includes('404');
          if (!isNotFound) {
            throw verifyError;
          }
          // Earlier Vercel create never registered the project domain; safely retry addDomain.
          verified = await vercelClient.addDomain(binding.hostname, {
            signal: AbortSignal.timeout(8_000),
          });
        }
        records = mergeVercelChallengeRecords(records, verified.verification);
        binding = await writer.recordProviderResult({
          domainId: binding.domain_id,
          operationId,
          provider: 'vercel',
          state: 'confirmed',
          verificationRecords: records,
        });
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message.toLowerCase() : '';
      const isDefinitiveFailure =
        !isResumingUnresolved &&
        (msg.includes('missing vercel configuration') ||
          msg.includes('forbidden') ||
          msg.includes('unauthorized'));
      binding = await writer.recordProviderResult({
        domainId: binding.domain_id,
        operationId,
        provider: 'vercel',
        state: isDefinitiveFailure ? 'failed' : 'indeterminate',
        nextReconcileSeconds: 120,
      });
    }
  }

  return {
    binding,
    settled: binding.lifecycle_state === 'pending_verification',
    verificationRecords:
      binding.provider_verification_records.length > 0
        ? binding.provider_verification_records
        : records,
  };
}
