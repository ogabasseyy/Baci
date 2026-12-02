import {
  type AgentScreenContext,
  adjustProductStockOrPriceInputSchema,
  agentNavigateTargetSchema,
  manualOrderDraftItemSchema,
  selfFulfillOrderInputSchema,
  sendPaymentReminderInputSchema,
  updateOrderStatusInputSchema,
} from '@baci/shared/contracts';
import { type ToolSet, tool } from 'ai';
import { z } from 'zod';
import { hasPermission } from '@/lib/api-auth';
import type { MerchantAgentAuthContext } from './auth-context';
import {
  getMerchantDailyBriefing,
  getMerchantFailedCheckouts,
} from './dashboard-helpers';
import {
  buildManualOrderDraft,
  getMerchantOrderDetails,
  listMerchantOrders,
  proposeOrderStatusUpdate,
  proposePaymentReminder,
  proposeSelfFulfillOrder,
} from './order-helpers';
import {
  buildProductDraft,
  proposeProductStockOrPriceAdjustment,
  searchMerchantProducts,
} from './product-helpers';

export interface BuildMerchantAgentToolsOptions {
  onSideEffectStarted: () => void;
}

/**
 * Builds the RBAC-filtered Phase 1 toolset.
 * CRITICAL: NO direct mutating tools are ever exposed to the LLM stream.
 * All writes either create a server-sealed approval (`propose*`, which marks
 * `onSideEffectStarted()` so provider failover disables immediately) or return
 * an editable Tier 3 draft card (`prepare*`) submitted via dedicated REST routes.
 */
