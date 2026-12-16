import { handleSearchProducts } from '@/ai/chat-catalog-handlers';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';

// Request-local hints only. The planner still decides whether to shop,
// and option inspection still reads the current inventory after planning.
export function preparePhoneSearch(
  merchantId: string,
  signal: AbortSignal,
  text: string
) {
  const lookup = async (
    query: string,
    maxPrice?: number,
    readSignal = signal
  ) => {
    signal.throwIfAborted();
    return (
      await handleSearchProducts(
        { query, maxPrice },
        { merchantId },
        readSignal,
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
    for (const model of models) {
      // An optional head start must never leave the turn waiting on the
      // public client's long timeout. Only retry if the plan needs this model.
      const controller = new AbortController();
      const readSignal = AbortSignal.any([signal, controller.signal]);
      const timer = setTimeout(() => controller.abort(), 1500);
      const expired = new Promise<null>((resolve) =>
        readSignal.addEventListener('abort', () => resolve(null), {
          once: true,
        })
      );
      pending.set(
        model,
        Promise.race([
          lookup(model, undefined, readSignal).catch(() => null),
          expired,
        ]).finally(() => clearTimeout(timer))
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
    return lookup(query, maxPrice);
  };
}
