import 'server-only';
import type { OxygenBookingHomeAddress } from '@baci/shared/oxygen';
import type { SupabaseClient } from '@supabase/supabase-js';
import { OxygenActionPreflightError } from './action-preflight-error';
import { isOxygenPickup } from './is-oxygen-pickup';

/** Resolve fulfillment from the owned workflow and order, never from the request. */
async function needsWebPickupHomeAddress(
  client: SupabaseClient,
  workflowId: string
) {
  const workflow = await client
    .from('oxygen_workflows')
    .select('created_channel, order_id, merchant_id, customer_id')
    .eq('id', workflowId)
    .maybeSingle();
  if (workflow.error || !workflow.data) throw new Error('Workflow unavailable');
  if (workflow.data.created_channel !== 'web') return false;
  const order = await client
    .from('orders')
    .select('delivery_method')
    .eq('id', workflow.data.order_id)
    .eq('merchant_id', workflow.data.merchant_id)
    .eq('customer_id', workflow.data.customer_id)
    .maybeSingle();
  if (order.error || !order.data) throw new Error('Workflow unavailable');
  return isOxygenPickup(order.data.delivery_method);
}

export async function assertWebBookingHomeAddress(
  client: SupabaseClient,
  workflowId: string,
  homeAddress?: OxygenBookingHomeAddress
) {
  if (!homeAddress && (await needsWebPickupHomeAddress(client, workflowId)))
    throw new OxygenActionPreflightError(
      'Enter and confirm your home address before choosing an Oxygen payment plan.'
    );
}
