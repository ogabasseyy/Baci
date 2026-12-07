import type {
  ApprovalProposalOutput,
  SelfFulfillOrderInput,
  UpdateOrderStatusInput,
} from '@baci/shared/contracts';
import { evaluateOrderCancelledTransition } from '@/app/api/orders/[id]/evaluate-order-cancelled-transition';
import { hasPermission } from '@/lib/api-auth';
import { sanitizePhone, sanitizeText } from '@/lib/sanitize-core';
import { createMerchantAgentApproval } from './approval-create';
import type { MerchantAgentAuthContext } from './auth-context';
import {
  buildManualOrderDraft,
  createMerchantAgentManualOrder,
} from './order-manual-create';
import {
  getMerchantOrderDetails,
  loadMerchantOrderSnapshot,
} from './order-read-helpers';

export { buildManualOrderDraft, createMerchantAgentManualOrder };

export async function proposeOrderStatusUpdate(
  ctx: MerchantAgentAuthContext,
  input: UpdateOrderStatusInput
): Promise<ApprovalProposalOutput> {
  if (!hasPermission(ctx.access, 'orders', 'edit')) {
    throw new Error('FORBIDDEN_ORDERS_EDIT');
  }

  const order = await getMerchantOrderDetails(ctx, input.orderId);
  const cancelledRejection = evaluateOrderCancelledTransition({
    existingPaymentStatus: order.paymentStatus,
    existingShippingStatus: order.shippingStatus,
    requestedPaymentStatus: undefined,
    requestedShippingStatus: input.targetStatus,
  });
  if (order.isCancelled || cancelledRejection) {
    throw new Error('ORDER_TERMINAL_CANCELLED');
  }
  if (order.shippingStatus === 'returned') {
    throw new Error('ORDER_TERMINAL_RETURNED');
  }
  if (order.shippingStatus === 'delivered') {
    throw new Error('ORDER_ALREADY_DELIVERED');
  }
  if (input.targetStatus === 'processing') {
    if (order.shippingStatus !== 'pending') {
      throw new Error('INVALID_STATUS_TRANSITION');
    }
    if (order.paymentStatus !== 'paid' && !order.isCreditOrder) {
      throw new Error('PAYMENT_REQUIRED');
    }
  }
  if (
    input.targetStatus === 'delivered' &&
    order.shippingStatus !== 'shipped'
  ) {
    throw new Error('ORDER_NOT_SHIPPED');
  }

  const cleanReason = input.reason
    ? sanitizeText(input.reason, 500)
    : undefined;
  const args = cleanReason
    ? {
        orderId: order.id,
        targetStatus: input.targetStatus,
        reason: cleanReason,
      }
    : { orderId: order.id, targetStatus: input.targetStatus };

  return createMerchantAgentApproval(ctx, {
    toolName: 'updateOrderStatus',
    args,
    expectedState: {
      shipping_status: order.shippingStatus,
      payment_status: order.paymentStatus,
      is_cancelled: order.isCancelled,
      updated_at: order.updatedAt,
    },
    displayedDiff: [
      {
        label: 'Order',
        before: `#${order.orderNumber}`,
        after: `#${order.orderNumber}`,
      },
      {
        label: 'Shipping Status',
        before: order.shippingStatus,
        after: input.targetStatus,
      },
      ...(cleanReason
        ? [{ label: 'Reason', before: '—', after: cleanReason }]
        : []),
    ],
    title:
      input.targetStatus === 'cancelled'
        ? `Cancel Order #${order.orderNumber}`
        : `Mark Order #${order.orderNumber} as ${input.targetStatus}`,
    summary: `Update ${order.customerName}'s order from ${order.shippingStatus} to ${input.targetStatus}.`,
    severity: input.targetStatus === 'cancelled' ? 'destructive' : 'normal',
    targetLabel: `Order #${order.orderNumber}`,
    targetId: order.id,
    warnings:
      input.targetStatus === 'cancelled'
        ? [
            'Cancellation triggers stock restoration and automatic refund workflows.',
          ]
        : undefined,
  });
}

