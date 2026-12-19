import { handleCancelOrder } from '@/ai/chat-order-cancellation';
import {
  handleAddToCart,
  handleCheckPaymentStatus,
  handleCreateVirtualAccount,
  handleGetProductDetails,
  handleGetRecommendations,
  handleSearchProducts,
} from '@/ai/chat-tool-handlers';
import {
  type AddToCartParams,
  addToCartSchema,
  type CancelOrderParams,
  CHECKOUT_TOOL_NAMES,
  type CheckoutToolName,
  type CheckPaymentStatusParams,
  type CreateVirtualAccountParams,
  cancelOrderSchema,
  checkPaymentStatusSchema,
  createVirtualAccountSchema,
  type GetProductDetailsParams,
  type GetRecommendationsParams,
  getProductDetailsSchema,
  getRecommendationsSchema,
  type SearchProductsParams,
  searchProductsSchema,
  TOOL_DESCRIPTIONS,
} from '@/ai/chat-tools';
import { resolveMerchantOffers } from './merchant-offer';
import {
  type CatalogBudgetLimit,
  constrainSearchParamsWithBudget,
} from './ogabassey-catalog-agent-budget';

function didAiSdkToolCreateSideEffect(
  toolName: string,
  result: string
): boolean {
  try {
    const parsed = JSON.parse(result) as unknown;
    if (typeof parsed !== 'object' || parsed === null) {
      return false;
    }

    const maybeResult = parsed as {
      accountNumber?: unknown;
      orderId?: unknown;
      success?: unknown;
      status?: unknown;
    };

    if (toolName === 'cancelOrder') {
      return (
        maybeResult.success === true &&
        maybeResult.status === 'cancelled' &&
        typeof maybeResult.orderId === 'string' &&
        maybeResult.orderId.length > 0
      );
    }

    return (
      (typeof maybeResult.orderId === 'string' &&
        maybeResult.orderId.length > 0) ||
      (maybeResult.success === true &&
        typeof maybeResult.accountNumber === 'string' &&
        maybeResult.accountNumber.length > 0)
    );
  } catch {
    return false;
  }
}

export interface CreateAiSdkAgenticChatToolsOptions {
  wifiOnly?: boolean;
  catalogTenant?: { merchantId: string };
  abortSignal?: AbortSignal;
  limit?: CatalogBudgetLimit;
  models?: string[];
  selection?: { storage: number[]; colors: string[]; conditions: string[] };
  agenticCheckoutEnabled?: boolean;
  onSideEffect?: (toolName: string) => void;
  onToolResult?: (
    toolName: string,
    result: unknown,
    context?: { quantity?: number }
  ) => void;
}

// A `type` (not an `interface`) so the map keeps an implicit index
// signature and stays assignable to the AI SDK `ToolSet`.
export type AgenticChatToolMap = {
  searchProducts: {
    description: string;
    inputSchema: typeof searchProductsSchema;
    execute: (params: SearchProductsParams) => Promise<string>;
  };
  getProductDetails: {
    description: string;
    inputSchema: typeof getProductDetailsSchema;
    execute: (params: GetProductDetailsParams) => Promise<string>;
  };
  createVirtualAccount: {
    description: string;
    inputSchema: typeof createVirtualAccountSchema;
    execute: (params: CreateVirtualAccountParams) => Promise<string>;
  };
  checkPaymentStatus: {
    description: string;
    inputSchema: typeof checkPaymentStatusSchema;
    execute: (params: CheckPaymentStatusParams) => Promise<string>;
  };
  cancelOrder: {
    description: string;
    inputSchema: typeof cancelOrderSchema;
    execute: (params: CancelOrderParams) => Promise<string>;
  };
  getRecommendations: {
    description: string;
    inputSchema: typeof getRecommendationsSchema;
    execute: (params: GetRecommendationsParams) => Promise<string>;
  };
  addToCart: {
    description: string;
    inputSchema: typeof addToCartSchema;
    execute: (params: AddToCartParams) => Promise<string>;
  };
};

export type ReadOnlyAgenticChatToolMap = Omit<
  AgenticChatToolMap,
  CheckoutToolName
>;

