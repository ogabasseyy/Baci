import { getEffectiveProductStock } from '@baci/shared';
import {
  type AdjustProductStockOrPriceInput,
  type ApprovalProposalOutput,
  type CreateAgentProductRequest,
  type CreateAgentProductResponse,
  MERCHANT_AGENT_CONTRACT_VERSION,
  type ProductDraft,
} from '@baci/shared/contracts';
import { z } from 'zod';
import { hasPermission } from '@/lib/api-auth';
import { deriveProductVariantWriteProjections } from '@/lib/derive-product-variant-projections';
import { sanitizeHtml } from '@/lib/sanitize';
import { sanitizeText, sanitizeUrl } from '@/lib/sanitize-core';
import { generateProductSlug, generateSlug } from '@/lib/seo-utils';
import { createMerchantAgentApproval } from './approval-create';
import type { MerchantAgentAuthContext } from './auth-context';
import { reissueMerchantAgentProductCachePurge } from './cache-purge';
import {
  fetchMerchantAgentInventory,
  hasActiveConditionOffer,
} from './product-read-helpers';
import { signMerchantAgentServerProof } from './server-proof';

const createProductRpcResultSchema = z.discriminatedUnion('outcome', [
  z.object({
    outcome: z.literal('conflict'),
    error_code: z.string().optional(),
  }),
  z.object({
    outcome: z.enum(['created', 'replay']),
    response: z.object({
      productId: z.string().uuid(),
      name: z.string().min(1),
      slug: z.string().nullable(),
      status: z.string().min(1),
      price: z.coerce.number(),
      stock: z.coerce.number(),
    }),
  }),
]);

export async function proposeProductStockOrPriceAdjustment(
  ctx: MerchantAgentAuthContext,
  input: AdjustProductStockOrPriceInput
): Promise<ApprovalProposalOutput> {
  const needsPrice = input.newPrice !== undefined;
  const needsStock =
    input.newStock !== undefined || input.stockDelta !== undefined;

  if (needsPrice && !hasPermission(ctx.access, 'products', 'edit')) {
    throw new Error('FORBIDDEN_PRODUCTS_EDIT');
  }
  if (
    needsStock &&
    !hasPermission(ctx.access, 'products', 'edit') &&
    !hasPermission(ctx.access, 'products', 'manage_inventory')
  ) {
    throw new Error('FORBIDDEN_PRODUCTS_INVENTORY');
  }

  const inv = (
    await fetchMerchantAgentInventory(ctx, [input.productId], null)
  ).get(input.productId);
  if (!inv) throw new Error('PRODUCT_NOT_FOUND');

  // Phase 1 routes ALL multi-variant products to the Product Editor (/product/[id])
  if (inv.hasVariants || inv.variantModel === 'sku_matrix') {
    throw new Error('VARIANT_PRODUCT_REQUIRES_PRODUCT_EDITOR');
  }

  if (needsStock) {
    if (
      inv.trackingMode === 'serialized_strict' ||
      inv.trackingMode === 'serialized_then_unlimited'
    )
      throw new Error('SERIALIZED_INVENTORY_REQUIRES_UNIT_RESTOCK');
    if (inv.trackingMode === 'unmanaged')
      throw new Error('STOCK_TRACKING_DISABLED');
  }
  if (await hasActiveConditionOffer(ctx, input.productId))
    throw new Error('CONDITION_OFFER_REQUIRES_PRODUCT_EDITOR');

  const currentPrice = Number(inv.price);
  const currentStock = getEffectiveProductStock({
    stock: inv.stock,
    stock_quantity: inv.stockQuantity,
  });
  const resolvedNewStock =
    input.stockDelta !== undefined
      ? Math.max(0, currentStock + input.stockDelta)
      : input.newStock;

  return createMerchantAgentApproval(ctx, {
    toolName: 'adjustProductStockOrPrice',
    args: {
      productId: inv.productId,
      ...(needsPrice ? { newPrice: input.newPrice } : {}),
      ...(needsStock ? { newStock: resolvedNewStock } : {}),
    },
    expectedState: {
      price: currentPrice,
      stock_quantity: currentStock,
      manage_stock: inv.manageStock,
      inventory_tracking_policy: inv.inventoryTrackingPolicy,
      updated_at: inv.updatedAt,
      ...(inv.anchorVariantId
        ? {
            anchor_variant_id: inv.anchorVariantId,
            anchor_policy: inv.anchorPolicy ?? '',
            anchor_updated_at: inv.anchorUpdatedAt ?? '',
          }
        : {}),
    },
    displayedDiff: [
      ...(needsPrice
        ? [
            {
              label: 'Price',
              before: `${ctx.merchantMeta.currency} ${currentPrice.toLocaleString()}`,
              after: `${ctx.merchantMeta.currency} ${input.newPrice?.toLocaleString()}`,
            },
          ]
        : []),
      ...(needsStock
        ? [
            {
              label: 'Stock',
              before: `${currentStock} units`,
              after: `${resolvedNewStock} units`,
            },
          ]
        : []),
    ],
    title: `Update ${inv.name}`,
    summary: `Apply ${needsPrice && needsStock ? 'price and stock' : needsPrice ? 'price' : 'stock'} update to ${inv.name}.`,
    severity: 'normal',
    targetLabel: inv.name,
    targetId: inv.productId,
  });
}

