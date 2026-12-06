import 'server-only';
import {
  type OxygenBookingHomeAddress,
  oxygenBookingHomeAddressSchema,
} from '@baci/shared/oxygen';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getBearerTokenFromRequest } from '@/lib/api-auth';
import { OxygenActionPreflightError } from './action-preflight-error';
import { readPayForMeOxygenContext } from './pay-for-me-oxygen-context';

/** Resolve fulfillment from the owned workflow and order, never from the request. */
async function needsWebHomeAddress(client: SupabaseClient, workflowId: string) {
  const workflow = await client
    .from('oxygen_workflows')
    .select('order_id, merchant_id, customer_id')
    .eq('id', workflowId)
    .maybeSingle();
  if (workflow.error || !workflow.data) throw new Error('Workflow unavailable');
  const order = await client
    .from('orders')
    .select('delivery_method')
    .eq('id', workflow.data.order_id)
    .eq('merchant_id', workflow.data.merchant_id)
    .eq('customer_id', workflow.data.customer_id)
    .maybeSingle();
  if (order.error) throw new Error('Workflow unavailable');
  if (!order.data) {
    // Third-party Pay-for-Me borrowers are blocked from reading public.orders
    // under RLS and must always enter and confirm their own home address.
    const pfm = await readPayForMeOxygenContext(client, workflow.data.order_id);
    if (pfm.ok && pfm.data?.is_pay_for_me) {
      return true;
    }
    throw new Error('Workflow unavailable');
  }
  // Only known door delivery can safely fall back to a delivery address.
  return order.data.delivery_method !== 'door';
}

export async function assertWebBookingHomeAddress(
  client: SupabaseClient,
  workflowId: string,
  homeAddress?: OxygenBookingHomeAddress,
  actionRequest?: Request
) {
  // During rollout only, installed legacy apps can still use the standalone
  // bearer action API. Web quotes omit actionRequest and always enforce.
  if (
    actionRequest &&
    process.env.OXYGEN_ENFORCE_BOOKING_HOME_ADDRESS !== 'true' &&
    !actionRequest.headers.has('origin') &&
    !actionRequest.headers.has('cookie') &&
    getBearerTokenFromRequest(actionRequest)
  )
    return;
  const valid = homeAddress
    ? oxygenBookingHomeAddressSchema.safeParse(homeAddress).success
    : !(await needsWebHomeAddress(client, workflowId));
  if (!valid)
    throw new OxygenActionPreflightError(
      'Enter and confirm your home address before choosing an Oxygen payment plan.'
    );
}
