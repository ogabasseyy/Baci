import type { CallToolResult } from '@modelcontextprotocol/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildMcpProductDetail } from './product-detail';

const MCP_PRODUCT_DETAIL_PROJECTION = `
  id, name, slug, status, price, compare_at_price, images, description, stock_quantity, manage_stock,
  inventory_tracking_policy, condition, condition_detail, brand, category, has_variants, has_condition_offers,
  color, color_images, weight_value, weight_unit, dimensions, schema_markup
`;

function isNotFoundProductLookupError(error: {
  code?: string;
  message?: string;
}): boolean {
  return (
    error.code === 'PGRST116' ||
    error.code === '22P02' ||
    /invalid input syntax for type uuid/i.test(error.message ?? '')
  );
}

/**
 * Loads one active published-storefront product by ID or name and builds the
 * MCP `get_product` tool payload, verifying `storefront_search_merchant_is_visible`
 * via the anon-safe SECURITY DEFINER RPC (`merchants.is_platform_admin` is
 * revoked from `anon`) before serving catalog details.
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

  const { data: isMerchantVisible, error: visibilityError } =
    await supabase.rpc('storefront_search_merchant_is_visible', {
      p_merchant_id: merchantId,
    });
  if (visibilityError || isMerchantVisible !== true) {
    if (visibilityError) {
      console.error(
        JSON.stringify({
          type: 'error',
          context: 'get_product_merchant_visibility',
          message: visibilityError.message,
        })
      );
    }
    return unavailableResponse();
  }

  const escapedIlikeName = sanitizedName.replace(/([\\%_])/g, '\\$1');
  const notFoundResult = (message = `Product "${lookupLabel}" not found.`): CallToolResult => ({
    content: [{ type: 'text', text: message }],
    structuredContent: {
      products: [],
      status: 'not_found' as const,
      message,
    },
  });
  const lookupFailureResult = (error: { code?: string; message?: string }): CallToolResult => {
    if (isNotFoundProductLookupError(error)) {
      return notFoundResult();
    }
    console.error(
      JSON.stringify({
        type: 'error',
        context: 'get_product',
        message: error.message,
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
  };

  let product: Record<string, unknown> | null = null;
  if (sanitizedProductId) {
    const { data, error } = await supabase
      .from('products')
      .select(MCP_PRODUCT_DETAIL_PROJECTION)
      .eq('merchant_id', merchantId)
      .eq('status', 'active')
      .eq('id', sanitizedProductId)
      .limit(1)
      .single();
    if (error) return lookupFailureResult(error);
    product = (data as Record<string, unknown> | null) ?? null;
  } else {
    const { data, error } = await supabase
      .from('products')
      .select(MCP_PRODUCT_DETAIL_PROJECTION)
      .eq('merchant_id', merchantId)
      .eq('status', 'active')
      .ilike('name', `%${escapedIlikeName}%`)
      .order('name', { ascending: true })
      .order('id', { ascending: true })
      .limit(10);
    if (error) return lookupFailureResult(error);
    const rows = ((data ?? []) as unknown as Record<string, unknown>[]);
    const normalizedQuery = sanitizedName.trim().toLocaleLowerCase('en-US');
    const exactMatches = rows.filter(
      (row) =>
        typeof row.name === 'string' &&
        row.name.trim().toLocaleLowerCase('en-US') === normalizedQuery
    );
    if (exactMatches.length === 1) {
      product = exactMatches[0] ?? null;
    } else if (rows.length === 1) {
      product = rows[0] ?? null;
    } else if (rows.length > 1) {
      const candidates = rows
        .map((row) => `${String(row.name)} (product_id: ${String(row.id)})`)
        .join('; ');
      return notFoundResult(
        `Multiple products matched "${lookupLabel}": ${candidates}. Call get_product with an exact product_id.`
      );
    }
  }

  if (!product) {
    return notFoundResult();
  }

  return buildMcpProductDetail({
    product: product as never,
    supabase,
    formatPrice,
    getSafeCatalogImageUrl,
    merchantId,
    verifiedPublishedMerchant: true,
  });
}
