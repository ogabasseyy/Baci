import type { JumiaOrder, JumiaOrderItem } from '@/schemas/jumia';
import type { JumiaCacheRow } from './order-sync-mappers';
import type {
  JumiaWebOrderCredential,
  JumiaWebOrderCredentialScope,
} from './web-order-sync-credential';
import type { SelectActiveJumiaOrderIntegrations } from './web-order-sync-selection';
import type { JumiaWebOrderSyncTransportPorts } from './web-order-sync-transport';
import type { AttestJumiaOrderWindow } from './web-order-sync-window';

/** Exact lease-bound ports only; each rechecks authority at point of use. */
export type JumiaWebOrderSyncPorts = Pick<
  JumiaWebOrderSyncTransportPorts,
  'reserveVendorSlot' | 'sendVendorRead'
> & {
  selectActiveIntegrations: SelectActiveJumiaOrderIntegrations;
  loadCredential: (
    scope: JumiaWebOrderCredentialScope,
    signal: AbortSignal,
    leaseId: string,
    version: string
  ) => Promise<JumiaWebOrderCredential | null>;
  attestOrderWindow: AttestJumiaOrderWindow;
  recordNativeOrderReadPressure: (
    leaseId: string,
    signal: AbortSignal
  ) => Promise<boolean>;
  /** Read-only exact comparison against committed canonical/cache/delivery. */
  verifyCompletedOrderItems: (
    leaseId: string,
    order: JumiaOrder,
    items: JumiaOrderItem[],
    signal: AbortSignal
  ) => Promise<boolean>;
  persistCanonicalOrderAndItems: (
    leaseId: string,
    order: JumiaOrder,
    items: JumiaOrderItem[],
    signal: AbortSignal
  ) => Promise<{ canonicalId: string; jumiaOrderId: string } | null>;
  write_jumia_order_scheduler_cache: (
    args: { p_lease_id: string; p_cache: JumiaCacheRow },
    signal: AbortSignal
  ) => Promise<boolean>;
  /** A confirmed earlier delivery or a durable one-shot claim. Only the claim
   * holder can send. Unknown or partial delivery stays held across runs. */
  claimOrderNotification: (
    leaseId: string,
    jumiaOrderId: string,
    canonicalId: string,
    signal: AbortSignal
  ) => Promise<
    | { status: 'delivered' }
    | { status: 'no-reachable-devices' }
    | {
        status: 'claimed';
        sendAndRecordOnce: (
          signal: AbortSignal
        ) => Promise<boolean | 'no-reachable-devices'>;
      }
    | null
  >;
  finish_jumia_order_scheduler_cursor: (
    args: { p_lease_id: string; p_last_sync_at: string },
    signal: AbortSignal
  ) => Promise<boolean>;
};
