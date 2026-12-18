import 'server-only';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import type { PiggyvestIntakeClient } from '@/lib/piggyvest/intake-client.types';
import type { PiggyvestWebhookEvent } from '@/schemas/piggyvest/events';

type InflowEvent = Extract<
  PiggyvestWebhookEvent,
  { eventType: 'bank-transfer.inflow.success' }
>;

export type OrderAccountInflowOutcome =
  | { kind: 'none' }
  | { kind: 'claimed'; outcome: 'received' | 'duplicate' | 'review' };

/**
 * Claims a bank inflow whose recipient account is a PiggyVest order account.
 * 'none' is the ONLY result that lets the delivery continue to wallet
 * handling. A database failure throws: the caller must answer a retryable
 * 503, never fall through to wallet crediting.
 */
export async function claimPiggyvestOrderAccountInflow(
  client: PiggyvestIntakeClient,
  event: InflowEvent
): Promise<OrderAccountInflowOutcome> {
  const account = event.eventData.recipient_bank_account_number;
  if (!account) return { kind: 'none' };
  const { data, error } = await client.rpc(
    'claim_piggyvest_order_account_inflow',
    {
      p_account_number: account,
      p_amount_kobo: event.eventData.amount,
      p_reference: event.pvb_reference,
      p_merchant_id: OGABASSEY_MERCHANT_ID,
    }
  );
  if (error) throw new Error('PIGGYVEST_ORDER_ACCOUNT_LOOKUP_FAILED');
  const outcome = (data as { outcome?: unknown } | null)?.outcome;
  if (outcome === 'none') return { kind: 'none' };
  if (
    outcome === 'received' ||
    outcome === 'duplicate' ||
    outcome === 'review'
  ) {
    return { kind: 'claimed', outcome };
  }
  throw new Error('PIGGYVEST_ORDER_ACCOUNT_LOOKUP_INVALID');
}
