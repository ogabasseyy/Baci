import { isTerminalClaimStatusToken } from '@baci/shared/insurance';
import { notifyActivateProtection } from '@/lib/expo-push';
import { createAdminClient } from '@/lib/supabase/admin';

const DELIVERED_SHIPPING_STATUSES = new Set(['delivered', 'completed']);

/**
 * Send the one-time "Activate Protection" push for a delivered order:
 * 1) Policy already exists with `inspection_status = 'pending'` & `inspection_link`, OR
 * 2) Option B: Order is `paid` + `delivered`/`completed`, has assured `order_items`,
 *    has no active/processing policy yet, and `orders.assurance_activation_reminder_sent_at`
 *    has not yet been claimed.
 */
export async function maybeNotifyActivateProtection(
  orderId: string,
  merchantId?: string
): Promise<void> {
  const supabase = createAdminClient();

  let orderQuery = supabase
    .from('orders')
    .select(
      'order_number, customer_id, shipping_status, payment_status, assurance_activation_reminder_sent_at'
    )
    .eq('id', orderId);
  if (merchantId) {
    orderQuery = orderQuery.eq('merchant_id', merchantId);
  }
  const { data: order, error: orderError } = await orderQuery.maybeSingle();

  if (orderError) {
    console.error('[ActivateProtection] order lookup failed:', orderError);
    return;
  }
  if (
    !order?.customer_id ||
    !DELIVERED_SHIPPING_STATUSES.has(String(order.shipping_status))
  ) {
    return;
  }

  // 1. Inspectable policies still awaiting pre-loss verification.
  const { data: policies, error: policiesError } = await supabase
    .from('order_insurance_policies')
    .select('id, status, claim_status')
    .eq('order_id', orderId)
    .eq('inspection_status', 'pending')
    .not('inspection_link', 'is', null)
    .is('activation_reminder_sent_at', null);

  if (policiesError) {
    console.error('[ActivateProtection] policy lookup failed:', policiesError);
    return;
  }

  const eligiblePolicies = (policies ?? []).filter(
    (policy) =>
      policy.status === 'active' &&
      !isTerminalClaimStatusToken(policy.claim_status)
  );

  if (eligiblePolicies.length > 0) {
    await notifyPendingInspectionPolicies({
      supabase,
      orderId,
      orderNumber: order.order_number,
      customerId: order.customer_id,
      merchantId,
      eligiblePolicies,
    });
    return;
  }

  // 2. Option B deferred activation: paid + delivered order with assured items,
  // no active/processing policy yet, and no prior activation nudge.
  const isPaid = String(order.payment_status ?? '').toLowerCase() === 'paid';
  if (!isPaid || order.assurance_activation_reminder_sent_at) {
    return;
  }

  const { data: assuredItems, error: itemsError } = await supabase
    .from('order_items')
    .select('id')
    .eq('order_id', orderId)
    .eq('has_assurance', true);

  if (itemsError) {
    console.error('[ActivateProtection] item lookup failed:', itemsError);
    return;
  }
  if (!assuredItems || assuredItems.length === 0) {
    return;
  }

  const { data: existingPolicies, error: existingError } = await supabase
    .from('order_insurance_policies')
    .select('id')
    .eq('order_id', orderId)
    .in('status', ['active', 'processing']);

  if (existingError) {
    console.error(
      '[ActivateProtection] existing policy check failed:',
      existingError
    );
    return;
  }
  if (existingPolicies && existingPolicies.length > 0) {
    return;
  }

  const customerUserId = await getCustomerUserId(supabase, order.customer_id);
  if (!customerUserId) return;

  const { data: claimedOrder, error: claimOrderError } = await supabase
    .from('orders')
    .update({ assurance_activation_reminder_sent_at: new Date().toISOString() })
    .eq('id', orderId)
    .is('assurance_activation_reminder_sent_at', null)
    .select('id')
    .maybeSingle();

  if (claimOrderError || !claimedOrder) {
    if (claimOrderError) {
      console.error(
        '[ActivateProtection] Option B order claim failed:',
        claimOrderError
      );
    }
    return;
  }

  const releaseOrderClaim = async (message: string) => {
    const { error: releaseError } = await supabase
      .from('orders')
      .update({ assurance_activation_reminder_sent_at: null })
      .eq('id', orderId);
    if (releaseError) {
      console.error(message, releaseError);
    }
  };

  try {
    const result = merchantId
      ? await notifyActivateProtection(
          customerUserId,
          orderId,
          order.order_number,
          { merchantId }
        )
      : await notifyActivateProtection(
          customerUserId,
          orderId,
          order.order_number
        );

    if (result.sent === 0) {
      await releaseOrderClaim(
        '[ActivateProtection] failed to release undelivered Option B claim:'
      );
    }
  } catch (error) {
    console.error('[ActivateProtection] Option B push send failed:', error);
    await releaseOrderClaim(
      '[ActivateProtection] failed to release failed Option B claim:'
    );
  }
}

async function getCustomerUserId(
  supabase: ReturnType<typeof createAdminClient>,
  customerId: string
): Promise<string | null> {
  const { data: customer, error: customerError } = await supabase
    .from('customers')
    .select('user_id')
    .eq('id', customerId)
    .maybeSingle();

  if (customerError) {
    console.error(
      '[ActivateProtection] customer lookup failed:',
      customerError
    );
    return null;
  }
  return customer?.user_id ?? null;
}

async function notifyPendingInspectionPolicies(options: {
  supabase: ReturnType<typeof createAdminClient>;
  orderId: string;
  orderNumber: string;
  customerId: string;
  merchantId?: string;
  eligiblePolicies: Array<{ id: string }>;
}) {
  const {
    supabase,
    orderId,
    orderNumber,
    customerId,
    merchantId,
    eligiblePolicies,
  } = options;

  const customerUserId = await getCustomerUserId(supabase, customerId);
  if (!customerUserId) return;

  const claimedIds: string[] = [];
  for (const policy of eligiblePolicies) {
    const { data: claimed, error: claimError } = await supabase
      .from('order_insurance_policies')
      .update({ activation_reminder_sent_at: new Date().toISOString() })
      .eq('id', policy.id)
      .is('activation_reminder_sent_at', null)
      .select('id')
      .maybeSingle();
    if (claimError) {
      console.error('[ActivateProtection] claim update failed:', claimError);
      continue;
    }
    if (claimed) claimedIds.push(policy.id);
  }
  if (claimedIds.length === 0) return;

  const releaseReminderClaims = async (message: string) => {
    const { error: releaseError } = await supabase
      .from('order_insurance_policies')
      .update({ activation_reminder_sent_at: null })
      .in('id', claimedIds);
    if (releaseError) {
      console.error(message, releaseError);
    }
  };

  let result: Awaited<ReturnType<typeof notifyActivateProtection>>;
  try {
    result = merchantId
      ? await notifyActivateProtection(customerUserId, orderId, orderNumber, {
          merchantId,
        })
      : await notifyActivateProtection(customerUserId, orderId, orderNumber);
  } catch (error) {
    console.error('[ActivateProtection] push send failed:', error);
    await releaseReminderClaims(
      '[ActivateProtection] failed to release failed reminder claim:'
    );
    return;
  }

  if (result.sent === 0) {
    await releaseReminderClaims(
      '[ActivateProtection] failed to release undelivered reminder claim:'
    );
  }
}
