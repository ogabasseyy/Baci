import { z } from 'zod';

export const PUBLIC_MCP_TOOL_NAMES = [
  'search_products',
  'get_product',
  'browse_categories',
  'get_store_info',
] as const;

export type PublicMcpToolName = (typeof PUBLIC_MCP_TOOL_NAMES)[number];

export const publicMcpJsonRpcIdSchema = z.union([
  z.string().min(1).max(128),
  z.number().int().safe(),
]);

export const publicMcpJsonRpcRequestSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: publicMcpJsonRpcIdSchema.optional(),
  method: z.string().trim().min(1).max(100),
  params: z.record(z.string(), z.unknown()).optional(),
});

export const publicMcpInitializeParamsSchema = z.object({
  protocolVersion: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'protocolVersion must use YYYY-MM-DD format'),
  capabilities: z.record(z.string(), z.unknown()).optional(),
  clientInfo: z
    .object({
      name: z.string().trim().min(1).max(120),
      version: z.string().trim().min(1).max(64),
      title: z.string().trim().max(120).optional(),
    })
    .optional(),
});

export const publicMcpSearchProductsArgsSchema = z
  .object({
    query: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .describe('Product keywords, model name, or search phrase')
      .optional(),
    category: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .describe('Category name or slug filter')
      .optional(),
    brand: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .describe('Brand name filter')
      .optional(),
    condition: z
      .enum(['new', 'used', 'open_box', 'refurbished'])
      .describe('Product condition filter')
      .optional(),
    min_price: z
      .number()
      .finite()
      .min(0)
      .max(100_000_000)
      .describe('Minimum price in store currency')
      .optional(),
    max_price: z
      .number()
      .finite()
      .min(0)
      .max(100_000_000)
      .describe('Maximum price in store currency')
      .optional(),
    sort: z
      .enum(['relevance', 'price_asc', 'price_desc', 'newest'])
      .default('relevance')
      .describe('Result ordering'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(20)
      .default(10)
      .describe('Maximum number of products to return (1-20)'),
  })
  .strict()
  .refine(
    (value) =>
      value.min_price === undefined ||
      value.max_price === undefined ||
      value.min_price <= value.max_price,
    {
      message: 'min_price must be less than or equal to max_price',
      path: ['min_price'],
    }
  );

export const publicMcpGetProductArgsSchema = z
  .object({
    product_id: z
      .uuid()
      .describe('Product UUID from search_products')
      .optional(),
    slug: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .describe('Product URL slug')
      .optional(),
  })
  .strict()
  .refine((value) => Boolean(value.product_id) !== Boolean(value.slug), {
    message: 'Provide exactly one of product_id or slug',
  });

export const publicMcpBrowseCategoriesArgsSchema = z
  .object({
    limit: z
      .number()
      .int()
      .min(1)
      .max(50)
      .default(30)
      .describe('Maximum number of categories to return (1-50)'),
  })
  .strict();

export const publicMcpGetStoreInfoArgsSchema = z
  .object({
    topic: z
      .enum([
        'general',
        'contact',
        'shipping',
        'returns',
        'warranty',
        'policies',
      ])
      .describe('Optional section filter for store metadata and policies')
      .optional(),
  })
  .strict();

export const publicMcpToolCallParamsSchema = z.object({
  name: z.enum(PUBLIC_MCP_TOOL_NAMES),
  arguments: z.record(z.string(), z.unknown()).optional(),
});

export type PublicMcpJsonRpcId = z.infer<typeof publicMcpJsonRpcIdSchema>;
export type PublicMcpJsonRpcRequest = z.infer<
  typeof publicMcpJsonRpcRequestSchema
>;
export type PublicMcpSearchProductsArgs = z.infer<
  typeof publicMcpSearchProductsArgsSchema
>;
export type PublicMcpGetProductArgs = z.infer<
  typeof publicMcpGetProductArgsSchema
>;
export type PublicMcpBrowseCategoriesArgs = z.infer<
  typeof publicMcpBrowseCategoriesArgsSchema
>;
export type PublicMcpGetStoreInfoArgs = z.infer<
  typeof publicMcpGetStoreInfoArgsSchema
>;
