import {
  type CreateManualOrderRequest,
  type CreateManualOrderResponse,
  type ManualOrderDraft,
  MERCHANT_AGENT_CONTRACT_VERSION,
} from '@baci/shared/contracts';
import { z } from 'zod';
import { hasPermission } from '@/lib/api-auth';
import {
  sanitizeEmail,
  sanitizePhone,
  sanitizeText,
} from '@/lib/sanitize-core';
import type { MerchantAgentAuthContext } from './auth-context';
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