export function buildProductDraft(
  ctx: MerchantAgentAuthContext,
  draft: Omit<ProductDraft, 'contractVersion'>
): ProductDraft {
  return {
    ...draft,
    contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
    currency: draft.currency || ctx.merchantMeta.currency,
  };
}

export async function createMerchantAgentProduct(
  ctx: MerchantAgentAuthContext,
  request: CreateAgentProductRequest
): Promise<
  | { ok: true; data: CreateAgentProductResponse }
  | { ok: false; status: number; code: string; error: string }
> {
  if (!hasPermission(ctx.access, 'products', 'create')) {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN',
      error: 'Missing products:create permission',
    };
  }

  const cleanName = sanitizeText(request.name, 200);
  const cleanDescription = request.description
    ? sanitizeHtml(request.description)
    : '';
  const slug = generateProductSlug(cleanName, request.condition);
  const sku =
    request.sku?.trim() ||
    generateSlug(cleanName).toUpperCase().substring(0, 20);
  const cleanImages = request.imageUrls
    .map((url) => sanitizeUrl(url))
    .filter((url) => url.length > 0)
    .map((url, idx) => ({ url, alt: cleanName, order: idx }));

  const projections = deriveProductVariantWriteProjections({
    hasVariants: false,
    productImages: cleanImages,
    variants: [],
  });

  const productPayload: Record<string, unknown> = {
    brand: request.brand ? sanitizeText(request.brand, 120) : ctx.businessName,
    category_id: request.categoryId ?? null,
    color: projections.color,
    compare_at_price: request.compareAtPrice ?? null,
    condition: request.condition,
    cost_price: request.costPrice ?? null,
    description: cleanDescription,
    has_variants: false,
    images: cleanImages,
    inventory_tracking_policy: 'off',
    low_stock_threshold: request.lowStockThreshold,
    manage_stock: request.manageStock,
    name: cleanName,
    price: request.price,
    sku,
    slug,
    status: request.status,
    stock: request.stockQuantity,
    stock_quantity: request.stockQuantity,
    variant_model: 'legacy',
  };

  const serverProof = signMerchantAgentServerProof({
    action: 'create_product',
    merchantId: ctx.merchantId,
    userId: ctx.userId,
    payload: {
      product: productPayload,
      variant_model: 'legacy',
      variants: [],
    },
  });

  const { data, error } = await ctx.supabase.rpc(
    'create_merchant_product_idempotent',
    {
      p_merchant_id: ctx.merchantId,
      p_idempotency_key: request.idempotencyKey,
      p_product_payload: productPayload,
      p_variants: [],
      p_variant_model: 'legacy',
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
      code: code || 'PRODUCT_CREATE_FAILED',
      error: error.message,
    };
  }

  const parsed = createProductRpcResultSchema.safeParse(data);
  if (!parsed.success) {
    return {
      ok: false,
      status: 500,
      code: 'PRODUCT_CREATE_FAILED',
      error: 'Unexpected RPC response',
    };
  }

  if (parsed.data.outcome === 'conflict') {
    return {
      ok: false,
      status: 409,
      code: parsed.data.error_code || 'IDEMPOTENCY_KEY_CONFLICT',
      error:
        'This idempotency key was already used with different product details.',
    };
  }

  const created = parsed.data.response;
  reissueMerchantAgentProductCachePurge({
    merchantId: ctx.merchantId,
    merchantSlug: ctx.merchantSlug,
    productId: created.productId,
    slug: created.slug,
    name: created.name,
    images: cleanImages,
  });

  return {
    ok: true,
    data: {
      outcome: parsed.data.outcome,
      productId: created.productId,
      name: created.name,
      slug: created.slug,
      status: created.status,
      price: created.price,
      stock: created.stock,
    },
  };
}
