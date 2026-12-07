import { z } from 'zod';
import { MCP_OPTION_COLOR_EVIDENCE_GUIDANCE } from '../../mcp-server/option-color-evidence-guidance';
import { MCP_SEARCH_CATEGORY_GUIDANCE } from '../../mcp-server/search-category-guidance';
import { MCP_SEARCH_PRODUCTS_DESCRIPTION } from '../../mcp-server/search-products-description';
import { cartLinkInputSchema } from '../schemas/cart-link-input';
import { mcpCatalogRenderInputSchema } from '../schemas/mcp-catalog-render';
import { MCP_CATALOG_RENDER_DESCRIPTION } from '../schemas/mcp-catalog-render-description';
import {
  MCP_DELIVERY_FEE_INFO_DESCRIPTION,
  mcpDeliveryFeeInfoInputSchema,
} from '../schemas/mcp-delivery-fee-info';
import {
  MCP_GUEST_CART_DESCRIPTION,
  mcpGuestCartInputSchema,
} from '../schemas/mcp-guest-cart';
import { SEARCH_PRODUCTS_INTENT_SCHEMA } from './mcp-server-card-intent-schema';

const DRAFT_07_SCHEMA = 'http://json-schema.org/draft-07/schema#';

// Generated from the same Zod contract the runtime registers, so the card
// cannot drift from the tool.
const CART_LINK_INPUT_SCHEMA = z.toJSONSchema(cartLinkInputSchema, {
  target: 'draft-7',
  io: 'input',
});

const PRODUCT_LOOKUP_INPUT_SCHEMA = {
  $schema: DRAFT_07_SCHEMA,
  type: 'object',
  properties: {
    product_id: {
      description: 'Product ID from a prior search_products result',
      type: 'string',
      minLength: 1,
      maxLength: 80,
    },
    product_name: {
      description:
        'Exact product name from the catalog; call search_products first when unsure',
      type: 'string',
      minLength: 1,
      maxLength: 100,
    },
  },
  anyOf: [{ required: ['product_id'] }, { required: ['product_name'] }],
} as const;

const READ_ONLY_TOOL_ANNOTATIONS = {
  destructiveHint: false,
  openWorldHint: false,
  readOnlyHint: true,
} as const;

function replaceOgabasseyInValue(value: unknown, storeName: string): unknown {
  if (typeof value === 'string') {
    return value
      .replaceAll('render_ogabassey_catalog', 'render_storefront_catalog')
      .replaceAll('update_ogabassey_guest_cart', 'update_storefront_guest_cart')
      .replace(/\bOgabassey\b/gi, storeName);
  }
  if (Array.isArray(value)) {
    return value.map((item) => replaceOgabasseyInValue(item, storeName));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        replaceOgabasseyInValue(entry, storeName),
      ])
    );
  }
  return value;
}

export interface BuildPublicMcpToolsOptions {
  isOgabassey?: boolean;
  storeName?: string;
}

