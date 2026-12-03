import 'server-only';
import {
  type OxygenBookingHomeAddress,
  oxygenBookingHomeAddressSchema,
} from '@baci/shared/oxygen';
import type { SupabaseClient } from '@supabase/supabase-js';
import { OxygenActionPreflightError } from './action-preflight-error';

/** Resolve fulfillment from the owned workflow and order, never from the request. */
async function needsWebHomeAddress(client: SupabaseClient, workflowId: string) {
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
  // Only known door delivery can safely fall back to a delivery address.
  return order.data.delivery_method !== 'door';
}

export async function assertWebBookingHomeAddress(
  client: SupabaseClient,
  workflowId: string,
  homeAddress?: OxygenBookingHomeAddress
) {
  const valid = homeAddress
    ? oxygenBookingHomeAddressSchema.safeParse(homeAddress).success
    : !(await needsWebHomeAddress(client, workflowId));
  if (!valid)
    throw new OxygenActionPreflightError(
      'Enter and confirm your home address before choosing an Oxygen payment plan.'
    );
}
