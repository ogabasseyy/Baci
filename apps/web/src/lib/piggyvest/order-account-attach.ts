import 'server-only';
import type { PiggyvestIntakeClient } from '@/lib/piggyvest/intake-client.types';
import type { PiggyvestWebhookEvent } from '@/schemas/piggyvest/events';

type ReserveEvent = Extract<
  PiggyvestWebhookEvent,
  { eventType: 'reserve_virtual_account.success' }
>;

export type OrderAccountAttachOutcome =
  | 'attached'
  | 'existing'
  | 'unknown_reference'
  | 'not_requested'
  | 'wallet_mismatch'
  | 'expired'
  | 'order_closed'
  | 'unattributable';

const KNOWN = new Set<string>([
  'attached',
  'existing',
  'unknown_reference',
  'not_requested',
  'wallet_mismatch',
  'expired',
  'order_closed',
]);

/**
 * reserve_virtual_account.success -> the order's invoice account. Throws on a
 * database failure (the caller answers a retryable 503); every business
 * outcome is returned, never thrown.
 */
export async function attachPiggyvestOrderAccount(
  client: PiggyvestIntakeClient,
  event: ReserveEvent
): Promise<OrderAccountAttachOutcome> {
  const data = event.eventData;
  if (!event.pvb_reference || !data.account_number || !data.identifier) {
    return 'unattributable';
  }
  const { data: result, error } = await client.rpc(
    'attach_piggyvest_order_account',
    {
      p_reference: event.pvb_reference,
      p_wallet_identifier: data.identifier,
      p_account_number: data.account_number,
      p_account_name: data.account_name ?? null,
      p_bank_name: data.bank_name ?? null,
      p_provider_reference: data.provider_reference ?? null,
    }
  );
  if (error) throw new Error('PIGGYVEST_ORDER_ACCOUNT_ATTACH_FAILED');
  const outcome = (result as { outcome?: unknown } | null)?.outcome;
  if (typeof outcome !== 'string' || !KNOWN.has(outcome)) {
    throw new Error('PIGGYVEST_ORDER_ACCOUNT_ATTACH_INVALID');
  }
  return outcome as OrderAccountAttachOutcome;
}
