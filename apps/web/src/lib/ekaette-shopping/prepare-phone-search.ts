import { handleSearchProducts } from '@/ai/chat-catalog-handlers';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';

// Request-local hints only. The planner still decides whether to shop,
// and option inspection still reads the current inventory after planning.
export function preparePhoneSearch(
  merchantId: string,
  signal: AbortSignal,
  text: string
) {
  const lookup = async (query: string, maxPrice?: number) => {
    signal.throwIfAborted();
    return (
      await handleSearchProducts(
        { query, maxPrice },
        { merchantId },
        signal,
        'ranked-option-price'
      )
    ).products;
  };
  const models = new Set(
    matchOgabasseyPhoneModels(text).map((hit) => hit.model)
  );
  const pending = new Map<
    string,
    Promise<Awaited<ReturnType<typeof lookup>> | null>
  >();
  if (!signal.aborted && models.size <= 2) {
    for (const model of models)
      pending.set(
        model,
        lookup(model).catch(() => null)
      );
  }
  return async (query: string, maxPrice?: number) => {
    signal.throwIfAborted();
    const early = maxPrice === undefined ? pending.get(query) : undefined;
    if (early) {
      const products = await early;
      signal.throwIfAborted();
      if (products) return products;
    }
    return lookup(query, maxPrice);
  };
}
