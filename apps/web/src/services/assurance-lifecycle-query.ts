import type { SupabaseClient } from '@supabase/supabase-js';
import {
  type AssuranceEdgeFlag,
  type AssuranceLifecycleKpis,
  type AssuranceLifecycleRow,
  type AssuranceLifecycleSnapshot,
  type AssuranceReminderChip,
  classifyPolicyRow,
  daysBetween,
  fetchAllPages,
  loadShipmentDeliveryDates,
  type OrderJoinRow,
  type PolicyQueryRow,
} from './assurance-lifecycle-types';
import { formatDeviceLabel } from './insurance-expiry-reminder-delivery';

export type {
  AssuranceEdgeFlag,
  AssuranceLifecycleKpis,
  AssuranceLifecycleRow,
  AssuranceLifecycleSnapshot,
  AssuranceLifecycleStage,
  AssuranceReminderChip,
} from './assurance-lifecycle-types';

interface AssuredItemRow {
  id: string;
  order_id: string;
  name: string;
  orders: OrderJoinRow | OrderJoinRow[] | null;
}

const DELIVERED_STATUSES = new Set(['delivered', 'completed']);
const TRANSIT_STATUSES = new Set([
  'pending',
  'processing',
  'booked',
  'pickup_scheduled',
  'picked_up',
  'shipped',
  'in_transit',
  'out_for_delivery',
]);
const ACTIVATED_HISTORY_STATUSES = new Set([
  'active',
  'processing',
  'claimed',
  'expired',
  'cancelled',
]);
const MISSING_ORDER_CHUNK_SIZE = 200;

