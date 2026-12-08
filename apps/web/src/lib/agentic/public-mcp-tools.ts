import type { SupabaseClient } from '@supabase/supabase-js';
import type { CachedMerchant } from '@/lib/cached-data';
import {
  buildAgentPolicyUrls,
  trimTrailingSlash,
} from '@/lib/storefront-agent-urls';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';
import {
  type PublicMcpBrowseCategoriesArgs,
  type PublicMcpGetProductArgs,
  type PublicMcpGetStoreInfoArgs,
  type PublicMcpToolName,
  publicMcpBrowseCategoriesArgsSchema,
  publicMcpGetProductArgsSchema,
  publicMcpGetStoreInfoArgsSchema,
  publicMcpSearchProductsArgsSchema,
} from '@/schemas/public-mcp-request';
import {
  PUBLIC_MCP_PRODUCT_SELECT,
  type PublicMcpProductRow,
  projectPublicMcpProduct,
  resolveCanonicalMcpInventory,
} from './public-mcp-product-projection';
import { runPublicMcpSearchProducts } from './public-mcp-search-products';

export interface PublicMcpToolExecutionResult {
  isError?: boolean;
  payload: Record<string, unknown>;
}

async function runGetProduct(
  supabase: SupabaseClient,
  merchant: CachedMerchant,
  baseUrl: string,
  args: PublicMcpGetProductArgs
): Promise<PublicMcpToolExecutionResult> {
  let query = supabase
    .from('products')
    .select(PUBLIC_MCP_PRODUCT_SELECT)
    .eq('merchant_id', merchant.id)
    .eq('status', 'active');

  if (args.product_id) {
    query = query.eq('id', args.product_id);
  } else if (args.slug) {
    query = query.eq('slug', args.slug);
  }

  const { data, error } = await query.maybeSingle();
  if (error) {
    return { isError: true, payload: { error: 'Product lookup failed' } };
  }
  if (!data) {
    return { isError: true, payload: { error: 'Product not found' } };
  }

  const row = data as PublicMcpProductRow;
  const inventory = await resolveCanonicalMcpInventory(supabase, merchant.id, [
    row.id,
  ]);
  if (!inventory.ok) {
    return { isError: true, payload: { error: 'Product lookup failed' } };
  }
  const canonical = inventory.byProductId.get(row.id);
  if (!canonical) {
    return { isError: true, payload: { error: 'Product not found' } };
  }

  const currency = merchant.payout_currency || 'NGN';
  return {
    payload: {
      store: merchant.business_name,
      product: projectPublicMcpProduct(row, baseUrl, currency, true, canonical),
    },
  };
}

async function runBrowseCategories(
  supabase: SupabaseClient,
  merchant: CachedMerchant,
  baseUrl: string,
  args: PublicMcpBrowseCategoriesArgs
): Promise<PublicMcpToolExecutionResult> {
  const { data, error } = await supabase
    .from('categories')
    .select('id, name, slug, parent_id')
    .eq('merchant_id', merchant.id)
    .eq('is_active', true)
    .order('name', { ascending: true })
    .limit(args.limit);

  if (error) {
    return { isError: true, payload: { error: 'Category lookup failed' } };
  }

  const root = trimTrailingSlash(baseUrl);
  const categories = (
    (data ?? []) as Array<{
      id: string;
      name: string;
      slug: string;
      parent_id: string | null;
    }>
  ).map((category) => ({
    id: category.id,
    name: category.name,
    slug: category.slug,
    parent_id: category.parent_id,
    url: `${root}/${encodeURIComponent(category.slug)}`,
  }));

  return {
    payload: {
      store: merchant.business_name,
      count: categories.length,
      categories,
    },
  };
}

function runGetStoreInfo(
  merchant: CachedMerchant,
  baseUrl: string,
  args: PublicMcpGetStoreInfoArgs
): PublicMcpToolExecutionResult {
  const root = trimTrailingSlash(baseUrl);
  const trust = buildMerchantTrustProfile(merchant, root);
  const policyUrls = buildAgentPolicyUrls(root);

  const fullInfo = {
    general: {
      name: merchant.business_name,
      slug: merchant.slug,
      tagline: merchant.site_tagline ?? null,
      description: merchant.site_description ?? null,
      currency: merchant.payout_currency || 'NGN',
      url: root,
    },
    contact: {
      support_email: trust.supportEmail ?? null,
      support_phone: trust.supportPhone ?? null,
      whatsapp: trust.whatsappNumber ?? null,
      address: trust.businessAddress ?? null,
      hours: trust.customerServiceHours ?? null,
    },
    shipping: trust.shippingPolicy ?? null,
    returns: trust.returnPolicy ?? null,
    warranty: trust.warrantyPolicy ?? null,
    policies: {
      ...policyUrls,
      llms_txt: `${root}/llms.txt`,
      agent_commerce: `${root}/agent-commerce.json`,
      mcp_endpoint: `${root}/api/mcp`,
    },
  };

  return args.topic
    ? {
        payload: {
          store: merchant.business_name,
          topic: args.topic,
          data: fullInfo[args.topic],
        },
      }
    : { payload: fullInfo };
}

export async function executePublicStorefrontMcpTool({
  args,
  baseUrl,
  merchant,
  supabase,
  toolName,
}: {
  args: Record<string, unknown>;
  baseUrl: string;
  merchant: CachedMerchant;
  supabase: SupabaseClient;
  toolName: PublicMcpToolName;
}): Promise<
  | { ok: true; result: PublicMcpToolExecutionResult }
  | { ok: false; error: string }
> {
  if (toolName === 'search_products') {
    const parsed = publicMcpSearchProductsArgsSchema.safeParse(args);
    if (!parsed.success) {
      return {
        ok: false,
        error:
          parsed.error.issues[0]?.message ||
          'Invalid search_products arguments',
      };
    }
    return {
      ok: true,
      result: await runPublicMcpSearchProducts(
        supabase,
        merchant,
        baseUrl,
        parsed.data
      ),
    };
  }
  if (toolName === 'get_product') {
    const parsed = publicMcpGetProductArgsSchema.safeParse(args);
    if (!parsed.success) {
      return {
        ok: false,
        error:
          parsed.error.issues[0]?.message || 'Invalid get_product arguments',
      };
    }
    return {
      ok: true,
      result: await runGetProduct(supabase, merchant, baseUrl, parsed.data),
    };
  }
  if (toolName === 'browse_categories') {
    const parsed = publicMcpBrowseCategoriesArgsSchema.safeParse(args);
    if (!parsed.success) {
      return {
        ok: false,
        error:
          parsed.error.issues[0]?.message ||
          'Invalid browse_categories arguments',
      };
    }
    return {
      ok: true,
      result: await runBrowseCategories(
        supabase,
        merchant,
        baseUrl,
        parsed.data
      ),
    };
  }
  const parsed = publicMcpGetStoreInfoArgsSchema.safeParse(args);
  if (!parsed.success) {
    return {
      ok: false,
      error:
        parsed.error.issues[0]?.message || 'Invalid get_store_info arguments',
    };
  }
  return { ok: true, result: runGetStoreInfo(merchant, baseUrl, parsed.data) };
}