export function buildMerchantAgentTools(
  ctx: MerchantAgentAuthContext,
  screenContext: AgentScreenContext | undefined,
  options: BuildMerchantAgentToolsOptions
): ToolSet {
  const tools: ToolSet = {};
  const defaultBranchId = screenContext?.branchId ?? null;

  const canViewOrders = hasPermission(ctx.access, 'orders', 'view');
  const canEditOrders = hasPermission(ctx.access, 'orders', 'edit');
  const canFulfillOrders = hasPermission(ctx.access, 'orders', 'fulfill');
  const canCreateOrders = hasPermission(ctx.access, 'orders', 'create');

  const canViewProducts = hasPermission(ctx.access, 'products', 'view');
  const canEditProducts = hasPermission(ctx.access, 'products', 'edit');
  const canManageInventory = hasPermission(
    ctx.access,
    'products',
    'manage_inventory'
  );
  const canCreateProducts = hasPermission(ctx.access, 'products', 'create');
  const canViewAnalytics = hasPermission(ctx.access, 'analytics', 'view');

  if (canViewOrders || canViewAnalytics || canViewProducts) {
    tools.getDailyBriefing = tool({
      description:
        'Get the merchant daily briefing (orders, failed checkouts, revenue, and low-stock summary) filtered to authorized sections and active branch scope.',
      inputSchema: z.object({
        branchId: z.string().uuid().nullable().optional(),
      }),
      execute: async ({ branchId }) =>
        getMerchantDailyBriefing(
          ctx,
          branchId === undefined ? defaultBranchId : branchId,
          screenContext?.timezoneOffsetMinutes ?? 0
        ),
    });
  }

  if (canViewOrders) {
    tools.getFailedCheckouts = tool({
      description:
        'List recent unpaid or failed checkouts that can be followed up with payment reminders.',
      inputSchema: z.object({
        branchId: z.string().uuid().nullable().optional(),
        limit: z.number().int().min(1).max(25).optional(),
      }),
      execute: async ({ branchId, limit }) =>
        getMerchantFailedCheckouts(
          ctx,
          branchId === undefined ? defaultBranchId : branchId,
          limit ?? 10
        ),
    });

    tools.listOrders = tool({
      description:
        'List merchant orders with optional branch, payment status, shipping status, or search filter.',
      inputSchema: z.object({
        branchId: z.string().uuid().nullable().optional(),
        paymentStatus: z
          .enum([
            'unpaid',
            'pending',
            'partially_paid',
            'paid',
            'failed',
            'refunded',
          ])
          .optional(),
        shippingStatus: z
          .enum([
            'pending',
            'processing',
            'shipped',
            'delivered',
            'cancelled',
            'returned',
          ])
          .optional(),
        search: z.string().max(80).optional(),
        limit: z.number().int().min(1).max(25).optional(),
      }),
      execute: async (input) =>
        listMerchantOrders(ctx, {
          ...input,
          branchId:
            input.branchId === undefined ? defaultBranchId : input.branchId,
        }),
    });

    tools.getOrderDetails = tool({
      description:
        'Fetch full line items, totals, customer contact info, and action eligibility for a specific order.',
      inputSchema: z.object({
        orderId: z.string().uuid(),
      }),
      execute: async ({ orderId }) => getMerchantOrderDetails(ctx, orderId),
    });
  }

  if (canViewOrders && canEditOrders) {
    tools.proposeOrderStatusUpdate = tool({
      description:
        'Create a server-verified approval card to update an order shipping status to processing, delivered, or cancelled.',
      inputSchema: updateOrderStatusInputSchema,
      execute: async (input) => {
        options.onSideEffectStarted();
        return await proposeOrderStatusUpdate(ctx, input);
      },
    });

    tools.proposePaymentReminder = tool({
      description:
        'Create a server-verified approval card to send a payment reminder email and payment link for an unpaid or partially paid order.',
      inputSchema: sendPaymentReminderInputSchema,
      execute: async ({ orderId }) => {
        options.onSideEffectStarted();
        return await proposePaymentReminder(ctx, orderId);
      },
    });
  }

  if (canViewOrders && canFulfillOrders) {
    tools.proposeSelfFulfillOrder = tool({
      description:
        'Create a server-verified approval card to mark an order as self-fulfilled and automatically release any reserved unsubmitted GIGL wallet charge.',
      inputSchema: selfFulfillOrderInputSchema,
      execute: async (input) => {
        options.onSideEffectStarted();
        return await proposeSelfFulfillOrder(ctx, input);
      },
    });
  }

  if (canCreateOrders) {
    tools.prepareManualOrderDraft = tool({
      description:
        'Prepare an editable manual order draft card for the merchant to review and submit.',
      inputSchema: z.object({
        customerName: z.string().min(1).max(160),
        customerEmail: z.string().email().nullable().optional(),
        customerPhone: z.string().max(40).nullable().optional(),
        branchId: z.string().uuid().nullable().optional(),
        paymentStatus: z
          .enum(['unpaid', 'partially_paid', 'paid'])
          .default('unpaid'),
        partialAmount: z.number().positive().optional(),
        paymentMethod: z
          .enum(['cash', 'bank_transfer', 'pos', 'card', 'paystack', 'other'])
          .nullable()
          .optional(),
        discountAmount: z.number().min(0).default(0),
        shippingFee: z.number().min(0).default(0),
        taxAmount: z.number().min(0).default(0),
        notes: z.string().max(1000).nullable().optional(),
        items: z.array(manualOrderDraftItemSchema).min(1).max(50),
      }),
      execute: async (input) => {
        const effectiveBranchId =
          input.branchId === undefined ? defaultBranchId : input.branchId;
        let effectiveBranchName: string | null = null;
        if (effectiveBranchId !== null) {
          if (effectiveBranchId === defaultBranchId) {
            effectiveBranchName = screenContext?.branchName ?? null;
          } else {
            const { data: branch } = await ctx.supabase
              .from('branches')
              .select('name')
              .eq('id', effectiveBranchId)
              .eq('merchant_id', ctx.merchantId)
              .maybeSingle();
            effectiveBranchName = branch?.name ?? null;
          }
        }
        return buildManualOrderDraft(ctx, {
          ...input,
          branchId: effectiveBranchId,
          branchName: effectiveBranchName,
          currency: ctx.merchantMeta.currency,
        });
      },
    });
  }

  if (canViewProducts) {
    tools.searchProducts = tool({
      description:
        'Search catalog products with authoritative merchant-scoped inventory, tracking mode, and branch-scoped serialized unit counts.',
      inputSchema: z.object({
        query: z.string().max(80).optional(),
        lowStockOnly: z.boolean().optional(),
        branchId: z.string().uuid().nullable().optional(),
        limit: z.number().int().min(1).max(25).optional(),
      }),
      execute: async (input) =>
        searchMerchantProducts(ctx, {
          ...input,
          branchId:
            input.branchId === undefined ? defaultBranchId : input.branchId,
        }),
    });
  }

  if (canViewProducts && (canEditProducts || canManageInventory)) {
    tools.proposeProductStockOrPriceAdjustment = tool({
      description:
        'Create a server-verified approval card to adjust price or stock on a SIMPLE (non-variant) product. Never use for multi-variant or serialized stock-count changes.',
      inputSchema: adjustProductStockOrPriceInputSchema,
      execute: async (input) => {
        options.onSideEffectStarted();
        return await proposeProductStockOrPriceAdjustment(ctx, input);
      },
    });
  }

  if (canCreateProducts) {
    tools.prepareProductDraft = tool({
      description:
        'Prepare an editable product listing draft card (e.g. from Snap-to-List photo analysis or natural language) for the merchant to review and publish.',
      inputSchema: z.object({
        name: z.string().min(1).max(200),
        description: z.string().max(4000).default(''),
        price: z.number().min(0),
        compareAtPrice: z.number().min(0).nullable().optional(),
        costPrice: z.number().min(0).nullable().optional(),
        stockQuantity: z.number().int().min(0).default(1),
        manageStock: z.boolean().default(true),
        lowStockThreshold: z.number().int().min(0).default(5),
        sku: z.string().max(100).nullable().optional(),
        brand: z.string().max(120).nullable().optional(),
        condition: z
          .enum(['new', 'used', 'open_box', 'refurbished'])
          .default('new'),
        status: z.enum(['draft', 'active']).default('draft'),
        hasPhotoAttached: z.boolean().default(false),
      }),
      execute: async (input) =>
        buildProductDraft(ctx, {
          ...input,
          currency: ctx.merchantMeta.currency,
          trackingMode: input.manageStock ? 'count' : 'unmanaged',
        }),
    });
  }

  // Client navigation action card (no server mutation)
  tools.navigateToScreen = tool({
    description:
      'Render a navigation button to open a specific screen or record in mobile-admin (such as Product Editor for multi-variant or serialized products).',
    inputSchema: agentNavigateTargetSchema,
    execute: async (target) => target,
  });

  return tools;
}