export function buildPublicMcpTools(options: BuildPublicMcpToolsOptions = {}) {
  const isOgabassey = options.isOgabassey ?? true;
  const storeName =
    options.storeName?.trim() || (isOgabassey ? 'Ogabassey' : 'storefront');
  const displayStoreName =
    options.storeName?.trim() || (isOgabassey ? 'Ogabassey' : 'Storefront');
  const articlePrefix = /^[aeiou]/i.test(storeName) ? 'an' : 'a';

  const tools = [
    {
      name: isOgabassey
        ? 'render_ogabassey_catalog'
        : 'render_storefront_catalog',
      title: isOgabassey
        ? 'Show Ogabassey Product Catalog'
        : `Show ${displayStoreName} Product Catalog`,
      description: MCP_CATALOG_RENDER_DESCRIPTION,
      inputSchema: z.toJSONSchema(mcpCatalogRenderInputSchema, {
        target: 'draft-7',
        io: 'input',
      }),
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    {
      name: 'search_products',
      title: 'Search Products',
      description: MCP_SEARCH_PRODUCTS_DESCRIPTION,
      inputSchema: {
        $schema: DRAFT_07_SCHEMA,
        type: 'object',
        properties: {
          intent: SEARCH_PRODUCTS_INTENT_SCHEMA,
          query: {
            description: 'Search query (product name, brand, or keywords)',
            type: 'string',
            maxLength: 100,
          },
          condition: {
            description: 'Product condition',
            type: 'string',
            enum: ['new', 'used', 'open_box', 'refurbished'],
          },
          category: {
            description: MCP_SEARCH_CATEGORY_GUIDANCE,
            type: 'string',
            maxLength: 50,
          },
          brand: {
            description: 'Brand name',
            type: 'string',
            maxLength: 50,
          },
          min_price: { type: 'number', minimum: 0 },
          max_price: { type: 'number', minimum: 0 },
          sort: {
            default: 'relevance',
            type: 'string',
            enum: ['price_asc', 'price_desc', 'newest', 'relevance'],
          },
          limit: { default: 10, type: 'number', minimum: 1, maximum: 20 },
        },
        required: ['intent'],
      },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    {
      name: isOgabassey
        ? 'update_ogabassey_guest_cart'
        : 'update_storefront_guest_cart',
      title: isOgabassey
        ? 'Update Ogabassey Guest Cart'
        : `Update ${displayStoreName} Guest Cart`,
      description: MCP_GUEST_CART_DESCRIPTION,
      // Input mode: the runtime schema defaults quantity to 1, and discovery
      // must advertise that default instead of a stricter required contract.
      inputSchema: z.toJSONSchema(mcpGuestCartInputSchema, {
        target: 'draft-7',
        io: 'input',
      }),
      annotations: {
        readOnlyHint: false,
        // Mirrors update_ogabassey_guest_cart: removals delete persisted lines.
        destructiveHint: true,
        openWorldHint: false,
        // Mirrors update_ogabassey_guest_cart: tokenless calls mint a new cart,
        // so retries without the token are not idempotent.
        idempotentHint: false,
      },
    },
    {
      name: 'prepare_storefront_cart_link',
      title: isOgabassey
        ? 'Prepare Ogabassey Cart Link'
        : `Prepare ${displayStoreName} Cart Link`,
      description: isOgabassey
        ? 'Prepare an Ogabassey cart handoff URL. A simple item is added when the shopper opens that URL; products with options open their selection page.'
        : `Prepare ${articlePrefix} ${storeName} cart handoff URL. A simple item is added when the shopper opens that URL; products with options open their selection page.`,
      inputSchema: CART_LINK_INPUT_SCHEMA,
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    {
      name: 'get_product',
      title: 'Get Product Details',
      description: `Get detailed information about a specific product including variants, conditions, specifications, and reviews. Use product_id when available; otherwise use the exact product_name returned by search_products. ${MCP_OPTION_COLOR_EVIDENCE_GUIDANCE}`,
      inputSchema: PRODUCT_LOOKUP_INPUT_SCHEMA,
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    {
      name: 'get_store_info',
      title: 'Get Store Information',
      description: isOgabassey
        ? 'Get information about Ogabassey store.'
        : `Get information about ${displayStoreName}.`,
      inputSchema: {
        $schema: DRAFT_07_SCHEMA,
        type: 'object',
        properties: {
          topic: {
            description: 'Topic',
            type: 'string',
            enum: [
              'contact',
              'shipping',
              'returns',
              'payment',
              'general',
              'policies',
            ],
          },
        },
      },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    {
      name: 'get_product_variants',
      title: 'Get Product Variants',
      description: `Get all available variants (colors, storage options, conditions) for a product. Use product_id when available; otherwise use the exact product_name returned by search_products. ${MCP_OPTION_COLOR_EVIDENCE_GUIDANCE}`,
      inputSchema: PRODUCT_LOOKUP_INPUT_SCHEMA,
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    {
      name: 'browse_categories',
      title: 'Browse Categories',
      description: 'Get a list of product categories available in the store.',
      inputSchema: {
        $schema: DRAFT_07_SCHEMA,
        type: 'object',
        properties: {},
      },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    {
      name: 'get_brands',
      title: 'Get Available Brands',
      description: 'Get a list of brands available in the store.',
      inputSchema: {
        $schema: DRAFT_07_SCHEMA,
        type: 'object',
        properties: {
          category: {
            description: 'Filter brands by category',
            type: 'string',
            maxLength: 50,
          },
        },
      },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    {
      name: 'get_delivery_fee_info',
      title: 'Check Delivery Fee Information',
      description: MCP_DELIVERY_FEE_INFO_DESCRIPTION,
      inputSchema: z.toJSONSchema(mcpDeliveryFeeInfoInputSchema, {
        target: 'draft-7',
      }),
      annotations: { ...READ_ONLY_TOOL_ANNOTATIONS, openWorldHint: true },
    },
  ] as const;

  return isOgabassey
    ? tools
    : (replaceOgabasseyInValue(tools, storeName) as typeof tools);
}

export const PUBLIC_MCP_TOOLS = buildPublicMcpTools({ isOgabassey: true });
