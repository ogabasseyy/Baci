import 'server-only';

import type { ImeiServiceTierKey } from '@baci/shared/imei';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ImeiRpcClient } from '@/lib/imei-access';
import type { ImeiLookupResponseBody } from '@/lib/imei-lookup-fulfillment';
import type { PetrockProductSnapshot } from './petrock-preflight';

type AdminClient = ImeiRpcClient;

export interface ClaimedPetrockLookup {
  amount_ngn: number | string;
  customer_id: string;
  id: string;
  identifier_ciphertext: string | null;
  lease_token: string;
  merchant_id: string;
  provider_attempt_started_at: string;
  provider_order_id: string | null;
  reconcile_attempts: number;
  status: 'pending_provider' | 'provider_submitting' | 'submission_unknown';
  tier: ImeiServiceTierKey;
}

export type ClaimedPetrockPoll = Pick<
  ClaimedPetrockLookup,
  'id' | 'identifier_ciphertext' | 'provider_order_id' | 'status' | 'tier'
> & { lease_token: string };

async function callBooleanRpc(
  supabaseAdmin: AdminClient,
  name: string,
  args: Record<string, unknown>
) {
  const { data, error } = await supabaseAdmin.rpc(name, args);
  if (error) throw error;
  return data === true;
}

export async function readPetrockProductSnapshot({
  productId,
  supabaseAdmin,
}: {
  productId: string;
  supabaseAdmin: SupabaseClient;
}): Promise<PetrockProductSnapshot | null> {
  const { data, error } = await supabaseAdmin
    .from('imei_provider_products')
    .select(
      'product_id, price_usd, currency, order_field_name, active, synced_at'
    )
    .eq('provider', 'petrock')
    .eq('product_id', productId)
    .maybeSingle();
  if (error) throw error;
  return data as PetrockProductSnapshot | null;
}

/**
 * Records the submission metadata of a Petrock check paid from the PiggyVest
 * wallet, with no store-credit debit: the database accepts it only while the
 * lookup's payment is confirmed and its delivery claimed by this caller (its
 * current claim token: a stale caller after a reclaim is refused).
 */
export async function beginPiggyvestPetrockSubmission({
  claimToken,
  costUsd,
  deviceCategory,
  feedbackTokenHash,
  identifierCiphertext,
  lookupId,
  providerAttemptStartedAt,
  referenceId,
  supabaseAdmin,
}: {
  claimToken: string;
  costUsd: number;
  deviceCategory?: string;
  feedbackTokenHash: string;
  identifierCiphertext: string;
  lookupId: string;
  providerAttemptStartedAt: string;
  referenceId: string;
  supabaseAdmin: AdminClient;
}) {
  const begun = await callBooleanRpc(
    supabaseAdmin,
    'begin_piggyvest_petrock_imei_submission',
    {
      p_claim_token: claimToken,
      p_cost_usd: costUsd,
      p_device_category: deviceCategory ?? null,
      p_feedback_token_hash: feedbackTokenHash,
      p_identifier_ciphertext: identifierCiphertext,
      p_lookup_id: lookupId,
      p_provider: 'petrock',
      p_provider_attempt_started_at: providerAttemptStartedAt,
      p_reference_id: referenceId,
    }
  );
  if (!begun) throw new Error('Petrock wallet submission was not recorded');
}

export function recordPetrockSubmission({
  leaseToken,
  lookupId,
  nextPollAt,
  orderId,
  providerStatus,
  supabaseAdmin,
}: {
  leaseToken?: string;
  lookupId: string;
  nextPollAt: string;
  orderId: string;
  providerStatus: string;
  supabaseAdmin: AdminClient;
}) {
  return callBooleanRpc(supabaseAdmin, 'record_petrock_imei_submission', {
    p_lease_token: leaseToken ?? null,
    p_lookup_id: lookupId,
    p_next_poll_at: nextPollAt,
    p_order_id: orderId,
    p_provider_status: providerStatus,
  });
}

export function markPetrockSubmissionUnknown({
  leaseToken,
  lookupId,
  providerOrderId,
  providerStatus,
  supabaseAdmin,
}: {
  leaseToken?: string;
  lookupId: string;
  providerOrderId?: string;
  providerStatus: string;
  supabaseAdmin: AdminClient;
}) {
  return callBooleanRpc(supabaseAdmin, 'mark_petrock_imei_submission_unknown', {
    p_lease_token: leaseToken ?? null,
    p_lookup_id: lookupId,
    p_order_id: providerOrderId ?? null,
    p_provider_status: providerStatus,
  });
}

/** The database's answer to a failed check paid from the PiggyVest wallet
 * whose refund is not owed yet (finalize refuses to save the failure). */
