import type { CallToolResult } from '@modelcontextprotocol/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildMcpProductDetail } from './product-detail';

const MCP_PRODUCT_DETAIL_PROJECTION = `
  id, name, slug, status, price, compare_at_price, images, description, stock_quantity, manage_stock,
  inventory_tracking_policy, condition, condition_detail, brand, category, has_variants, has_condition_offers,
  color, color_images, weight_value, weight_unit, dimensions, schema_markup,
  merchants(is_published, is_platform_admin)
`;

interface EmbeddedMerchantPublication {
  is_published?: boolean | null;
  is_platform_admin?: boolean | null;
}

function resolveMerchantPublicationState(rawMerchants: unknown): {
  explicitlyUnpublished: boolean;
  verifiedPublishedMerchant: boolean;
} {
  const relation = Array.isArray(rawMerchants) ? rawMerchants[0] : rawMerchants;
  if (!relation || typeof relation !== 'object') {
    return {
      explicitlyUnpublished: false,
      verifiedPublishedMerchant: false,
    };
  }
  const row = relation as EmbeddedMerchantPublication;
  const verifiedPublishedMerchant =
    row.is_published === true || row.is_platform_admin === true;
  const explicitlyUnpublished =
    row.is_published === false && row.is_platform_admin !== true;
  return { explicitlyUnpublished, verifiedPublishedMerchant };
}

/**
 * Loads one active published-storefront product by ID or name and builds the
 * MCP `get_product` tool payload, verifying `is_published || is_platform_admin`
 * before asserting published-merchant provenance or serving catalog details.
 */
export async function loadMcpProductDetail({
  args,
  getMerchantId,
  supabase,
  sanitizeString,
  formatPrice,
  getSafeCatalogImageUrl,
}: {
  args: { product_id?: string; product_name?: string };
  getMerchantId: () => Promise<string | null>;
  supabase: SupabaseClient;
  sanitizeString: (value: string, maxLength: number) => string;
  formatPrice: (price: number) => string;
  getSafeCatalogImageUrl: (
    imageUrl: string | null | undefined
  ) => string | undefined;
}): Promise<CallToolResult> {
  const unavailableResponse = (): CallToolResult => ({
    content: [{ type: 'text', text: 'Store temporarily unavailable.' }],
    structuredContent: {
      products: [],
      status: 'unavailable' as const,
      message: 'Store temporarily unavailable.',
    },
  });

  const merchantId = await getMerchantId();
  if (!merchantId) {
    return unavailableResponse();
  }

  const sanitizedProductId = args.product_id
    ? sanitizeString(args.product_id, 80)
    : '';
  const rawSanitizedName = args.product_name
    ? sanitizeString(args.product_name, 100)
    : '';
  const sanitizedName = /[\p{L}\p{N}]/u.test(rawSanitizedName)
    ? rawSanitizedName
    : '';
  const lookupLabel = sanitizedProductId || sanitizedName;

  if (!lookupLabel) {
    const message = 'Please provide a valid product ID or product name.';
    return {
      content: [{ type: 'text', text: message }],
      structuredContent: {
        products: [],
        status: 'invalid_input' as const,
        message,
      },
    };
  }

  const escapedIlikeName = sanitizedName.replace(/([\\%_])/g, '\\$1');
  let productQuery = supabase
    .from('products')
    .select(MCP_PRODUCT_DETAIL_PROJECTION)
    .eq('merchant_id', merchantId)
    .eq('status', 'active');

  productQuery = sanitizedProductId
    ? productQuery.eq('id', sanitizedProductId)
    : productQuery.ilike('name', `%${escapedIlikeName}%`);

  const { data: product, error: productError } = await productQuery
    .limit(1)
    .single();

  if (productError || !product) {
    if (productError && productError.code !== 'PGRST116') {
      console.error(
        JSON.stringify({
          type: 'error',
          context: 'get_product',
          message: productError.message,
        })
      );
      const message = 'Product lookup is temporarily unavailable.';
      return {
        content: [{ type: 'text', text: message }],
        structuredContent: {
          products: [],
          status: 'unavailable' as const,
          message,
        },
      };
    }
    const notFoundMessage = `Product "${lookupLabel}" not found.`;
    return {
      content: [{ type: 'text', text: notFoundMessage }],
      structuredContent: {
        products: [],
        status: 'not_found' as const,
        message: notFoundMessage,
      },
    };
  }

  const { explicitlyUnpublished, verifiedPublishedMerchant } =
    resolveMerchantPublicationState(
      (product as { merchants?: unknown }).merchants
    );
  if (explicitlyUnpublished) {
    return unavailableResponse();
  }

  return buildMcpProductDetail({
    product,
    supabase,
    formatPrice,
    getSafeCatalogImageUrl,
    merchantId,
    verifiedPublishedMerchant,
  });
}
