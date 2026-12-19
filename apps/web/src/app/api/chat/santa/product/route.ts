import {
  isSantaGrantedPriceWithinCeiling,
  requiresProductSelection,
} from '@baci/shared/lib';
import { type NextRequest, NextResponse } from 'next/server';
import { loadSantaProductTerms } from '@/ai/chat-santa-offers';
import { getCachedSantaProductList } from '@/ai/santa-data';
import { resolveAgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { SANTA_MERCHANT_SLUG_HEADER } from '@/lib/agentic/santa-merchant-slug-header';
import { isProductStockManaged } from '@/lib/chatwoot/product-card-is-stock-managed';
import { logger } from '@/lib/logger';
import { getEffectiveStock } from '@/lib/product-stock';
import { sanitizeForLog } from '@/lib/sanitize-core';
import { createPublicClient } from '@/lib/supabase/public';
import { santaProductLookupSchema } from '@/schemas/santa-product-lookup';

import { validateSantaWishOffer } from '../wish-grants';

const UNLIMITED_STOCK_QUANTITY = 9999;

async function handleProductLookup(
  productName: string,
  request: NextRequest,
  grant?: Parameters<typeof validateSantaWishOffer>[1]
): Promise<NextResponse> {
  const productId = grant?.productId;
  const safeProductName = sanitizeForLog(productName);
  const tenant = await resolveAgenticChatTenant(request);
  if (!tenant) {
    return NextResponse.json(
      { error: 'Santa chat is unavailable for this storefront' },
      { status: 503 }
    );
  }

  // Every resolved response — including misses — echoes the resolving
  // tenant so clients can verify which storefront answered the lookup.
  const responseHeaders = {
    [SANTA_MERCHANT_SLUG_HEADER]: tenant.merchantSlug,
    ...(productId ? { 'Cache-Control': 'private, no-store' } : {}),
  };

  try {
    const normalizedSearch = productName.toLowerCase().trim();
    const legacyMatch = productId
      ? undefined
      : (
          await getCachedSantaProductList(
            tenant.merchantId,
            tenant.priceNegotiationEnabled
          )
        ).find(
          (product) =>
            product.name.toLowerCase() === normalizedSearch ||
            product.name.toLowerCase().includes(normalizedSearch) ||
            normalizedSearch.includes(product.name.toLowerCase())
        );
    const selector = productId
      ? { field: 'id', value: productId }
      : legacyMatch && { field: 'name', value: legacyMatch.name };

    if (!selector) {
      logger.info({
        message: 'Santa Product no match found',
        productName: safeProductName,
      });
      return NextResponse.json({ product: null }, { headers: responseHeaders });
    }

    // This is deliberately a normal public/RLS client: a catalog match does
    // not justify a signed checkout client or a privileged product read.
    const supabase = createPublicClient({ clientInfo: 'baci-santa-product' });
    const { data: product, error } = await supabase
      .from('products')
      .select(
        'id, name, slug, description, price, images, status, merchant_id, stock, stock_quantity, manage_stock, brand, sku, has_variants, variant_model, has_condition_offers, available_conditions'
      )
      .eq('merchant_id', tenant.merchantId)
      .eq(selector.field, selector.value)
      .eq('status', 'active')
      .maybeSingle();

    if (error) {
      logger.error({
        error: error.message,
        message: 'Santa Product lookup failed',
        productName: safeProductName,
      });
      return NextResponse.json(
        { error: 'Santa product lookup is temporarily unavailable' },
        { status: 503 }
      );
    }

    if (!product) {
      return NextResponse.json({ product: null }, { headers: responseHeaders });
    }

    // A verified offer adds one unit and must identify a purchasable SKU.
    const requiresSelection = productId
      ? requiresProductSelection(product) ||
        ('minimum_order_quantity' in product &&
          Number(product.minimum_order_quantity) > 1)
      : product.has_variants;
    if (requiresSelection) {
      logger.info({
        message: 'Santa Product cannot be added directly',
        productName: safeProductName,
      });
      return NextResponse.json({ product: null }, { headers: responseHeaders });
    }

    const managed = isProductStockManaged(product);
    const stock = !managed
      ? UNLIMITED_STOCK_QUANTITY
      : getEffectiveStock(product);
    let maxDiscount = legacyMatch?.max_discount_percentage ?? 0;
    if (grant && productId) {
      if (stock <= 0) {
        return NextResponse.json(
          { product: null },
          { headers: responseHeaders }
        );
      }
      const terms = await loadSantaProductTerms({
        productId,
        merchantId: tenant.merchantId,
        priceNegotiationEnabled: tenant.priceNegotiationEnabled,
        currency: tenant.currencyCode,
      });
      // An ID can remain valid while the product or its catalog price changes.
      // Return terms and display details only when those reads still agree.
      if (
        !terms ||
        terms.productId !== product.id ||
        terms.slug !== product.slug ||
        terms.catalogPrice !== Number(product.price) ||
        terms.catalogPrice !== grant.catalogPrice ||
        !isSantaGrantedPriceWithinCeiling(
          terms.catalogPrice,
          grant.grantedPrice,
          terms.maxDiscountPercentage
        ) ||
        !(await validateSantaWishOffer(tenant, grant))
      ) {
        return NextResponse.json(
          { product: null },
          { headers: responseHeaders }
        );
      }
      maxDiscount = terms.maxDiscountPercentage;
    }

    type ImageEntry = string | { url?: string };
    const images = product.images as ImageEntry[] | null;
    const firstImage = images?.[0];
    const imageUrl =
      typeof firstImage === 'string' ? firstImage : firstImage?.url || '';

    return NextResponse.json(
      {
        ...(productId ? { currency: tenant.currencyCode } : {}),
        product: {
          id: product.id,
          name: product.name,
          slug: product.slug || '',
          description: product.description || '',
          price: product.price,
          max_discount_percentage: maxDiscount,
          image: imageUrl,
          imageLarge: imageUrl,
          imageHint: product.name,
          status: product.status,
          merchant_id: product.merchant_id,
          stock,
          manage_stock: managed,
          ...(productId
            ? {
                has_variants: product.has_variants ?? false,
                minimum_order_quantity: 1,
              }
            : {}),
          brand: product.brand || '',
          sku: product.sku || '',
          gtin: '',
          mpn: '',
        },
      },
      { headers: responseHeaders }
    );
  } catch (error) {
    logger.error({
      error,
      message: 'Santa Product internal error',
      productName: safeProductName,
    });
    return NextResponse.json(
      { error: 'Santa product lookup is temporarily unavailable' },
      { status: 503 }
    );
  }
}

/** Exact product lookups require a grant. Name-only requests support legacy catalog search. */
export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = santaProductLookupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues.some(
          (issue) => issue.path[0] === 'productId'
        )
          ? 'Invalid product ID'
          : 'Product name is required',
      },
      { status: 400 }
    );
  }
  const { name, productId, santaOfferId, catalogPrice, grantedPrice } =
    parsed.data;
  if (
    !productId &&
    !santaOfferId &&
    catalogPrice === undefined &&
    grantedPrice === undefined
  ) {
    return handleProductLookup(name, request);
  }
  if (
    !productId ||
    !santaOfferId ||
    catalogPrice === undefined ||
    grantedPrice === undefined
  ) {
    return NextResponse.json({ error: 'Invalid Santa offer' }, { status: 400 });
  }
  return handleProductLookup(name, request, {
    productId,
    santaOfferId,
    catalogPrice,
    grantedPrice,
  });
}

/** GET /api/chat/santa/product?name=ProductName */
export function GET(request: NextRequest) {
  const parsed = santaProductLookupSchema.safeParse({
    name: request.nextUrl.searchParams.get('name'),
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Product name is required' },
      { status: 400 }
    );
  }
  return handleProductLookup(parsed.data.name, request);
}