export function isPetrockWalletRefundNotOwed(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { message?: unknown }).message === 'string' &&
    (error as { message: string }).message.includes(
      'petrock_imei_wallet_refund_not_owed'
    )
  );
}

export type OpenPetrockWalletRefund = (input: {
  lookupId: string;
  leaseToken?: string | null;
}) => Promise<string>;

// Loaded only when a wallet-paid check fails: store-credit checks never
// touch the wallet pay runtime.
const openPetrockImeiWalletRefund: OpenPetrockWalletRefund = async (input) =>
  (
    await import('@/lib/piggyvest/wallet-pay-petrock')
  ).openPetrockImeiWalletRefund(input);

export async function finalizePetrockLookup({
  body,
  leaseToken,
  lookupId,
  openWalletRefund = openPetrockImeiWalletRefund,
  providerStatus,
  responseHash,
  status,
  supabaseAdmin,
  terminalStatus,
}: {
  body: ImeiLookupResponseBody;
  leaseToken?: string;
  lookupId: string;
  /** Opens a wallet-paid check's PiggyVest refund (tests inject their own). */
  openWalletRefund?: OpenPetrockWalletRefund;
  providerStatus: string;
  responseHash?: string;
  status: number;
  supabaseAdmin: AdminClient;
  terminalStatus: 'completed' | 'refunded_error' | 'refunded_not_found';
}) {
  const finalize = (saved: ImeiLookupResponseBody = body) =>
    callBooleanRpc(supabaseAdmin, 'finalize_petrock_imei_lookup', {
      p_cached_response: saved,
      p_cached_status: status,
      p_lease_token: leaseToken ?? null,
      p_lookup_id: lookupId,
      p_provider_status: providerStatus,
      p_response_hash: responseHash ?? null,
      p_terminal_status: terminalStatus,
    });
  try {
    return await finalize();
  } catch (error) {
    // Paid from the PiggyVest wallet (no store-credit debit): the failure is
    // saved only once its PiggyVest refund is owed. Open it (exactly once in
    // the database, under this caller's lease), then save. Anything else, or
    // a refund this caller may not open, is raised unchanged.
    if (terminalStatus === 'completed' || !isPetrockWalletRefundNotOwed(error))
      throw error;
    const opened = await openWalletRefund({ lookupId, leaseToken });
    if (opened !== 'refund_owed' && opened !== 'duplicate') throw error;
    // Saved as refunded to the PiggyVest wallet: the app reads this marker
    // to end its re-checks (Codex P2).
    const refunded: Record<string, unknown> = {
      ...body,
      refund: 'piggyvest_wallet',
    };
    return await finalize(refunded as unknown as ImeiLookupResponseBody);
  }
}

export async function claimPetrockImeiLookups({
  leaseToken,
  limit = 25,
  supabaseAdmin,
}: {
  leaseToken: string;
  limit?: number;
  supabaseAdmin: AdminClient;
}): Promise<ClaimedPetrockLookup[]> {
  const { data, error } = await supabaseAdmin.rpc(
    'claim_petrock_imei_lookups',
    {
      p_lease_seconds: 90,
      p_lease_token: leaseToken,
      p_limit: limit,
    }
  );
  if (error) throw error;
  return (data ?? []) as ClaimedPetrockLookup[];
}

export async function claimPetrockLookupPoll({
  customerId,
  leaseToken,
  lookupId,
  merchantId,
  supabaseAdmin,
}: {
  customerId: string;
  leaseToken: string;
  lookupId: string;
  merchantId: string;
  supabaseAdmin: AdminClient;
}): Promise<ClaimedPetrockPoll | null> {
  const { data, error } = await supabaseAdmin.rpc(
    'claim_petrock_imei_lookup_poll',
    {
      p_customer_id: customerId,
      p_lease_seconds: 30,
      p_lease_token: leaseToken,
      p_lookup_id: lookupId,
      p_merchant_id: merchantId,
    }
  );
  if (error) throw error;
  return (
    (Array.isArray(data)
      ? (data[0] as ClaimedPetrockPoll | undefined)
      : undefined) ?? null
  );
}

export function reschedulePetrockLookupPoll({
  leaseToken,
  lookupId,
  nextPollAt,
  providerStatus,
  supabaseAdmin,
}: {
  leaseToken: string;
  lookupId: string;
  nextPollAt: string;
  providerStatus: string;
  supabaseAdmin: AdminClient;
}) {
  return callBooleanRpc(supabaseAdmin, 'reschedule_petrock_imei_lookup_poll', {
    p_lease_token: leaseToken,
    p_lookup_id: lookupId,
    p_next_poll_at: nextPollAt,
    p_provider_status: providerStatus,
  });
}
