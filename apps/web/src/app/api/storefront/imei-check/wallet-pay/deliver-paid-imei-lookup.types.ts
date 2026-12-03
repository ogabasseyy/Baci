import type { ImeiAccessClient } from '@/lib/imei-access';
import type { ImeiLookupRow } from '../route-helpers';

export type ClaimAnswer =
  | {
      status: 'claimed' | 'reclaimed';
      purpose: 'imei_check' | 'vtu';
      purchaseRef: string;
      amountKobo: number;
      claimToken: string;
    }
  | {
      status:
        | 'not_found'
        | 'not_confirmed'
        | 'busy'
        | 'fulfilled'
        | 'refund_owed'
        | 'refunded';
    };

/** What a Petrock (asynchronous) delivery needs to place the order. */
export type PetrockDelivery = {
  /** This delivery's claim on the payment: the order is recorded under it. */
  claimToken: string;
  lookup: ImeiLookupRow;
  prepared: PreparedProvider;
  normalizedImei: string;
};

// Only the fields of a prepared provider this step uses.
export interface PreparedProvider {
  binding: { provider: string };
  provider: { submit: (input: never) => Promise<unknown> };
  serviceTier: { checksIncluded?: unknown; name?: unknown };
}

export interface DeliverPaidImeiLookupDeps {
  claim: (operationId: string) => Promise<ClaimAnswer>;
  // Only the current claimant (its token) may finish delivery.
  finish: (
    operationId: string,
    outcome: 'fulfilled' | 'failed',
    claimToken: string
  ) => Promise<string>;
  refund: (paymentId: string) => Promise<string>;
  prepare: (
    lookup: ImeiLookupRow
  ) => Promise<PreparedProvider | { response: Response }>;
  // The lookup's stored status, re-read to prove a result was persisted.
  readStatus: (lookupId: string) => Promise<string | null>;
  /**
   * Places a Petrock order for a paid lookup with no store-credit debit (the
   * database records it only while this delivery holds the claim) and
   * answers the pending (or immediate) outcome. Its poller saves the result
   * later, and a definite failure opens the PiggyVest refund first.
   */
  submitPetrock: (input: PetrockDelivery) => Promise<Response>;
}

export type DeliverPaidImeiLookupInput = {
  lookup: ImeiLookupRow;
  operationId: string;
  normalizedImei: string;
  supabaseAdmin: ImeiAccessClient;
  /** The payment the caller read for this operation (customer-scoped). */
  payment: { purpose: string; purchaseRef: string; amountKobo: number };
};
