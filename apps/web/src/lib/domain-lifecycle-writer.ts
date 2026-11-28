import 'server-only';
import {
  DomainLifecycleWriterError,
  withVerifiedDomainLifecycleClient,
} from '@/lib/domain-lifecycle-writer-session';
import type {
  DomainLifecycleState,
  DomainVerificationRecord,
  ProviderCreateState,
} from '@/schemas/cloudflare-saas';
import {
  type DomainLifecycleWriterRuntime,
  readDomainLifecycleWriterRuntime,
} from '@/schemas/domain-lifecycle-writer-runtime';

export { DomainLifecycleWriterError };

export interface DomainBindingRow {
  id: string;
  domain_id: string;
  merchant_id: string;
  hostname: string;
  dns_routing_provider: 'cloudflare_saas' | 'vercel';
  cloudflare_zone_id: string | null;
  cloudflare_hostname_id: string | null;
  requested_is_primary: boolean;
  lifecycle_state: DomainLifecycleState;
  current_operation_id: string | null;
  in_flight_lease_until: string | null;
  cloudflare_create_state: ProviderCreateState;
  vercel_create_state: ProviderCreateState;
  next_reconcile_at: string | null;
  provider_verification_records: DomainVerificationRecord[];
}

export interface RecordProviderResultInput {
  domainId: string;
  operationId: string;
  provider: 'cloudflare' | 'vercel';
  state: 'in_flight' | 'indeterminate' | 'confirmed' | 'deleted' | 'failed';
  cloudflareZoneId?: string | null;
  cloudflareHostnameId?: string | null;
  verificationRecords?: DomainVerificationRecord[] | null;
  nextReconcileSeconds?: number | null;
}

export interface DomainLifecycleWriter {
  claimDueBindings(
    limit?: number,
    leaseSeconds?: number
  ): Promise<DomainBindingRow[]>;
  recordProviderResult(
    input: RecordProviderResultInput
  ): Promise<DomainBindingRow>;
  advanceToVerifyingRouting(
    domainId: string,
    operationId: string
  ): Promise<DomainBindingRow>;
  commitDomainActive(
    domainId: string,
    operationId: string
  ): Promise<DomainBindingRow>;
  withdrawVerifyingRouting(
    domainId: string,
    operationId: string
  ): Promise<DomainBindingRow>;
  finalizeDomainDeletion(
    domainId: string,
    operationId: string,
    operatorReconciled?: boolean
  ): Promise<boolean>;
  listActiveSaasPurgeTargets(
    merchantId: string
  ): Promise<Array<{ hostname: string; cloudflare_zone_id: string | null }>>;
}

export function createDomainLifecycleWriter(
  runtimeOverride?: DomainLifecycleWriterRuntime | null
): DomainLifecycleWriter | null {
  const config =
    runtimeOverride === undefined
      ? readDomainLifecycleWriterRuntime()
      : runtimeOverride;
  if (!config) return null;

  return {
    claimDueBindings(limit = 10, leaseSeconds = 30) {
      return withVerifiedDomainLifecycleClient(config, async (client) => {
        const res = await client.query<DomainBindingRow>(
          'SELECT * FROM domain_lifecycle_private.claim_due_domain_bindings($1::int, $2::int)',
          [limit, leaseSeconds]
        );
        return res.rows;
      });
    },

    recordProviderResult(input) {
      return withVerifiedDomainLifecycleClient(config, async (client) => {
        const res = await client.query<DomainBindingRow>(
          'SELECT * FROM domain_lifecycle_private.record_domain_provider_result($1::uuid, $2::uuid, $3::text, $4::text, $5::text, $6::text, $7::jsonb, $8::int)',
          [
            input.domainId,
            input.operationId,
            input.provider,
            input.state,
            input.cloudflareZoneId ?? null,
            input.cloudflareHostnameId ?? null,
            input.verificationRecords
              ? JSON.stringify(input.verificationRecords)
              : null,
            input.nextReconcileSeconds ?? null,
          ]
        );
        const row = res.rows[0];
        if (!row) {
          throw new DomainLifecycleWriterError(
            'WRITER_UNAVAILABLE',
            'record_domain_provider_result returned no row'
          );
        }
        return row;
      });
    },

    advanceToVerifyingRouting(domainId, operationId) {
      return withVerifiedDomainLifecycleClient(config, async (client) => {
        const res = await client.query<DomainBindingRow>(
          'SELECT * FROM domain_lifecycle_private.advance_domain_to_verifying_routing($1::uuid, $2::uuid)',
          [domainId, operationId]
        );
        const row = res.rows[0];
        if (!row) {
          throw new DomainLifecycleWriterError(
            'WRITER_UNAVAILABLE',
            'advance_domain_to_verifying_routing returned no row'
          );
        }
        return row;
      });
    },

    commitDomainActive(domainId, operationId) {
      return withVerifiedDomainLifecycleClient(config, async (client) => {
        const res = await client.query<DomainBindingRow>(
          'SELECT * FROM domain_lifecycle_private.commit_domain_active($1::uuid, $2::uuid)',
          [domainId, operationId]
        );
        const row = res.rows[0];
        if (!row) {
          throw new DomainLifecycleWriterError(
            'WRITER_UNAVAILABLE',
            'commit_domain_active returned no row'
          );
        }
        return row;
      });
    },

    withdrawVerifyingRouting(domainId, operationId) {
      return withVerifiedDomainLifecycleClient(config, async (client) => {
        const res = await client.query<DomainBindingRow>(
          'SELECT * FROM domain_lifecycle_private.withdraw_domain_verifying_routing($1::uuid, $2::uuid)',
          [domainId, operationId]
        );
        const row = res.rows[0];
        if (!row) {
          throw new DomainLifecycleWriterError(
            'WRITER_UNAVAILABLE',
            'withdraw_domain_verifying_routing returned no row'
          );
        }
        return row;
      });
    },

    finalizeDomainDeletion(domainId, operationId, operatorReconciled = false) {
      return withVerifiedDomainLifecycleClient(config, async (client) => {
        const res = await client.query<{ released: boolean }>(
          'SELECT domain_lifecycle_private.finalize_domain_deletion($1::uuid, $2::uuid, $3::boolean) AS released',
          [domainId, operationId, operatorReconciled]
        );
        return res.rows[0]?.released === true;
      });
    },

    listActiveSaasPurgeTargets(merchantId) {
      return withVerifiedDomainLifecycleClient(config, async (client) => {
        const res = await client.query<{
          hostname: string;
          cloudflare_zone_id: string | null;
        }>(
          'SELECT hostname, cloudflare_zone_id FROM domain_lifecycle_private.list_active_saas_purge_targets($1::uuid)',
          [merchantId]
        );
        return res.rows;
      });
    },
  };
}
