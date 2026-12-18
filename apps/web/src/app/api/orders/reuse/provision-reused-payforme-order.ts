import { after } from 'next/server';
import { deliverClaimedImmediateOrderNotification } from '@/lib/immediate-order/deliver-claimed-notification';
import { queueMerchantOrderNotifications } from '@/lib/immediate-order/merchant-notifications';
import { claimImmediateOrderNotificationWithProof } from '@/lib/immediate-order/notification-claim';
import type { PreResponsePayformeProvisioning } from '@/lib/immediate-order/notification-context';
import { provisionPreResponsePayformeDva } from '@/lib/immediate-order/payforme-dva';
import { logger } from '@/lib/logger';
import type { createClient } from '@/lib/supabase/server';
import {
  asTrimmedString,
  buildReusedPayformeNotificationContext,
  MERCHANT_REUSE_NOTIFICATION_COLUMNS,
  type ReusedPayformeMerchantRow,
  type TrackingPayformeOrderRow,
} from './build-reused-payforme-context';

interface ProvisionReusedPayformeOrderInput {
  supabase: ReturnType<typeof createClient>;
  order: Record<string, unknown> & {
    id: string;
    tracking_token?: string | null;
  };
  merchantId: string;
  customerEmail: string;
  trackingToken: string;
}

export async function provisionReusedPayformeOrder({
  supabase,
  order,
  merchantId,
  customerEmail,
  trackingToken,
}: ProvisionReusedPayformeOrderInput): Promise<void> {
  if (
    typeof supabase.from !== 'function' ||
    typeof supabase.rpc !== 'function'
  ) {
    return;
  }

  try {
    const resolvedTrackingToken =
      asTrimmedString(order.tracking_token) ?? trackingToken.trim();
    const { data: merchantRow, error: merchantError } = await supabase
      .from('merchants')
      .select(MERCHANT_REUSE_NOTIFICATION_COLUMNS)
      .eq('id', merchantId)
      .maybeSingle();

    if (merchantError || !merchantRow) {
      logger.warn({
        message: 'Pay for Me reuse skipped: merchant lookup failed',
        orderId: order.id,
        merchantId,
        error: merchantError?.message ?? null,
      });
      return;
    }

    const merchant = merchantRow as unknown as ReusedPayformeMerchantRow;
    if (!merchant.business_name || !merchant.slug) {
      return;
    }

    const { data: trackedRows, error: trackingError } = await supabase.rpc(
      'get_order_tracking',
      {
        p_merchant_slug: merchant.slug,
        p_order_id: null,
        p_order_number: null,
        p_email: null,
        p_tracking_token: resolvedTrackingToken,
      }
    );
    const trackedOrder = (
      Array.isArray(trackedRows) ? trackedRows[0] : trackedRows
    ) as TrackingPayformeOrderRow | null;

    if (trackingError || !trackedOrder || trackedOrder.id !== order.id) {
      logger.warn({
        message: 'Pay for Me reuse skipped: tracking lookup failed',
        orderId: order.id,
        error: trackingError?.message ?? null,
      });
      return;
    }

    const built = buildReusedPayformeNotificationContext({
      supabase,
      merchant,
      merchantId,
      order,
      trackedOrder,
      customerEmail,
      trackingToken: resolvedTrackingToken,
    });

    const preResponsePayforme: PreResponsePayformeProvisioning =
      built.existingVirtualAccount
        ? { virtualAccount: built.existingVirtualAccount, attempted: true }
        : await provisionPreResponsePayformeDva(built.notificationCtx);

    if (preResponsePayforme.virtualAccount) {
      order.virtual_account = preResponsePayforme.virtualAccount;
    }

    const notificationClaim = await claimImmediateOrderNotificationWithProof(
      supabase,
      order.id,
      resolvedTrackingToken
    );
    if (notificationClaim.shouldDeliver) {
      const delivery = {
        notificationCtx: built.notificationCtx,
        orderId: order.id,
        effectivePaymentMethod: 'payforme',
        claimToken: notificationClaim.claimToken,
        preResponsePayforme,
      };
      after(async () => {
        await deliverClaimedImmediateOrderNotification(delivery);
      });
    }

    queueMerchantOrderNotifications({
      supabase,
      merchantId,
      orderId: order.id,
      orderNumber: built.orderNum,
      customerName: built.customerName,
      orderTotal: built.orderTotal,
      orderCurrency: built.orderCurrency,
      paymentMethod: 'payforme',
      paymentStatus: built.paymentStatus,
      invoiceBalanceDue: built.amountDueToGateway,
      isWalletFullyPaid: false,
    });
  } catch (error) {
    logger.error({
      message: 'Unexpected error preparing reused Pay for Me order',
      orderId: order.id,
      error: error instanceof Error ? error.message : error,
    });
  }
}
