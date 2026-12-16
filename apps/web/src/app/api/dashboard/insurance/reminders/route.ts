import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticateApiRequest } from '@/lib/api-auth';
import { hasPermission } from '@/lib/api-permissions';
import { checkCsrfProtection } from '@/lib/csrf';
import {
  getMerchantForApiRequest,
  toUserAccess,
} from '@/lib/get-merchant-for-api-request';
import { logger } from '@/lib/logger';
import {
  resolveMerchantAssuranceContext,
  sendActivationReminder,
  sendInspectionStatusNotification,
  sendTargetedExpiryReminder,
} from '@/services/assurance-lifecycle-notifications';
import { formatDeviceLabel } from '@/services/insurance-expiry-reminder-delivery';

const manualReminderSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('activation'),
    orderId: z.string().uuid(),
    orderItemId: z.string().uuid(),
  }),
  z.object({
    kind: z.literal('inspection'),
    policyId: z.string().uuid(),
  }),
  z.object({
    kind: z.literal('expiry'),
    policyId: z.string().uuid(),
  }),
]);

/** Sends a manual single-customer Assurance lifecycle reminder (orders:edit + CSRF). */
export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request);
    if (auth.error || !auth.user || !auth.supabase) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { valid, response } = await checkCsrfProtection(request);
    if (!valid) return response as NextResponse;

    const merchantContext = await getMerchantForApiRequest(
      auth.supabase,
      auth.user.id
    );
    if (!merchantContext) {
      return NextResponse.json(
        { error: 'Merchant not found' },
        { status: 403 }
      );
    }

    const access = toUserAccess(merchantContext);
    if (!hasPermission(access, 'orders', 'edit')) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const rawBody = await request.json().catch(() => null);
    const parsed = manualReminderSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid reminder request', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const merchantId = merchantContext.merchantId;
    const context = await resolveMerchantAssuranceContext(
      auth.supabase,
      merchantId
    );
    if (!context) {
      return NextResponse.json(
        { error: 'Merchant settings unavailable' },
        { status: 404 }
      );
    }

    const payload = parsed.data;
    if (payload.kind === 'activation') {
      const { data: item, error } = await auth.supabase
        .from('order_items')
        .select(
          'id, name, order_id, orders!inner(id, merchant_id, order_number, customer_id, customer_name, customer_email)'
        )
        .eq('id', payload.orderItemId)
        .eq('order_id', payload.orderId)
        .eq('orders.merchant_id', merchantId)
        .maybeSingle();

      if (error || !item) {
        return NextResponse.json(
          { error: 'Order item not found' },
          { status: 404 }
        );
      }
      const order = Array.isArray(item.orders) ? item.orders[0] : item.orders;
      if (!order) {
        return NextResponse.json({ error: 'Order not found' }, { status: 404 });
      }
      const res = await sendActivationReminder({
        supabase: auth.supabase,
        context,
        cadence: 'manual',
        orderId: payload.orderId,
        orderItemId: payload.orderItemId,
        orderNumber: order.order_number || payload.orderId.slice(0, 8),
        customerId: order.customer_id,
        customerEmail: order.customer_email,
        customerName: order.customer_name,
        deviceLabel: item.name || 'Insured Device',
      });
      return NextResponse.json({ success: res.sent, ...res });
    }

    const { data: policy, error } = await auth.supabase
      .from('order_insurance_policies')
      .select(
        'id, order_id, customer_id, customer_email, customer_name, mycover_policy_number, inspection_status, inspection_link, policy_expiry_date, items_insured'
      )
      .eq('id', payload.policyId)
      .eq('merchant_id', merchantId)
      .maybeSingle();

    if (error || !policy) {
      return NextResponse.json({ error: 'Policy not found' }, { status: 404 });
    }

    if (payload.kind === 'inspection') {
      const res = await sendInspectionStatusNotification({
        supabase: auth.supabase,
        context,
        policyId: policy.id,
        orderId: policy.order_id,
        mode: policy.inspection_status === 'failed' ? 'retake' : 'pending',
        cadenceKey: 'manual',
        customerId: policy.customer_id,
        customerEmail: policy.customer_email,
        customerName: policy.customer_name,
        policyNumber: policy.mycover_policy_number || 'Active Policy',
        deviceLabel: formatDeviceLabel(policy.items_insured),
        inspectionUrl: policy.inspection_link,
      });
      return NextResponse.json({ success: res.sent, ...res });
    }

    const expiryIso = policy.policy_expiry_date ?? new Date().toISOString();
    const daysRemaining = Math.max(
      0,
      Math.ceil((Date.parse(expiryIso) - Date.now()) / (24 * 60 * 60 * 1000))
    );
    const res = await sendTargetedExpiryReminder({
      supabase: auth.supabase,
      context,
      policyId: policy.id,
      orderId: policy.order_id,
      cadence: 'manual',
      customerId: policy.customer_id,
      customerEmail: policy.customer_email,
      customerName: policy.customer_name,
      policyNumber: policy.mycover_policy_number || 'Active Policy',
      deviceLabel: formatDeviceLabel(policy.items_insured),
      expiryDate: expiryIso,
      daysRemaining,
    });
    return NextResponse.json({ success: res.sent, ...res });
  } catch (error) {
    logger.error({
      message: 'Failed sending manual Assurance lifecycle reminder',
      error,
    });
    return NextResponse.json(
      { error: 'Failed to send Assurance reminder' },
      { status: 500 }
    );
  }
}
