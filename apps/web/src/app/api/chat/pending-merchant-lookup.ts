import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import {
  pendingBudgetExclusive,
  spendingAnswer,
} from '@/lib/ekaette-shopping/read-shopping-amounts';
import type { Advice } from '@/lib/ekaette-shopping/shopping-advice';
import { turnReceipt } from '@/lib/ekaette-shopping/shopping-checkpoint';
import { shoppingBrief } from '@/lib/ekaette-shopping/shopping-evidence';
import type { OgabasseyChatTurn } from './classify-ogabassey-chat-turn';
import { analyzeFastCatalogBudget } from './fast-catalog-budget';
import { renderCatalogResponse } from './fast-catalog-response';
import {
  lookupIdentity,
  recoverMerchantLookup,
  usesMerchantLookup,
} from './recover-merchant-lookup';
import { withTimeout } from './route-helpers';

export function unavailableCatalogue(
  request: Request,
  tenant: AgenticChatTenant
) {
  return renderCatalogResponse(request, tenant, {
    events: [],
    unavailable: true,
    text: 'I couldn’t check this store’s catalogue just now. Store support can help verify the item.',
  });
}

// The signed-in store context owns the pending lookup. No query is
// stored with the receipt or forwarded to any planner on resumption.
export function pendingMerchantLookup(
  tenant: AgenticChatTenant,
  remainingRouteMs: () => number
) {
  // Both entry points use the original route deadline. All reads share
  // one cancellation signal and one wall-clock budget, including any
  // underlying client that fails to honour cancellation.
  async function resolve(
    request: Request,
    text: string,
    brief: ReturnType<typeof shoppingBrief>,
    previous?: string,
    bound?: { productId?: string; variantId?: string }
  ) {
    const remaining = remainingRouteMs();
    if (remaining > 0 && !request.signal.aborted) {
      const signal = AbortSignal.any([
        request.signal,
        AbortSignal.timeout(remaining),
      ]);
      try {
        return await withTimeout(
          recoverMerchantLookup(
            request,
            signal,
            tenant,
            text,
            brief,
            previous,
            bound
          ),
          remaining,
          'Catalogue deadline reached'
        );
      } catch {
        // Render the same safe outage response as a failed inventory read.
      }
    }
    return unavailableCatalogue(request, tenant);
  }

  const receipt = turnReceipt(tenant.merchantId, 'lookup');
  const identity = (text: string, prompt: string) =>
    JSON.stringify([tenant.currencyCode, text, prompt]);
  return {
    resolve,
    issue: (
      text: string,
      prompt: string,
      previous?: string,
      objective?: Advice
    ) => {
      const { productId, variantId } = lookupIdentity(
        text,
        tenant.currencyCode,
        previous
      );
      return receipt.issue(
        identity(text, prompt),
        productId,
        objective,
        variantId
      );
    },
    async resume(request: Request, history: readonly OgabasseyChatTurn[]) {
      const token = request.headers.get('x-baci-shopping-state');
      const [original, prompt, answer] = history.slice(-3);
      if (
        !token ||
        original?.role !== 'user' ||
        prompt?.role !== 'assistant' ||
        answer?.role !== 'user'
      )
        return;
      const saved = await receipt.read(
        token,
        identity(original.content, prompt.content)
      );
      if (!saved) return;
      // Only the authenticated original owns the previous bound and task.
      // A corrected amount changes neither the subject nor the operation.
      const budget = spendingAnswer(
        answer.content,
        tenant.currencyCode,
        pendingBudgetExclusive(original.content)
      );
      if (!budget) return;
      const brief = {
        ...shoppingBrief(
          original.content,
          tenant.currencyCode,
          saved.objective
        ),
        budget,
        requiresBudgetClarification: undefined,
      };
      // Local stock and price lookups can also be bound to a displayed SKU.
      // Keep all other typed advice on the advisory path, including its topic.
      if (
        saved.objective &&
        brief.action !== 'price' &&
        brief.action !== 'stock' &&
        !usesMerchantLookup(brief)
      )
        return { decision: brief };
      const corrected = analyzeFastCatalogBudget(
        original.content,
        tenant.currencyCode,
        'corrected'
      );
      if (corrected.unresolvedRange)
        return renderCatalogResponse(request, tenant, {
          events: [],
          text: 'Please send the item and your new spending limit together so I can check the right options.',
        });
      return resolve(
        request,
        corrected.searchText.trim(),
        brief,
        undefined,
        saved
      );
    },
  };
}
