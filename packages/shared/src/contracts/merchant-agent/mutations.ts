import { z } from 'zod';
import {
  MERCHANT_AGENT_CONTRACT_VERSION,
  productTrackingModeSchema,
} from './context';

export const agentApprovalToolNameSchema = z.enum([
  'updateOrderStatus',
  'selfFulfillOrder',
  'sendPaymentReminder',
  'adjustProductStockOrPrice',
]);
export type AgentApprovalToolName = z.infer<typeof agentApprovalToolNameSchema>;

export const updateOrderStatusInputSchema = z.strictObject({
  orderId: z.string().uuid(),
  targetStatus: z.enum(['processing', 'delivered', 'cancelled']),
  reason: z.string().trim().max(500).optional(),
});
export type UpdateOrderStatusInput = z.infer<
  typeof updateOrderStatusInputSchema
>;

export const selfFulfillOrderInputSchema = z.strictObject({
  orderId: z.string().uuid(),
  carrierName: z.string().trim().min(1).max(120).optional(),
  trackingNumber: z.string().trim().max(120).optional(),
  dispatchPhone: z.string().trim().max(40).optional(),
  dispatchNotes: z.string().trim().max(500).optional(),
});
export type SelfFulfillOrderInput = z.infer<typeof selfFulfillOrderInputSchema>;

export const sendPaymentReminderInputSchema = z.strictObject({
  orderId: z.string().uuid(),
});
export type SendPaymentReminderInput = z.infer<
  typeof sendPaymentReminderInputSchema
>;

// Phase 1 simple-product-only contract (no variantId allowed).
export const adjustProductStockOrPriceInputSchema = z
  .strictObject({
    productId: z.string().uuid(),
    newPrice: z.number().finite().min(0).max(1_000_000_000).optional(),
    newStock: z.number().int().min(0).max(1_000_000).optional(),
    stockDelta: z.number().int().min(-100_000).max(100_000).optional(),
  })
  .refine(
    (v) =>
      v.newPrice !== undefined ||
      v.newStock !== undefined ||
      v.stockDelta !== undefined,
    {
      message: 'Provide newPrice, newStock, or stockDelta',
    }
  )
  .refine((v) => !(v.newStock !== undefined && v.stockDelta !== undefined), {
    message: 'Provide either newStock or stockDelta, not both',
  });
export type AdjustProductStockOrPriceInput = z.infer<
  typeof adjustProductStockOrPriceInputSchema
>;

export const approvalDiffFieldSchema = z.object({
  label: z.string().min(1).max(80),
  before: z.string().max(240),
  after: z.string().max(240),
});
export type ApprovalDiffField = z.infer<typeof approvalDiffFieldSchema>;

export const approvalProposalOutputSchema = z.object({
  contractVersion: z.literal(MERCHANT_AGENT_CONTRACT_VERSION),
  approvalId: z.string().uuid(),
  toolName: agentApprovalToolNameSchema,
  title: z.string().min(1).max(140),
  summary: z.string().min(1).max(400),
  severity: z.enum(['normal', 'warning', 'destructive']),
  targetLabel: z.string().min(1).max(160),
  targetId: z.string().uuid(),
  diff: z.array(approvalDiffFieldSchema).min(1).max(8),
  warnings: z.array(z.string().max(240)).max(4).optional(),
  expiresAt: z.string(),
});
export type ApprovalProposalOutput = z.infer<
  typeof approvalProposalOutputSchema
>;

export const executeApprovalRequestSchema = z.strictObject({
  idempotencyKey: z.string().uuid(),
});
export type ExecuteApprovalRequest = z.infer<
  typeof executeApprovalRequestSchema
>;

export const executeApprovalResponseSchema = z.object({
  outcome: z.enum([
    'executed',
    'replayed',
    'stale',
    'expired',
    'already_finalized',
    'in_progress',
    'delivery_uncertain',
    'invalid_transition',
    'invalid_operation',
    'not_found',
  ]),
  errorCode: z.string().optional(),
  message: z.string().optional(),
  receipt: z.record(z.string(), z.unknown()).optional(),
  currentState: z.record(z.string(), z.unknown()).optional(),
  whatsappShareUrl: z.string().url().optional(),
  paymentLink: z.string().url().optional(),
});
export type ExecuteApprovalResponse = z.infer<
  typeof executeApprovalResponseSchema
>;

export const rejectApprovalResponseSchema = z.object({
  outcome: z.enum(['rejected', 'already_finalized', 'not_found']),
  status: z.string().optional(),
});
export type RejectApprovalResponse = z.infer<
  typeof rejectApprovalResponseSchema
>;

export const manualOrderDraftItemSchema = z.strictObject({
  productId: z.string().uuid().nullable().optional(),
  variantId: z.string().uuid().nullable().optional(),
  variantName: z.string().trim().max(120).nullable().optional(),
  name: z.string().trim().min(1).max(200),
  quantity: z.number().int().min(1).max(10_000),
  price: z.number().finite().min(0).max(1_000_000_000),
  condition: z.string().trim().max(40).nullable().optional(),
  itemDescription: z.string().trim().max(300).nullable().optional(),
});
export type ManualOrderDraftItem = z.infer<typeof manualOrderDraftItemSchema>;

