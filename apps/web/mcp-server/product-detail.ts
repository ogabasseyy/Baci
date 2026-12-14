import { resolveCatalogProductAvailability } from '@baci/shared/lib';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { CallToolResult, TextContent } from "@modelcontextprotocol/server";
import type { z } from 'zod';
import { resolveSerializedAnchorStock } from '../src/lib/serialized-anchor-stock';
import { mcpToolOutputSchemas } from '../src/schemas/mcp-tool-output';
import { resolveMcpDetailOffers } from './resolve-mcp-detail-offers';
import {
  getMcpOfferAvailability,
  getMcpVariantAvailability,
} from './product-offer-availability';
import { getMcpProductStockSummary } from './product-stock-summary';
import { MCP_OPTION_COLOR_EVIDENCE_GUIDANCE } from './option-color-evidence-guidance';
import { getMcpVariantAttributeTextValue } from './variant-attribute-text-value';
import { getMcpVariantColorValue } from './variant-color-value';
import { getMcpProductCatalogColors } from './product-catalog-colors';
import { formatMcpCatalogColors } from './format-mcp-catalog-colors';
import { buildMcpCatalogColorsPayload } from './build-mcp-catalog-colors-payload';

interface ProductDetailSource {
  id: string;
  name: string;
  slug: string | null;
  status?: string | null;
  price: number;
  compare_at_price: number | null;
  images: Array<string | { url?: string }> | null;
  description: string | null;
  stock_quantity: number | null;
  manage_stock: boolean | null;
  inventory_tracking_policy?: string | null;
  effective_policy?: string | null;
  available_units?: number | null;
  condition: string | null;
  condition_detail: string | null;
  brand: string | null;
  category: string | null;
  has_variants: boolean | null;
  has_condition_offers: boolean | null;
  color?: string | null;
  color_images?: unknown;
  schema_markup: { aggregateRating?: { ratingValue?: number; reviewCount?: number } } | null;
}

type ProductDetailResult = CallToolResult & {
  content: TextContent[];
  structuredContent: z.infer<typeof mcpToolOutputSchemas.get_product>;
};

