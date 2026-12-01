import type { SupabaseClient } from '@supabase/supabase-js';
import type { BankCardOfferTerminalStatus } from '@/schemas/bank-card-offer-terminal-status';
import type { BlockedOrderPaymentOutcome } from './file-blocked-order-payment-review';

export interface FinalizeOrderGatewayPaymentArgs {
  supabase: SupabaseClient;
  transaction: FinalizeOrderGatewayPaymentTransaction;
  orderId: string;
  gateway: 'juicyway' | 'paystack' | 'korapay' | 'piggyvest';
  reference: string;
  gatewayResponse?: Record<string, unknown>;
  wonTransactionFlip?: boolean;
  actor: string;
  scheduleAfter: (task: () => Promise<void>) => void;
  // Aborts the awaited network leg (the paid-email send) when the caller
  // runs under a pass deadline; unbounded callers leave it unset.
  signal?: AbortSignal;
  // Bounds the paid-email platform-sender fallback to the pass deadline
  // so it declines unless its own attempt fits; unset when unbounded.
  fallbackDeadlineMs?: number;
  // Caps paid-email attempts per sender for short passes that cannot fit
  // the full retry loop; unset keeps the default four attempts.
  emailMaxAttemptsPerSender?: number;
  /**
   * Outstanding balance (minor units) the caller gated on. Forwarded
   * to the atomic completion so a balance that moved between the
   * gate and the order lock returns BALANCE_CHANGED instead of
   * promoting. Unset preserves the legacy behavior.
   */
  expectedOutstandingMinor?: number | null;
  /** This sweep pass can record only the corroborated terminal status. */
  expectedBankOfferTerminalStatus?: BankCardOfferTerminalStatus;
}

export type FinalizeOrderGatewayPaymentOutcome =
  | { kind: 'captured_held'; duplicate: boolean; reason: string }
  | { kind: 'capture_evidence_review'; duplicate: boolean; reason: string }
  | { kind: 'bank_offer_capture_review'; temporaryHold?: true }
  | { kind: 'bank_offer_verification_wait'; providerUnavailable: boolean }
  | {
      kind: 'bank_offer_terminal';
      status: BankCardOfferTerminalStatus;
    }
  | { kind: 'capture_hold_failed'; error: unknown }
  | { kind: 'completion_failed'; error: unknown }
  | BlockedOrderPaymentOutcome
  | { kind: 'order_fetch_failed'; error: unknown }
  | {
      kind: 'inventory_failed';
      payload: { code?: string; error?: string };
      status: number;
    }
  | { kind: 'inventory_cleanup_failed' }
  | {
      kind: 'completed';
      healed: boolean;
      orderNumber: string | null;
      // True when the atomic completion found the order already paid by
      // another transaction, so this capture settled without the normal
      // side effects. Callers working from a possibly-stale order
      // snapshot (cron sweeps) use this — not the snapshot — to decide
      // whether the capture is a possible duplicate charge.
      capturedOnPaidOrder?: boolean;
      // True only when a paid-order side effect (email, settlement, ...)
      // failed or was deferred on this pass and is still owed. Absent
      // otherwise. Callers whose gateway the generic side-effect drain does
      // not heal use it to keep their own retry going.
      sideEffectsIncomplete?: true;
    };

export interface FinalizeOrderGatewayPaymentTransaction {
  id: string;
  order_id: string | null;
  merchant_id: string;
  amount: number | string | null;
  platform_fee: number | null;
  gateway_reference: string | null;
}
