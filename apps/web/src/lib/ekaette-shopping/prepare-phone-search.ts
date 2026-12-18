import { handleSearchProducts } from '@/ai/chat-catalog-handlers';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';

import { readPhoneCatalog } from './read-phone-catalog';
// Request-local hints only. The planner still decides whether to shop,
// and option inspection still reads the current inventory after planning.
export function preparePhoneSearch(
  tenant: Pick<AgenticChatTenant, 'merchantId'>,
  signal: AbortSignal,
  text: string
) {
  const lookup = (query: string, maxPrice?: number, retryTimeout = false) =>
    readPhoneCatalog(
      signal,
      async (attempt) =>
        (
          await handleSearchProducts(
            { query, maxPrice },
            tenant,
            attempt,
            'ranked-option-price'
          )
        ).products,
      retryTimeout
    );
  const models = new Set(
    matchOgabasseyPhoneModels(text).map((hit) => hit.model)
  );
  const pending = new Map<
    string,
    Promise<Awaited<ReturnType<typeof lookup>> | null>
  >();
  if (!signal.aborted && models.size <= 2) {
    for (const model of models) {
      // An optional head start must never leave the turn waiting on the
      // public client's long timeout. Only retry if the plan needs this model.
      pending.set(
        model,
        lookup(model).catch(() => null)
      );
    }
  }
  return async (query: string, maxPrice?: number) => {
    signal.throwIfAborted();
    const early = maxPrice === undefined ? pending.get(query) : undefined;
    if (early) {
      const products = await early;
      signal.throwIfAborted();
      if (products) return products;
    }
    // A speculative read already counted as the first attempt.
    return lookup(query, maxPrice, !early);
  };
}