export async function proposeSelfFulfillOrder(
  ctx: MerchantAgentAuthContext,
  input: SelfFulfillOrderInput
): Promise<ApprovalProposalOutput> {
  if (!hasPermission(ctx.access, 'orders', 'fulfill')) {
    throw new Error('FORBIDDEN_ORDERS_FULFILL');
  }

  const order = await getMerchantOrderDetails(ctx, input.orderId);
  if (
    order.isCancelled ||
    ['shipped', 'delivered', 'returned'].includes(order.shippingStatus)
  ) {
    throw new Error('ORDER_TERMINAL_OR_SHIPPED');
  }

  const carrierName = input.carrierName
    ? sanitizeText(input.carrierName, 120)
    : 'Self-Delivery';
  const trackingNumber = input.trackingNumber
    ? sanitizeText(input.trackingNumber, 120)
    : undefined;
  const dispatchPhone = input.dispatchPhone
    ? sanitizePhone(input.dispatchPhone)
    : undefined;
  const dispatchNotes = input.dispatchNotes
    ? sanitizeText(input.dispatchNotes, 500)
    : undefined;

  return createMerchantAgentApproval(ctx, {
    toolName: 'selfFulfillOrder',
    args: {
      orderId: order.id,
      carrierName,
      ...(trackingNumber ? { trackingNumber } : {}),
      ...(dispatchPhone ? { dispatchPhone } : {}),
      ...(dispatchNotes ? { dispatchNotes } : {}),
    },
    expectedState: {
      shipping_status: order.shippingStatus,
      payment_status: order.paymentStatus,
      is_cancelled: order.isCancelled,
      updated_at: order.updatedAt,
    },
    displayedDiff: [
      {
        label: 'Order',
        before: `#${order.orderNumber}`,
        after: `#${order.orderNumber}`,
      },
      {
        label: 'Shipping Status',
        before: order.shippingStatus,
        after: 'shipped',
      },
      {
        label: 'Carrier',
        before: order.shippingProvider ?? 'Unassigned',
        after: carrierName,
      },
      ...(trackingNumber
        ? [
            {
              label: 'Tracking',
              before: order.trackingNumber ?? '—',
              after: trackingNumber,
            },
          ]
        : []),
    ],
    title: `Self-Fulfill Order #${order.orderNumber}`,
    summary: `Dispatch ${order.customerName}'s order via ${carrierName}. Any reserved unsubmitted GIGL wallet charge will be released automatically.`,
    severity: 'warning',
    targetLabel: `Order #${order.orderNumber}`,
    targetId: order.id,
  });
}

export async function proposePaymentReminder(
  ctx: MerchantAgentAuthContext,
  orderId: string
): Promise<ApprovalProposalOutput> {
  if (!hasPermission(ctx.access, 'orders', 'edit')) {
    throw new Error('FORBIDDEN_ORDERS_EDIT');
  }

  const { detail: order, rawShippingStatus } = await loadMerchantOrderSnapshot(
    ctx,
    orderId
  );
  if (order.isCancelled) throw new Error('ORDER_TERMINAL_CANCELLED');
  if (['paid', 'refunded'].includes(order.paymentStatus)) {
    throw new Error('ORDER_ALREADY_PAID');
  }

  const balanceDue = Math.max(0, order.total - order.amountPaid);

  return createMerchantAgentApproval(ctx, {
    toolName: 'sendPaymentReminder',
    args: { orderId: order.id },
    expectedState: {
      payment_status: order.paymentStatus,
      shipping_status: rawShippingStatus,
      is_cancelled: order.isCancelled,
      customer_email: order.customerEmail ?? '',
      updated_at: order.updatedAt,
    },
    displayedDiff: [
      {
        label: 'Order',
        before: `#${order.orderNumber}`,
        after: `#${order.orderNumber}`,
      },
      {
        label: 'Balance Due',
        before: `${order.currency} ${balanceDue.toLocaleString()}`,
        after: 'Payment reminder + link',
      },
      {
        label: 'Recipient',
        before:
          order.customerEmail ?? order.customerPhone ?? 'No email on file',
        after: order.customerEmail
          ? 'Email + WhatsApp share link'
          : 'WhatsApp share link',
      },
    ],
    title: `Send Payment Reminder for #${order.orderNumber}`,
    summary: `Send payment reminder to ${order.customerName} for ${order.currency} ${balanceDue.toLocaleString()}.`,
    severity: 'normal',
    targetLabel: `Order #${order.orderNumber}`,
    targetId: order.id,
  });
}
