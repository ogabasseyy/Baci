import { resolveCatalogProductAvailability } from '@baci/shared/lib';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { CallToolResult, TextContent } from "@modelcontextprotocol/server";
import type { z } from 'zod';
import { mcpToolOutputSchemas } from '../src/schemas/mcp-tool-output';
import { hasInvalidMcpTrackedStock } from './has-invalid-mcp-tracked-stock';
import { getMcpOfferAvailability } from './product-offer-availability';
import { getMcpVariantAvailability } from './product-variant-availability';
import { resolveMcpVariantOffers } from './resolve-mcp-variant-offers';
import { MCP_OPTION_COLOR_EVIDENCE_GUIDANCE } from './option-color-evidence-guidance';
import { getMcpVariantAttributeTextValue } from './variant-attribute-text-value';
import { getMcpVariantColorValue } from './variant-color-value';
import { getMcpProductCatalogColors } from './product-catalog-colors';
import { formatMcpCatalogColors } from './format-mcp-catalog-colors';
import { buildMcpCatalogColorsPayload } from './build-mcp-catalog-colors-payload';

type ProductVariantsResult = CallToolResult & {
  content: TextContent[];
  structuredContent: z.infer<typeof mcpToolOutputSchemas.get_product_variants>;
};

/** Returns public variant and condition-offer choices for one active product. */
export async function loadMcpProductVariants({
  args,
  merchantId,
  supabase,
  sanitizeString,
  formatPrice,
  getSafeCatalogImageUrl,
}: {
  args: { product_id?: string; product_name?: string };
  merchantId: string;
  supabase: SupabaseClient;
  sanitizeString: (value: string, maxLength: number) => string;
  formatPrice: (price: number) => string;
  getSafeCatalogImageUrl?: (imageUrl: string | null | undefined) => string | undefined;
}): Promise<ProductVariantsResult> {
  const sanitizedProductId = args.product_id
    ? sanitizeString(args.product_id, 80)
    : '';
  const sanitizedName = args.product_name
    ? sanitizeString(args.product_name, 100)
    : '';
  const lookupLabel = sanitizedProductId || sanitizedName;

  if (!lookupLabel) {
    return {
      structuredContent: { variants: [], condition_offers: [], status: 'invalid_input', message: 'Please provide a valid product ID or product name.' },
      content: [
        {
          type: 'text',
          text: `Please provide a valid product ID or product name. ${MCP_OPTION_COLOR_EVIDENCE_GUIDANCE}`,
        },
      ],
    };
  }

  // First find the product
  let productQuery = supabase
    .from('products')
    .select('id, name, status, has_variants, has_condition_offers, manage_stock, inventory_tracking_policy, color, color_images')
    .eq('merchant_id', merchantId)
    .eq('status', 'active');

  productQuery = sanitizedProductId
    ? productQuery.eq('id', sanitizedProductId)
    : productQuery.ilike('name', `%${sanitizedName}%`);

  const { data: product, error: productError } = await productQuery
    .limit(1)
    .single();

  if (productError || !product) {
    if (productError && productError.code !== 'PGRST116') {
      console.error(
        JSON.stringify({
          type: 'error',
          context: 'get_product_variants',
          message: productError.message,
        })
      );
      const message = 'Product lookup is temporarily unavailable.';
      return {
        content: [{ type: 'text', text: message }],
        structuredContent: { variants: [], condition_offers: [], status: 'unavailable', message },
      };
    }
    return {
      structuredContent: { variants: [], condition_offers: [], status: 'not_found', message: `Product "${lookupLabel}" not found.` },
      content: [
        { type: 'text', text: `Product "${lookupLabel}" not found. ${MCP_OPTION_COLOR_EVIDENCE_GUIDANCE}` },
      ],
    };
  }

  const productName = typeof product.name === 'string' && product.name.trim() ? product.name : undefined;
  const catalogColors = getMcpProductCatalogColors({
    color: product.color,
    colorImages: product.color_images,
    getSafeCatalogImageUrl,
  });
  let variantLookupFailed = false;
  let offerLookupFailed = false;
  const unavailableOptions = (message: string): ProductVariantsResult => {
    const hasCatalogColors = catalogColors.colors.length > 0;
    return {
      content: [{
        type: 'text' as const,
        text: `${message}${hasCatalogColors ? `\n\n${formatMcpCatalogColors(catalogColors)}.` : ''} ${MCP_OPTION_COLOR_EVIDENCE_GUIDANCE}`,
      }],
      structuredContent: {
          variants: [], condition_offers: [], status: 'unavailable', message,
          ...(productName ? { product_name: productName } : {}),
          catalog_colors: buildMcpCatalogColorsPayload(catalogColors, 'Stored product color labels do not establish variant stock or combinations.'),
          variant_lookup_failed: variantLookupFailed,
          offer_lookup_failed: offerLookupFailed,
      },
    };
  };

  let variants: Array<{
    attributes: Record<string, unknown> | null;
    price_override: number | null;
    stock_quantity: number;
    effective_policy?: string | null;
    inventory_tracking_policy?: string | null;
    available_units?: number | null;
  }> = [];
  if (product.has_variants) {
    const { data, error } = await supabase.rpc(
      'get_storefront_product_variants',
      { p_product_ids: [product.id] }
    );
    if (error) {
      console.error('Failed to fetch public product variants:', error);
      if (!product.has_condition_offers) {
        variantLookupFailed = true;
        return unavailableOptions('Product variants are temporarily unavailable.');
      }
      variantLookupFailed = true;
    } else {
      variants = data || [];
    }
  }

  let offers: Awaited<ReturnType<typeof resolveMcpVariantOffers>>['offers'] = [];
  if (product.has_condition_offers) {
    const variantOffers = await resolveMcpVariantOffers({
      supabase,
      productId: product.id,
      merchantId,
    });
    offers = variantOffers.offers;
    if (variantOffers.lookupFailed) {
      if (!product.has_variants) {
        offerLookupFailed = true;
        return unavailableOptions('Product offers are temporarily unavailable.');
      }
      offerLookupFailed = true;
    }
  }

  if (
    (!variants || variants.length === 0) &&
    (!offers || offers.length === 0)
  ) {
    if (variantLookupFailed || offerLookupFailed) {
      return unavailableOptions('Product options are temporarily unavailable.');
    }
    return {
      content: [
        {
          type: 'text',
          text: `No variant options were returned for "${productName ?? 'this product'}".${catalogColors.colors.length > 0 ? `\n\n${formatMcpCatalogColors(catalogColors)}.` : ''} ${MCP_OPTION_COLOR_EVIDENCE_GUIDANCE}`,
        },
      ],
      structuredContent: {
        ...(productName ? { product_name: productName } : {}),
        catalog_colors: buildMcpCatalogColorsPayload(catalogColors, 'Stored product color labels do not establish selectable variant or stock combinations.'),
        variants: [],
        condition_offers: [],
        status: 'empty',
        variant_lookup_failed: false,
        offer_lookup_failed: false,
      },
    };
  }

  if (
    hasInvalidMcpTrackedStock({
      product: {
        manage_stock: product.manage_stock,
        has_variants: product.has_variants,
        has_condition_offers: product.has_condition_offers,
        stock_quantity: 0,
      },
      effectiveProduct: product,
      baseAvailability: resolveCatalogProductAvailability(product),
      variants,
      conditionOffers: offers,
    })
  ) {
    return unavailableOptions('Product options are temporarily unavailable.');
  }

  let text = `**Variants for ${productName ?? 'this product'}:**\n\n${MCP_OPTION_COLOR_EVIDENCE_GUIDANCE}\n\n`;
  if (catalogColors.colors.length > 0) {
    text += `${formatMcpCatalogColors(catalogColors)}\n\n`;
  }
  if (variantLookupFailed) text += 'Variant options are temporarily unavailable.\n';
  if (offerLookupFailed) text += 'Condition offers are temporarily unavailable.\n';

  if (variants && variants.length > 0) {
    const displayVariants = variants.filter(
      (variant) => getMcpVariantAvailability(product, variant).isPurchasable
    );
    // Group by attribute type
    const colors = [
      ...new Set(displayVariants.map((v) => getMcpVariantColorValue(v.attributes)).filter(Boolean)),
    ];
    const storages = [
      ...new Set(
        displayVariants.map((v) => getMcpVariantAttributeTextValue(v.attributes?.storage)).filter(Boolean)
      ),
    ];
    const sizes = [
      ...new Set(displayVariants.map((v) => getMcpVariantAttributeTextValue(v.attributes?.size)).filter(Boolean)),
    ];

    if (colors.length > 0) text += `**Colors:** ${colors.join(', ')}\n`;
    if (storages.length > 0)
      text += `**Storage:** ${storages.join(', ')}\n`;
    if (sizes.length > 0) text += `**Sizes:** ${sizes.join(', ')}\n`;

    text += displayVariants.length > 0
      ? '\n**Available Combinations:**\n'
      : '\nNo available combinations.\n';
    for (const v of displayVariants.slice(0, 10)) {
      const attrs = Object.entries(v.attributes || {})
        .map(([k, val]) => {
          const text = getMcpVariantAttributeTextValue(val);
          return text === undefined ? undefined : `${k}: ${text}`;
        })
        .filter((entry): entry is string => typeof entry === 'string')
        .join(', ');
      const price = v.price_override != null
        ? formatPrice(v.price_override)
        : 'Base price';
      const stock = getMcpVariantAvailability(product, v).label;
      text += `• ${attrs} - ${price} (${stock})\n`;
    }
  }

  if (offers && offers.length > 0) {
    text += '\n**Condition Options:**\n';
    for (const o of offers) {
      const grade = o.grade ? ` (Grade ${o.grade})` : '';
      const stock = getMcpOfferAvailability(o.stock_quantity).label;
      text += `• ${o.condition}${grade}: ${formatPrice(o.price)} - ${stock}\n`;
      if (o.condition_notes) text += `  Note: ${o.condition_notes}\n`;
    }
  }

  const result: ProductVariantsResult = {
    content: [{ type: 'text', text }],
    structuredContent: {
      ...(productName ? { product_name: productName } : {}),
      catalog_colors: buildMcpCatalogColorsPayload(catalogColors, 'Stored product color labels do not establish selectable variant or stock combinations.'),
      variants: (variants || []).map((variant) => {
        const resolved = getMcpVariantAvailability(product, variant);
        return {
          ...variant,
          stock_quantity: resolved.publicQuantity,
          availability: resolved.availability,
        };
      }),
      condition_offers: (offers || []).map((offer) => {
        const resolved = getMcpOfferAvailability(offer.stock_quantity);
        return {
          ...offer,
          stock_quantity: resolved.publicQuantity,
          availability: resolved.availability,
        };
      }),
      variant_lookup_failed: variantLookupFailed,
      offer_lookup_failed: offerLookupFailed,
    },
  };
  if (!mcpToolOutputSchemas.get_product_variants.safeParse(result.structuredContent).success) {
    return unavailableOptions('Product options are temporarily unavailable.');
  }
  return result;
}
