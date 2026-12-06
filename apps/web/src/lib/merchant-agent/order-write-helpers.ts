import {
  type ApprovalProposalOutput,
  type CreateManualOrderRequest,
  type CreateManualOrderResponse,
  type ManualOrderDraft,
  MERCHANT_AGENT_CONTRACT_VERSION,
  type SelfFulfillOrderInput,
  type UpdateOrderStatusInput,
} from '@baci/shared/contracts';
import { z } from 'zod';
import { evaluateOrderCancelledTransition } from '@/app/api/orders/[id]/evaluate-order-cancelled-transition';
import { hasPermission } from '@/lib/api-auth';
import {
  sanitizeEmail,
  sanitizePhone,
  sanitizeText,
} from '@/lib/sanitize-core';
import { createMerchantAgentApproval } from './approval-create';
import type { MerchantAgentAuthContext } from './auth-context';
import {
  getMerchantOrderDetails,
  loadMerchantOrderSnapshot,
} from './order-read-helpers';
import { signMerchantAgentServerProof } from './server-proof';

const createOrderRpcResultSchema = z.discriminatedUnion('outcome', [
  z.object({
    outcome: z.literal('conflict'),
    error_code: z.string().optional(),
  }),
  z.object({
    outcome: z.enum(['created', 'replay']),
    response: z.object({
      orderId: z.string().uuid(),
      orderNumber: z.string().min(1),
      total: z.coerce.number(),
      amountPaid: z.coerce.number(),
      paymentStatus: z.string().min(1),
      shippingStatus: z.string().min(1),
    }),
  }),
]);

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

export function buildManualOrderDraft(
  ctx: MerchantAgentAuthContext,
  draft: Omit<ManualOrderDraft, 'contractVersion'>
): ManualOrderDraft {
  return {
    ...draft,
    contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
    currency: draft.currency || ctx.merchantMeta.currency,
  };
}

export async function createMerchantAgentManualOrder(
  ctx: MerchantAgentAuthContext,
  request: CreateManualOrderRequest
): Promise<
  | { ok: true; data: CreateManualOrderResponse }
  | { ok: false; status: number; code: string; error: string }
> {
  if (!hasPermission(ctx.access, 'orders', 'create')) {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN',
      error: 'Missing orders:create permission',
    };
  }

  const orderPayload: Record<string, unknown> = {
    branch_id: request.branchId ?? null,
    currency: request.currency || ctx.merchantMeta.currency,
    customer_email: request.customerEmail
      ? sanitizeEmail(request.customerEmail)
      : null,
    customer_id: request.customerId ?? null,
    customer_name: sanitizeText(request.customerName, 160),
    customer_phone: request.customerPhone
      ? sanitizePhone(request.customerPhone)
      : null,
    discount_amount: request.discountAmount,
    notes: request.notes ? sanitizeText(request.notes, 1000) : null,
    payment_method: request.paymentMethod ?? null,
    payment_status: request.paymentStatus,
    shipping_fee: request.shippingFee,
    source: 'physical',
    tax_amount: request.taxAmount,
    ...(request.partialAmount !== undefined
      ? { partial_amount: request.partialAmount }
      : {}),
  };

  const itemsPayload = request.items.map((item) => ({
    condition: item.condition ? sanitizeText(item.condition, 40) : null,
    item_description: item.itemDescription
      ? sanitizeText(item.itemDescription, 300)
      : null,
    name: sanitizeText(item.name, 200),
    price: item.price,
    product_id: item.productId ?? null,
    quantity: item.quantity,
    variant_id: item.variantId ?? null,
    variant_name: item.variantName ? sanitizeText(item.variantName, 120) : null,
  }));

  const serverProof = signMerchantAgentServerProof({
    action: 'create_order',
    merchantId: ctx.merchantId,
    userId: ctx.userId,
    payload: { items: itemsPayload, order: orderPayload },
  });

  const { data, error } = await ctx.supabase.rpc(
    'create_merchant_manual_order_idempotent',
    {
      p_merchant_id: ctx.merchantId,
      p_idempotency_key: request.idempotencyKey,
      p_order_payload: orderPayload,
      p_items: itemsPayload,
      p_server_proof: serverProof,
    }
  );

  if (error) {
    const code = error.code ?? '';
    const status =
      code === '42501'
        ? 403
        : code === '23505'
          ? 409
          : code.startsWith('22') ||
              code === '23502' ||
              code === '23503' ||
              code === '23514'
            ? 400
            : 503;
    return {
      ok: false,
      status,
      code: code || 'ORDER_CREATE_FAILED',
      error: error.message,
    };
  }

  const parsed = createOrderRpcResultSchema.safeParse(data);
  if (!parsed.success) {
    return {
      ok: false,
      status: 500,
      code: 'ORDER_CREATE_FAILED',
      error: 'Unexpected RPC response',
    };
  }

  if (parsed.data.outcome === 'conflict') {
    return {
      ok: false,
      status: 409,
      code: parsed.data.error_code || 'IDEMPOTENCY_KEY_CONFLICT',
      error:
        'This idempotency key was already used with different order details.',
    };
  }

  return {
    ok: true,
    data: {
      outcome: parsed.data.outcome,
      orderId: parsed.data.response.orderId,
      orderNumber: parsed.data.response.orderNumber,
      total: parsed.data.response.total,
      amountPaid: parsed.data.response.amountPaid,
      paymentStatus: parsed.data.response.paymentStatus,
      shippingStatus: parsed.data.response.shippingStatus,
    },
  };
}
