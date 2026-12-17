import { handleSearchProducts } from '@/ai/chat-catalog-handlers';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';

const READ_MS = 1500;

// Restrict this to idempotent catalogue reads. Bound the wait even when
// the adapter ignores cancellation, and discard any late result.
export async function readPhoneCatalog<T>(
  signal: AbortSignal,
  read: (attempt: AbortSignal) => Promise<T>,
  retryTimeout = false
): Promise<T> {
  signal.throwIfAborted();
  const controller = new AbortController();
  const attempt = AbortSignal.any([signal, controller.signal]);
  const timer = setTimeout(() => controller.abort(), READ_MS);
  const expiry = Promise.withResolvers<never>();
  const onAbort = () => expiry.reject(attempt.reason);
  attempt.addEventListener('abort', onAbort, { once: true });
  try {
    return await Promise.race([expiry.promise, read(attempt)]);
  } catch (error) {
    signal.throwIfAborted();
    if (!retryTimeout || !controller.signal.aborted) throw error;
  } finally {
    clearTimeout(timer);
    attempt.removeEventListener('abort', onAbort);
  }
  return readPhoneCatalog(signal, read);
}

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