/** Loads all merchant assurance policies, unactivated paid items, and reminder events. */
export async function getMerchantAssuranceLifecycleSnapshot(
  supabase: SupabaseClient,
  merchantId: string,
  now = new Date()
): Promise<AssuranceLifecycleSnapshot> {
  const [policies, assuredItems, eventsRes] = await Promise.all([
    fetchAllPages<PolicyQueryRow>((from, to) =>
      supabase
        .from('order_insurance_policies')
        .select(
          'id, order_id, order_item_id, customer_id, customer_name, customer_email, customer_phone, mycover_policy_number, status, inspection_status, inspection_link, claim_status, claim_stage, claim_link, certificate_url, policy_expiry_date, activation_failure_reason, source, items_insured, created_at'
        )
        .eq('merchant_id', merchantId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to)
    ),
    fetchAllPages<AssuredItemRow>((from, to) =>
      supabase
        .from('order_items')
        .select(
          'id, order_id, name, orders!inner(id, order_number, customer_id, customer_name, customer_email, customer_phone, payment_status, shipping_status, delivered_at, created_at)'
        )
        .eq('has_assurance', true)
        .eq('orders.merchant_id', merchantId)
        .eq('orders.payment_status', 'paid')
        .order('id', { ascending: true })
        .range(from, to)
    ),
    supabase
      .from('assurance_lifecycle_events')
      .select(
        'id, policy_id, order_item_id, event_type, channel, status, created_at'
      )
      .eq('merchant_id', merchantId)
      .order('created_at', { ascending: false })
      .limit(500),
  ]);

  if (eventsRes.error) throw new Error(eventsRes.error.message);

  const remindersByPolicy = new Map<string, AssuranceReminderChip[]>();
  const remindersByItem = new Map<string, AssuranceReminderChip[]>();
  for (const ev of eventsRes.data ?? []) {
    const chip: AssuranceReminderChip = {
      id: ev.id,
      eventType: ev.event_type,
      channel: ev.channel,
      status: ev.status,
      createdAt: ev.created_at,
    };
    if (ev.policy_id) {
      remindersByPolicy.set(ev.policy_id, [
        ...(remindersByPolicy.get(ev.policy_id) ?? []),
        chip,
      ]);
    }
    if (ev.order_item_id) {
      remindersByItem.set(ev.order_item_id, [
        ...(remindersByItem.get(ev.order_item_id) ?? []),
        chip,
      ]);
    }
  }

  const orderById = new Map<string, OrderJoinRow>();
  const coveredItemIds = new Set<string>();
  const coveredLegacyOrderIds = new Set<string>();

  for (const item of assuredItems) {
    const order = Array.isArray(item.orders) ? item.orders[0] : item.orders;
    if (order?.id) orderById.set(order.id, order);
  }

  const missingOrderIds = Array.from(
    new Set(
      policies
        .map((p) => p.order_id)
        .filter(
          (id): id is string =>
            typeof id === 'string' && id.length > 0 && !orderById.has(id)
        )
    )
  );
  for (let i = 0; i < missingOrderIds.length; i += MISSING_ORDER_CHUNK_SIZE) {
    const chunk = missingOrderIds.slice(i, i + MISSING_ORDER_CHUNK_SIZE);
    const ordersRes = await supabase
      .from('orders')
      .select(
        'id, order_number, customer_id, customer_name, customer_email, customer_phone, payment_status, shipping_status, delivered_at, created_at'
      )
      .eq('merchant_id', merchantId)
      .in('id', chunk);
    if (ordersRes.error) throw new Error(ordersRes.error.message);
    for (const order of (ordersRes.data ?? []) as OrderJoinRow[]) {
      orderById.set(order.id, order);
    }
  }

  const shipmentDeliveredAtByOrderId = await loadShipmentDeliveryDates(
    supabase,
    orderById.values(),
    DELIVERED_STATUSES
  );

  const rows: AssuranceLifecycleRow[] = [];
  for (const p of policies) {
    const statusLower = (p.status ?? '').toLowerCase();
    if (ACTIVATED_HISTORY_STATUSES.has(statusLower)) {
      if (p.order_item_id) coveredItemIds.add(p.order_item_id);
      else if (p.order_id) coveredLegacyOrderIds.add(p.order_id);
    }
    const order = p.order_id ? orderById.get(p.order_id) : undefined;
    const isOrderDelivered = p.order_id
      ? DELIVERED_STATUSES.has((order?.shipping_status ?? '').toLowerCase())
      : true;
    const resolvedDeliveredAt =
      order?.delivered_at ??
      (order?.id ? (shipmentDeliveredAtByOrderId.get(order.id) ?? null) : null);
    const deliveredIso = isOrderDelivered ? resolvedDeliveredAt : null;
    const { stage, edgeFlags, daysRemaining } = classifyPolicyRow(
      p,
      order,
      now
    );

    rows.push({
      rowKey: `pol:${p.id}`,
      policyId: p.id,
      orderId: p.order_id,
      orderItemId: p.order_item_id,
      orderNumber: order?.order_number ?? null,
      customerId: p.customer_id || order?.customer_id || null,
      customerName:
        p.customer_name?.trim() || order?.customer_name?.trim() || 'Customer',
      customerEmail: p.customer_email || order?.customer_email || null,
      customerPhone: p.customer_phone || order?.customer_phone || null,
      deviceLabel: formatDeviceLabel(p.items_insured),
      policyNumber: p.mycover_policy_number,
      policyStatus: p.status,
      inspectionStatus: p.inspection_status,
      inspectionLink: p.inspection_link,
      claimStatus: p.claim_status,
      claimStage: p.claim_stage,
      claimLink: p.claim_link,
      certificateUrl: p.certificate_url,
      policyExpiryDate: p.policy_expiry_date,
      daysRemaining,
      orderDelivered: isOrderDelivered,
      deliveredAt: resolvedDeliveredAt,
      daysSinceDelivery: isOrderDelivered
        ? daysBetween(now, deliveredIso)
        : null,
      daysSincePolicyCreated: daysBetween(now, p.created_at),
      failureReason: p.activation_failure_reason,
      source: p.source,
      stage,
      edgeFlags,
      reminders: [
        ...(remindersByPolicy.get(p.id) ?? []),
        ...(p.order_item_id
          ? (remindersByItem.get(p.order_item_id) ?? [])
          : []),
      ],
    });
  }

  for (const item of assuredItems) {
    if (
      coveredItemIds.has(item.id) ||
      coveredLegacyOrderIds.has(item.order_id)
    ) {
      continue;
    }
    const order = Array.isArray(item.orders) ? item.orders[0] : item.orders;
    if (!order) continue;
    const shipStatus = (order.shipping_status ?? '').toLowerCase();
    const isDelivered = DELIVERED_STATUSES.has(shipStatus);
    const isTransit = TRANSIT_STATUSES.has(shipStatus);
    if (!isDelivered && !isTransit) continue;

    const resolvedDeliveredAt =
      order.delivered_at ?? shipmentDeliveredAtByOrderId.get(order.id) ?? null;
    const daysSinceDelivery = isDelivered
      ? daysBetween(now, resolvedDeliveredAt)
      : null;
    const edgeFlags: AssuranceEdgeFlag[] =
      daysSinceDelivery !== null && daysSinceDelivery >= 14
        ? ['stale_unactivated_14d']
        : [];

    rows.push({
      rowKey: `item:${item.id}`,
      policyId: null,
      orderId: order.id,
      orderItemId: item.id,
      orderNumber: order.order_number,
      customerId: order.customer_id ?? null,
      customerName: order.customer_name?.trim() || 'Customer',
      customerEmail: order.customer_email,
      customerPhone: order.customer_phone,
      deviceLabel: item.name || 'Insured Device',
      policyNumber: null,
      policyStatus: null,
      inspectionStatus: null,
      inspectionLink: null,
      claimStatus: null,
      claimStage: null,
      claimLink: null,
      certificateUrl: null,
      policyExpiryDate: null,
      daysRemaining: null,
      orderDelivered: isDelivered,
      deliveredAt: resolvedDeliveredAt,
      daysSinceDelivery,
      daysSincePolicyCreated: null,
      failureReason: null,
      source: 'order_item',
      stage: isDelivered ? 'needs_activation' : 'in_transit',
      edgeFlags,
      reminders: remindersByItem.get(item.id) ?? [],
    });
  }

  const kpis: AssuranceLifecycleKpis = {
    needsActivation: rows.filter((r) => r.stage === 'needs_activation').length,
    pendingInspection: rows.filter((r) => r.stage === 'pending_inspection')
      .length,
    activeClaims: rows.filter((r) => r.stage === 'active_claims').length,
    expiringSoon: rows.filter((r) => r.stage === 'expiring_soon').length,
    activePolicies: rows.filter(
      (r) => r.policyStatus === 'active' || r.policyStatus === 'claimed'
    ).length,
    inTransit: rows.filter((r) => r.stage === 'in_transit').length,
    needsAttention: rows.filter(
      (r) => r.stage === 'needs_attention' || r.edgeFlags.length > 0
    ).length,
  };

  return { kpis, rows };
}