// The overloads keep the return type honest about the checkout gate: callers
// that statically disable checkout cannot type-check a checkout tool call,
// while enabled callers (and the default) keep the full map.
export function createAiSdkAgenticChatTools(
  sessionId: string,
  options?: CreateAiSdkAgenticChatToolsOptions & {
    agenticCheckoutEnabled?: true;
  }
): AgenticChatToolMap;
export function createAiSdkAgenticChatTools(
  sessionId: string,
  options: CreateAiSdkAgenticChatToolsOptions & {
    agenticCheckoutEnabled: false;
  }
): ReadOnlyAgenticChatToolMap;
export function createAiSdkAgenticChatTools(
  sessionId: string,
  options?: CreateAiSdkAgenticChatToolsOptions
): AgenticChatToolMap | ReadOnlyAgenticChatToolMap;
export function createAiSdkAgenticChatTools(
  sessionId: string,
  options: CreateAiSdkAgenticChatToolsOptions = {}
): AgenticChatToolMap | ReadOnlyAgenticChatToolMap {
  // The AI SDK executes a single step's tool calls concurrently (Promise.all).
  // A model that emits the SAME side-effecting call twice in one step (a common
  // uncertainty pattern) would otherwise run each independently — inserting a
  // duplicate chat_orders row or double-cancelling an order. Collapse concurrent
  // identical side-effecting calls onto one in-flight promise so the duplicate
  // reuses the first execution's result instead of triggering a second side
  // effect. Keyed by tool + args, so genuinely distinct calls (e.g. cancelling
  // two different orders in one turn) still each run. Map is per-request (this
  // factory is called once per chat request).
  const inFlightSideEffects = new Map<string, Promise<string>>();
  const dedupeSideEffect = (
    key: string,
    run: () => Promise<string>
  ): Promise<string> => {
    const existing = inFlightSideEffects.get(key);
    if (existing) {
      return existing;
    }
    // Clear the entry once the call SETTLES so this stays a true in-flight guard:
    // only overlapping concurrent duplicates collapse. A later sequential call
    // (e.g. a legitimate re-attempt in a subsequent tool round) — or a retry
    // after this attempt REJECTED — must run again rather than replay a stale or
    // failed result.
    const pending = run().finally(() => {
      inFlightSideEffects.delete(key);
    });
    inFlightSideEffects.set(key, pending);
    return pending;
  };

  // Enforce the same local requirements before presenting a card or
  // returning a tool result. A configurable parent cannot prove its SKU.
  const selected = options.selection;
  const models = options.models ?? [];
  const { catalogTenant, abortSignal } = options;
  const constrained =
    !!catalogTenant ||
    !!options.wifiOnly ||
    !!options.limit ||
    !!selected ||
    models.length > 0;
  const offers = (
    items: Parameters<typeof resolveMerchantOffers>[0],
    limit = options.limit,
    minPrice?: number
  ) =>
    resolveMerchantOffers(
      items,
      () => ({
        limit,
        minPrice,
        models,
        selection: selected,
        wifiOnly: options.wifiOnly,
      }),
      abortSignal
    );
  const tools: AgenticChatToolMap = {
    searchProducts: {
      description: TOOL_DESCRIPTIONS.searchProducts,
      inputSchema: searchProductsSchema,
      execute: async (params: SearchProductsParams) => {
        // Never send arbitrary candidate labels to catalogue search.
        // Resolve the bounded set of slots locally on every tool attempt.
        const queries: SearchProductsParams[] = models.length
          ? models.map((query) => ({ query }))
          : [params];
        const results = await Promise.all(
          queries.map((query) => {
            const bounded = constrainSearchParamsWithBudget(
              query,
              options.limit
            );
            return constrained
              ? handleSearchProducts(
                  bounded,
                  catalogTenant,
                  abortSignal,
                  'ranked-option-price'
                )
              : handleSearchProducts(bounded);
          })
        );
        const found =
          results.length === 1
            ? results[0]
            : {
                products: [
                  ...new Map(
                    results.flatMap((r) =>
                      r.products.map((p) => [p.id, p] as const)
                    )
                  ).values(),
                ],
                total: 0,
              };
        const limit =
          !models.length &&
          params.maxPrice !== undefined &&
          (!options.limit || params.maxPrice < options.limit.amount)
            ? { amount: params.maxPrice, exclusive: false }
            : options.limit;
        const products = constrained
          ? await offers(
              found.products,
              limit,
              models.length ? undefined : params.minPrice
            )
          : found.products;
        const result = constrained
          ? { products, total: products.length }
          : found;
        options.onToolResult?.('searchProducts', result);
        return JSON.stringify(result);
      },
    },
    getProductDetails: {
      description: TOOL_DESCRIPTIONS.getProductDetails,
      inputSchema: getProductDetailsSchema,
      execute: async (params: GetProductDetailsParams) => {
        const item = constrained
          ? await handleGetProductDetails(
              params,
              catalogTenant,
              abortSignal,
              'throw'
            )
          : await handleGetProductDetails(params);
        const result =
          constrained && item ? ((await offers([item]))[0] ?? null) : item;
        options.onToolResult?.('getProductDetails', result);
        return JSON.stringify(result);
      },
    },
    createVirtualAccount: {
      description: TOOL_DESCRIPTIONS.createVirtualAccount,
      inputSchema: createVirtualAccountSchema,
      // Side-effecting (inserts a chat_orders row): dedupe concurrent duplicates.
      execute: (params: CreateVirtualAccountParams) =>
        dedupeSideEffect(
          `createVirtualAccount:${JSON.stringify(params)}`,
          async () => {
            const toolResult = await handleCreateVirtualAccount(
              params,
              sessionId
            );
            options.onToolResult?.('createVirtualAccount', toolResult);
            const result = JSON.stringify(toolResult);
            if (didAiSdkToolCreateSideEffect('createVirtualAccount', result)) {
              options.onSideEffect?.('createVirtualAccount');
            }
            return result;
          }
        ),
    },
    checkPaymentStatus: {
      description: TOOL_DESCRIPTIONS.checkPaymentStatus,
      inputSchema: checkPaymentStatusSchema,
      execute: async (params: CheckPaymentStatusParams) => {
        const result = await handleCheckPaymentStatus(params, sessionId);
        options.onToolResult?.('checkPaymentStatus', result);
        return JSON.stringify(result);
      },
    },
    cancelOrder: {
      description: TOOL_DESCRIPTIONS.cancelOrder,
      inputSchema: cancelOrderSchema,
      // Order cancellation must work for existing storefront orders, not only
      // orders created in this chat session. The handler verifies merchant
      // scope, order reference, customer email, and cancellable order status.
      // Side-effecting: dedupe concurrent duplicate cancels of the same order.
      execute: (params: CancelOrderParams) =>
        dedupeSideEffect(`cancelOrder:${JSON.stringify(params)}`, async () => {
          const toolResult = await handleCancelOrder(params);
          options.onToolResult?.('cancelOrder', toolResult);
          const result = JSON.stringify(toolResult);
          if (didAiSdkToolCreateSideEffect('cancelOrder', result)) {
            options.onSideEffect?.('cancelOrder');
          }
          return result;
        }),
    },
    getRecommendations: {
      description: TOOL_DESCRIPTIONS.getRecommendations,
      inputSchema: getRecommendationsSchema,
      execute: async (params: GetRecommendationsParams) => {
        const items = constrained
          ? await handleGetRecommendations(params, catalogTenant, abortSignal)
          : await handleGetRecommendations(params);
        const result = constrained ? await offers(items) : items;
        options.onToolResult?.('getRecommendations', result);
        return JSON.stringify(result);
      },
    },
    addToCart: {
      description: TOOL_DESCRIPTIONS.addToCart,
      inputSchema: addToCartSchema,
      execute: async (params: AddToCartParams) => {
        const result = await handleAddToCart(params);
        options.onToolResult?.('addToCart', result, {
          quantity: params.quantity,
        });
        return JSON.stringify(result);
      },
    },
  };

  // When the tenant disables agentic checkout, the model must not even see
  // the commerce tools — execution-time fail-closed alone still lets it
  // promise payments and cancellations it cannot fulfil. Payment-status
  // checks go too: the handler is guaranteed to report not_found without a
  // checkout-capable tenant, which would mislead customers about real
  // payments. The Omit return type keeps the type honest about the removed
  // keys so no caller can type-check a checkout tool call that would
  // throw at runtime.
  if (options.agenticCheckoutEnabled === false) {
    const readOnlyTools: Partial<AgenticChatToolMap> = { ...tools };
    for (const name of CHECKOUT_TOOL_NAMES) {
      delete readOnlyTools[name];
    }
    return readOnlyTools as ReadOnlyAgenticChatToolMap;
  }

  return tools;
}
