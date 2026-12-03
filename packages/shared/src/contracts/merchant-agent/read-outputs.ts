import { z } from 'zod';
import {
  agentMetricScopeSchema,
  MERCHANT_AGENT_CONTRACT_VERSION,
  productTrackingModeSchema,
} from './context';

export const briefingSectionHeaderSchema = z.object({
  authorized: z.boolean(),
  unavailable: z.boolean().optional(),
  scope: agentMetricScopeSchema,
  branchName: z.string().nullable().optional(),
});

export const dailyBriefingOutputSchema = z.object({
  contractVersion: z.literal(MERCHANT_AGENT_CONTRACT_VERSION),
  currency: z.string(),
  generatedAt: z.string(),
  orders: briefingSectionHeaderSchema.extend({
    totalCount: z.number().int().nonnegative().optional(),
    unpaidCount: z.number().int().nonnegative().optional(),
    pendingCount: z.number().int().nonnegative().optional(),
    processingCount: z.number().int().nonnegative().optional(),
    shippedCount: z.number().int().nonnegative().optional(),
    deliveredCount: z.number().int().nonnegative().optional(),
  }),
  failedCheckouts: briefingSectionHeaderSchema.extend({
    count: z.number().int().nonnegative().optional(),
    totalAtRisk: z.number().nonnegative().optional(),
  }),
  revenue: briefingSectionHeaderSchema.extend({
    todayRevenue: z.number().nonnegative().optional(),
    monthRevenue: z.number().nonnegative().optional(),
    todayOrders: z.number().int().nonnegative().optional(),
    pendingOrders: z.number().int().nonnegative().optional(),
  }),
  lowStock: briefingSectionHeaderSchema.extend({
    count: z.number().int().nonnegative().optional(),
    threshold: z.number().int().positive().optional(),
    sampleNames: z.array(z.string()).max(5).optional(),
  }),
});
export type DailyBriefingOutput = z.infer<typeof dailyBriefingOutputSchema>;

export const failedCheckoutItemSchema = z.object({
  orderId: z.string().uuid(),
  orderNumber: z.string(),
  customerName: z.string(),
  customerEmail: z.string().nullable(),
  customerPhone: z.string().nullable(),
  total: z.number().nonnegative(),
  amountPaid: z.number().nonnegative(),
  currency: z.string(),
  paymentStatus: z.string(),
  shippingStatus: z.string(),
  createdAt: z.string(),
  failureReason: z.string().nullable(),
  gateway: z.string().nullable(),
});
export type FailedCheckoutItem = z.infer<typeof failedCheckoutItemSchema>;

export const failedCheckoutListOutputSchema = z.object({
  contractVersion: z.literal(MERCHANT_AGENT_CONTRACT_VERSION),
  scope: agentMetricScopeSchema,
  branchName: z.string().nullable(),
  currency: z.string(),
  items: z.array(failedCheckoutItemSchema),
});
export type FailedCheckoutListOutput = z.infer<
  typeof failedCheckoutListOutputSchema
>;

export const orderListItemSchema = z.object({
  id: z.string().uuid(),
  orderNumber: z.string(),
  customerName: z.string(),
  customerPhone: z.string().nullable(),
  total: z.number().nonnegative(),
  amountPaid: z.number().nonnegative(),
  currency: z.string(),
  paymentStatus: z.string(),
  shippingStatus: z.string(),
  itemCount: z.number().int().nonnegative(),
  createdAt: z.string(),
});
export type OrderListItem = z.infer<typeof orderListItemSchema>;

export const orderListOutputSchema = z.object({
  contractVersion: z.literal(MERCHANT_AGENT_CONTRACT_VERSION),
  scope: agentMetricScopeSchema,
  branchName: z.string().nullable(),
  totalMatched: z.number().int().nonnegative(),
  items: z.array(orderListItemSchema),
});
export type OrderListOutput = z.infer<typeof orderListOutputSchema>;

export const orderDetailItemSchema = z.object({
  id: z.string().uuid(),
  productId: z.string().uuid().nullable(),
  name: z.string(),
  variantName: z.string().nullable(),
  quantity: z.number().int().positive(),
  price: z.number().nonnegative(),
});

export const orderDetailOutputSchema = z.object({
  contractVersion: z.literal(MERCHANT_AGENT_CONTRACT_VERSION),
  id: z.string().uuid(),
  orderNumber: z.string(),
  customerName: z.string(),
  customerEmail: z.string().nullable(),
  customerPhone: z.string().nullable(),
  subtotal: z.number().nonnegative(),
  discountAmount: z.number().nonnegative(),
  shippingFee: z.number().nonnegative(),
  taxAmount: z.number().nonnegative(),
  total: z.number().nonnegative(),
  amountPaid: z.number().nonnegative(),
  currency: z.string(),
  paymentStatus: z.string(),
  shippingStatus: z.string(),
  isCancelled: z.boolean(),
  isCreditOrder: z.boolean(),
  shippingProvider: z.string().nullable(),
  trackingNumber: z.string().nullable(),
  notes: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  items: z.array(orderDetailItemSchema),
  canUpdateStatus: z.boolean(),
  canSelfFulfill: z.boolean(),
  canSendReminder: z.boolean(),
});
export type OrderDetailOutput = z.infer<typeof orderDetailOutputSchema>;

export const productListItemSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  slug: z.string().nullable(),
  sku: z.string().nullable(),
  status: z.string(),
  price: z.number().nonnegative(),
  currency: z.string(),
  imageUrl: z.string().nullable(),
  hasVariants: z.boolean(),
  variantModel: z.enum(['legacy', 'sku_matrix']),
  trackingMode: productTrackingModeSchema,
  manageStock: z.boolean(),
  stockScope: agentMetricScopeSchema,
  availableStock: z.number().int().nonnegative().nullable(),
  totalMerchantUnits: z.number().int().nonnegative().nullable(),
  lowStockThreshold: z.number().int().nonnegative().nullable(),
  canQuickRestock: z.boolean(),
  canQuickPriceEdit: z.boolean(),
  requiresProductEditor: z.boolean(),
});
export type ProductListItem = z.infer<typeof productListItemSchema>;

export const productListOutputSchema = z.object({
  contractVersion: z.literal(MERCHANT_AGENT_CONTRACT_VERSION),
  scope: agentMetricScopeSchema,
  branchName: z.string().nullable(),
  query: z.string().nullable(),
  lowStockOnly: z.boolean(),
  items: z.array(productListItemSchema),
});
export type ProductListOutput = z.infer<typeof productListOutputSchema>;