export async function buildMcpProductDetail({
  product,
  supabase,
  formatPrice,
  getSafeCatalogImageUrl,
  merchantId,
}: {
  product: ProductDetailSource;
  supabase: SupabaseClient;
  formatPrice: (price: number) => string;
  getSafeCatalogImageUrl: (imageUrl: string | null | undefined) => string | undefined;
  // Tenant scope for the offer-resolution RPC: the product was already
  // resolved for this merchant, and the variants surface scopes the
  // identical call — unscoped here would silently drop offers the
  // sibling returns (or vice versa).
  merchantId: string;
}): Promise<ProductDetailResult> {
  // Fetch variants if product has variants
  let variants: Array<{
    id: string;
    attributes: Record<string, unknown> | null;
    price_override: number | null;
    compare_at_price: number | null;
    stock_quantity: number;
    condition: string;
    images: unknown[];
    effective_policy?: string | null;
    inventory_tracking_policy?: string | null;
    available_units?: number | null;
  }> = [];
  let variantLookupFailed = false;
  if (product.has_variants) {
    const { data: variantData, error: variantError } = await supabase.rpc(
      'get_storefront_product_variants',
      { p_product_ids: [product.id] }
    );
    if (variantError) {
      console.error('Failed to fetch public product variants:', variantError);
      variantLookupFailed = true;
    } else {
      variants = variantData || [];
    }
  }

  // Fetch condition offers if available
  const detailOffers = product.has_condition_offers
    ? await resolveMcpDetailOffers({ supabase, product, merchantId })
    : { offers: [], lookupFailed: false };
  const conditionOffers = detailOffers.offers;
  const offerLookupFailed = detailOffers.lookupFailed;

  // Get rating from schema_markup if available
  const rating = product.schema_markup?.aggregateRating?.ratingValue;
  const reviewCount = product.schema_markup?.aggregateRating?.reviewCount;
  const catalogColors = getMcpProductCatalogColors({
    color: product.color,
    colorImages: product.color_images,
    getSafeCatalogImageUrl,
  });

  let effectiveProduct = product;
  let anchorLookupFailed = false;
  if (
    !product.has_variants &&
    product.available_units === undefined &&
    product.inventory_tracking_policy === 'serialized_strict'
  ) {
    const anchors = await resolveSerializedAnchorStock({
      supabase,
      merchantId,
      productIds: [product.id],
    });
    anchorLookupFailed = anchors.failed;
    if (!anchors.failed) {
      const projection = anchors.projections.get(product.id.toLowerCase());
      effectiveProduct = {
        ...product,
        effective_policy: 'serialized_strict',
        available_units: projection ? projection.stockQuantity : 0,
      };
    }
  }

  const baseAvailability = resolveCatalogProductAvailability(effectiveProduct);
  const stockSummary = getMcpProductStockSummary(
    effectiveProduct,
    product.has_variants && !variantLookupFailed ? variants : undefined,
    product.has_condition_offers && !offerLookupFailed ? conditionOffers : undefined
  );
  const basePurchasable = !product.has_variants && baseAvailability.isPurchasable;
  const purchasablePrices = [
    ...variants
      .filter((variant) => getMcpVariantAvailability(effectiveProduct, variant).isPurchasable)
      .map((variant) => ({ price: variant.price_override ?? product.price,
        condition: variant.condition || product.condition || 'new' })),
    ...conditionOffers
      .filter((offer) => getMcpVariantAvailability(effectiveProduct, { stock_quantity: offer.stock_quantity }).isPurchasable)
      .map((offer) => ({ price: offer.price, condition: offer.condition || product.condition || 'new' })),
    ...(basePurchasable ? [{ price: product.price, condition: product.condition || 'new' }] : []),
  ].filter((option) => Number.isFinite(option.price) && option.price >= 0);
  const cheapestOption = purchasablePrices.reduce<typeof purchasablePrices[number] | undefined>(
    (cheapest, option) => !cheapest || option.price < cheapest.price ? option : cheapest,
    undefined
  );
  const displayPrice = cheapestOption?.price ?? product.price;
  const displayCondition = cheapestOption?.condition ?? product.condition ?? 'new';
  const displayConditionDetail = displayCondition === (product.condition || 'new')
    ? product.condition_detail : null;
  const displayCompareAtPrice = displayPrice === product.price ? product.compare_at_price : null;
  const formatted = {
    id: product.id,
    name: product.name,
    slug: product.slug,
    price: displayPrice,
    base_price: product.price,
    base_condition: product.condition || 'new',
    base_in_stock: baseAvailability.isPurchasable,
    // Unmasked parent comparison price: the generic compare_at_price is
    // nulled when the display price comes from an option, but option
    // branches need the authoritative parent value for PDP parity.
    base_compare_at_price: product.compare_at_price,
    compare_at_price: displayCompareAtPrice,
    image: getSafeCatalogImageUrl(typeof product.images?.[0] === 'string' ? product.images[0] : product.images?.[0]?.url) ?? null,
    condition: displayCondition,
    condition_detail: displayConditionDetail,
    brand: product.brand,
    category: product.category,
    in_stock: stockSummary.inStock,
    stock_confidence: stockSummary.confidence,
    stock_level: stockSummary.level,
    has_variants: product.has_variants,
    has_condition_offers: product.has_condition_offers,
  };

  // Build detailed text response
  let text = `**${product.name}**\n\n${MCP_OPTION_COLOR_EVIDENCE_GUIDANCE}\n`;
  const displayPriceConfirmed = typeof displayPrice === 'number' && Number.isFinite(displayPrice) && displayPrice >= 0;
  text += `**Price:** ${displayPriceConfirmed ? formatPrice(displayPrice) : 'Price unconfirmed'}`;
  if (
    displayPriceConfirmed &&
    displayCompareAtPrice &&
    displayCompareAtPrice > displayPrice
  ) {
    const discount = Math.round(
      (1 - displayPrice / displayCompareAtPrice) * 100
    );
    text += ` ~~${formatPrice(displayCompareAtPrice)}~~ (${discount}% off)`;
  }
  text += '\n';

  // Condition info
  if (displayCondition !== 'new') {
    text += `**Condition:** ${displayCondition}${displayConditionDetail ? ` - ${displayConditionDetail}` : ''}\n`;
  }

  // Brand & Category
  if (product.brand) text += `**Brand:** ${product.brand}\n`;
  if (product.category) text += `**Category:** ${product.category}\n`;
  if (catalogColors.colors.length > 0) {
    text += `${formatMcpCatalogColors(catalogColors)}\n`;
  }

  // Rating
  if (rating) {
    text += `**Rating:** ${rating}/5${reviewCount ? ` (${reviewCount} reviews)` : ''}\n`;
  }

  // Description
  if (product.description) {
    text += `\n${product.description}\n`;
  }
  if (variantLookupFailed) text += '\nVariant options are temporarily unavailable.\n';
  if (offerLookupFailed) text += '\nCondition offers are temporarily unavailable.\n';

  // Variants summary
  if (variants.length > 0) {
    const availableVariants = variants.filter(
      (variant) => getMcpVariantAvailability(effectiveProduct, variant).isPurchasable
    );
    const colors = [
      ...new Set(availableVariants.map((v) => getMcpVariantColorValue(v.attributes)).filter(Boolean)),
    ];
    const storageOptions = [
      ...new Set(
        availableVariants.map((v) => getMcpVariantAttributeTextValue(v.attributes?.storage)).filter(Boolean)
      ),
    ];
    if (colors.length > 0)
      text += `\n**Available Colors:** ${colors.join(', ')}`;
    if (storageOptions.length > 0)
      text += `\n**Storage Options:** ${storageOptions.join(', ')}`;
  }

  // Condition offers summary
  const availableOffers = conditionOffers.filter(
    (offer) => getMcpVariantAvailability(effectiveProduct, { stock_quantity: offer.stock_quantity }).isPurchasable
  );
  if (availableOffers.length > 0) {
    text += '\n\n**Available Conditions:**\n';
    for (const offer of availableOffers) {
      text += `• ${offer.condition}${offer.grade ? ` (Grade ${offer.grade})` : ''}: ${formatPrice(offer.price)}`;
      text += ` - ${getMcpOfferAvailability(effectiveProduct.manage_stock, offer.stock_quantity, effectiveProduct.inventory_tracking_policy).label}\n`;
    }
  }

  // Stock & Link
  text += `\n**Availability:** ${formatted.in_stock === true ? 'In Stock' : formatted.in_stock === false ? 'Out of Stock' : 'Temporarily unverified'}`;
  const productPageUrl = `https://ogabassey.com/products/${encodeURIComponent(product.slug || product.id)}`;
  text += `\n\n🔗 [View Product](${productPageUrl})`;

  const result: ProductDetailResult = {
    content: [{ type: 'text', text }],
    structuredContent: {
      products: [formatted],
      catalog_colors: buildMcpCatalogColorsPayload(catalogColors, 'Stored product color labels and safely projected color images; they do not establish selectable variant or stock combinations.'),
      variants: variants.map((v) => {
        const resolved = getMcpVariantAvailability(effectiveProduct, v);
        return {
          option_id: v.id,
          attributes: v.attributes,
          price: v.price_override ?? product.price,
          compare_at_price: v.compare_at_price,
          stock: resolved.publicQuantity,
          availability: resolved.availability,
          condition: v.condition,
        };
      }),
      condition_offers: conditionOffers.map((offer) => {
        const resolved = getMcpVariantAvailability(effectiveProduct, { stock_quantity: offer.stock_quantity });
        return { ...offer, stock_quantity: resolved.publicQuantity, availability: resolved.availability };
      }),
      variant_lookup_failed: variantLookupFailed,
      offer_lookup_failed: offerLookupFailed,
    },
  };
  const trackedBaseStockInvalid = !baseAvailability.sellWhenOutOfStock && product.manage_stock === true &&
    product.has_variants !== true && product.has_condition_offers !== true &&
    (!Number.isFinite(product.stock_quantity) || Number(product.stock_quantity) < 0);
  const trackedStockMissing = !baseAvailability.sellWhenOutOfStock && product.manage_stock === true &&
    [...variants, ...conditionOffers].some((option) => !Number.isFinite(option.stock_quantity));
  if (anchorLookupFailed || trackedBaseStockInvalid || trackedStockMissing || !mcpToolOutputSchemas.get_product.safeParse(result.structuredContent).success) {
    const message = 'Product details are temporarily unavailable.';
    return {
      content: [{ type: 'text', text: message }],
      structuredContent: { products: [], status: 'unavailable', message },
    };
  }
  return result;
}
