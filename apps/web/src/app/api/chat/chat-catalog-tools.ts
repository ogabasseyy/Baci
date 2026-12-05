import type { ToolExecutionOptions } from 'ai';
import {
  handleGetProductDetails,
  handleSearchProducts,
} from '@/ai/chat-catalog-handlers';
import {
  type GetProductDetailsParams,
  getProductDetailsSchema,
  type SearchProductsParams,
  searchProductsSchema,
  TOOL_DESCRIPTIONS,
} from '@/ai/chat-tools';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';

/** The catalog fallback has no checkout or order-mutation authority. */
export function createReadOnlyCatalogTools(
  _sessionId: string,
  options: {
    tenant: Pick<AgenticChatTenant, 'merchantId'>;
    signal: AbortSignal;
    onToolResult?: (
      toolName: string,
      result: unknown,
      context?: { quantity?: number }
    ) => void;
  }
) {
  return {
    searchProducts: {
      description: TOOL_DESCRIPTIONS.searchProducts,
      inputSchema: searchProductsSchema,
      // Optional category/minPrice/maxPrice filters must remain non-strict
      // under OpenAI Responses API function-calling normalization.
      strict: false,
      execute: async (
        params: SearchProductsParams,
        execution?: Pick<ToolExecutionOptions, 'abortSignal'>
      ) => {
        const result = await handleSearchProducts(
          params,
          options.tenant,
          execution?.abortSignal ?? options.signal
        );
        options.onToolResult?.('searchProducts', result);
        return JSON.stringify(result);
      },
    },
    getProductDetails: {
      description: TOOL_DESCRIPTIONS.getProductDetails,
      inputSchema: getProductDetailsSchema,
      execute: async (
        params: GetProductDetailsParams,
        execution?: Pick<ToolExecutionOptions, 'abortSignal'>
      ) => {
        const result = await handleGetProductDetails(
          params,
          options.tenant,
          execution?.abortSignal ?? options.signal
        );
        options.onToolResult?.('getProductDetails', result);
        return JSON.stringify(result);
      },
    },
  };
}