export const manualOrderDraftSchema = z.object({
  contractVersion: z.literal(MERCHANT_AGENT_CONTRACT_VERSION),
  customerId: z.string().uuid().nullable().optional(),
  customerName: z.string().trim().min(1).max(160),
  customerEmail: z.string().trim().email().nullable().optional(),
  customerPhone: z.string().trim().max(40).nullable().optional(),
  branchId: z.string().uuid().nullable().optional(),
  branchName: z.string().trim().max(120).nullable().optional(),
  currency: z.string().trim().min(3).max(6).default('NGN'),
  paymentStatus: z.enum(['unpaid', 'partially_paid', 'paid']).default('unpaid'),
  partialAmount: z.number().finite().positive().optional(),
  paymentMethod: z
    .enum(['cash', 'bank_transfer', 'pos', 'card', 'paystack', 'other'])
    .nullable()
    .optional(),
  discountAmount: z.number().finite().min(0).default(0),
  shippingFee: z.number().finite().min(0).default(0),
  taxAmount: z.number().finite().min(0).default(0),
  notes: z.string().trim().max(1000).nullable().optional(),
  items: z.array(manualOrderDraftItemSchema).min(1).max(50),
});
export type ManualOrderDraft = z.infer<typeof manualOrderDraftSchema>;

export const createManualOrderRequestSchema = z.strictObject({
  idempotencyKey: z.string().uuid(),
  customerId: z.string().uuid().nullable().optional(),
  customerName: z.string().trim().min(1).max(160),
  customerEmail: z.string().trim().email().nullable().optional(),
  customerPhone: z.string().trim().max(40).nullable().optional(),
  branchId: z.string().uuid().nullable().optional(),
  currency: z.string().trim().min(3).max(6).default('NGN'),
  paymentStatus: z.enum(['unpaid', 'partially_paid', 'paid']).default('unpaid'),
  partialAmount: z.number().finite().positive().optional(),
  paymentMethod: z
    .enum(['cash', 'bank_transfer', 'pos', 'card', 'paystack', 'other'])
    .nullable()
    .optional(),
  discountAmount: z.number().finite().min(0).default(0),
  shippingFee: z.number().finite().min(0).default(0),
  taxAmount: z.number().finite().min(0).default(0),
  notes: z.string().trim().max(1000).nullable().optional(),
  items: z.array(manualOrderDraftItemSchema).min(1).max(50),
});
export type CreateManualOrderRequest = z.infer<
  typeof createManualOrderRequestSchema
>;

export const createManualOrderResponseSchema = z.object({
  outcome: z.enum(['created', 'replay']),
  orderId: z.string().uuid(),
  orderNumber: z.string(),
  total: z.number().nonnegative(),
  amountPaid: z.number().nonnegative(),
  paymentStatus: z.string(),
  shippingStatus: z.string(),
});
export type CreateManualOrderResponse = z.infer<
  typeof createManualOrderResponseSchema
>;

export const productDraftSchema = z.object({
  contractVersion: z.literal(MERCHANT_AGENT_CONTRACT_VERSION),
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(4000).default(''),
  price: z.number().finite().min(0).max(1_000_000_000),
  compareAtPrice: z
    .number()
    .finite()
    .min(0)
    .max(1_000_000_000)
    .nullable()
    .optional(),
  costPrice: z
    .number()
    .finite()
    .min(0)
    .max(1_000_000_000)
    .nullable()
    .optional(),
  stockQuantity: z.number().int().min(0).max(1_000_000).default(1),
  manageStock: z.boolean().default(true),
  lowStockThreshold: z.number().int().min(0).max(100_000).default(5),
  sku: z.string().trim().max(100).nullable().optional(),
  brand: z.string().trim().max(120).nullable().optional(),
  categoryId: z.string().uuid().nullable().optional(),
  categoryName: z.string().trim().max(120).nullable().optional(),
  condition: z.enum(['new', 'used', 'open_box']).default('new'),
  status: z.enum(['draft', 'active']).default('draft'),
  currency: z.string().trim().min(3).max(6).default('NGN'),
  hasPhotoAttached: z.boolean().default(false),
  trackingMode: productTrackingModeSchema.default('count'),
});
export type ProductDraft = z.infer<typeof productDraftSchema>;

export const createAgentProductRequestSchema = z.strictObject({
  idempotencyKey: z.string().uuid(),
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(4000).default(''),
  price: z.number().finite().min(0).max(1_000_000_000),
  compareAtPrice: z
    .number()
    .finite()
    .min(0)
    .max(1_000_000_000)
    .nullable()
    .optional(),
  costPrice: z
    .number()
    .finite()
    .min(0)
    .max(1_000_000_000)
    .nullable()
    .optional(),
  stockQuantity: z.number().int().min(0).max(1_000_000).default(1),
  manageStock: z.boolean().default(true),
  lowStockThreshold: z.number().int().min(0).max(100_000).default(5),
  sku: z.string().trim().max(100).nullable().optional(),
  brand: z.string().trim().max(120).nullable().optional(),
  categoryId: z.string().uuid().nullable().optional(),
  condition: z.enum(['new', 'used', 'open_box']).default('new'),
  status: z.enum(['draft', 'active']).default('draft'),
  imageUrls: z.array(z.string().url()).max(5).default([]),
});
export type CreateAgentProductRequest = z.infer<
  typeof createAgentProductRequestSchema
>;

export const createAgentProductResponseSchema = z.object({
  outcome: z.enum(['created', 'replay']),
  productId: z.string().uuid(),
  name: z.string(),
  slug: z.string().nullable(),
  status: z.string(),
  price: z.number().nonnegative(),
  stock: z.number().int().nonnegative(),
});
export type CreateAgentProductResponse = z.infer<
  typeof createAgentProductResponseSchema
>;
