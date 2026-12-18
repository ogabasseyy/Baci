import { after } from 'next/server';
import type { ChatProductResult } from '@/ai/chat-product-result';
import {
  type EkaetteProductSpecResult,
  researchEkaetteProductSpecs,
} from '@/ai/ekaette-product-research';
import { isProviderCoolingDown } from '@/ai/provider-cooldown';
import { OGABASSEY_CHAT_MODEL_ID } from '@/app/api/chat/ogabassey-model-providers';
import { withTimeout } from '@/app/api/chat/route-helpers';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import { admitPaidPhoneShopping } from './admit-paid-phone-shopping';

// Coalesce public lookups only. Each turn still checks its own live offers.
const warming = new Map<string, Promise<EkaetteProductSpecResult | null>>();

export function createPhoneShoppingResearch(
  merchantId: string,
  signal: AbortSignal,
  alreadyAdmitted: boolean,
  deadlineMs = Number.POSITIVE_INFINITY,
  focus?: ShoppingPlan['researchFocus'],
  synthesisReserveMs = 0,
  deferResearch = false
) {
  return async (
    product: ChatProductResult,
    topic: EkaetteProductSpecResult['topic']
  ) => {
    // Optional manufacturer evidence must leave time to checkpoint and
    // deliver the verified listings, even if a provider ignores cancellation.
    const available = deadlineMs - Date.now() - 500;
    if (signal.aborted || available <= 0) return null;
    const remaining = Math.min(6000, available - synthesisReserveMs);
    const request = { model: OGABASSEY_CHAT_MODEL_ID, product, topic, focus };
    if (isProviderCoolingDown(`openai:${request.model}`)) {
      return alreadyAdmitted
        ? researchEkaetteProductSpecs({
            ...request,
            cacheOnly: true,
            abortSignal: signal,
          })
        : null;
    }
    const keyFor = (scope: typeof focus) =>
      JSON.stringify([
        merchantId,
        product.brand,
        product.name,
        product.slug,
        topic,
        scope,
        request.model,
      ]);
    const key = keyFor(focus);
    if (deferResearch && alreadyAdmitted && remaining > 0) {
      const cached = await researchEkaetteProductSpecs({
        ...request,
        abortSignal: signal,
        cacheOnly: true,
      });
      if (cached || signal.aborted) return cached;
      if (warming.has(key) || warming.size >= 16) return null;
      // Start now so a quick follow-up can use the evidence. Next keeps the
      // bounded task alive after delivery, without blocking the buyer.
      const task = withTimeout(
        researchEkaetteProductSpecs({
          ...request,
          abortSignal: AbortSignal.timeout(6000),
        }),
        6000,
        'Background research timed out'
      )
        .catch(() => null)
        .finally(() => {
          warming.delete(key);
        });
      warming.set(key, task);
      try {
        after(async () => {
          await task;
        });
      } catch {
        // Standalone callers have no Next lifecycle. The task is still bounded.
      }
      return null;
    }
    if (remaining <= 0) {
      // Reuse previously verified facts without starting another external call.
      return alreadyAdmitted
        ? researchEkaetteProductSpecs({
            ...request,
            abortSignal: signal,
            cacheOnly: true,
          })
        : null;
    }
    if (focus && alreadyAdmitted && synthesisReserveMs) {
      const exact = await researchEkaetteProductSpecs({
        ...request,
        cacheOnly: true,
        abortSignal: signal,
      });
      if (signal.aborted) return null;
      if (exact) return exact;
    }
    const abortSignal = AbortSignal.any([
      signal,
      AbortSignal.timeout(remaining),
    ]);
    const lookup = async () => {
      const admitted =
        alreadyAdmitted || (await admitPaidPhoneShopping(merchantId));
      if (!admitted || abortSignal.aborted) return null;
      const active = warming.get(key);
      if (active) return active;
      return researchEkaetteProductSpecs({
        ...request,
        abortSignal,
      });
    };
    // A technical question gets a live lookup. Preserve time for the
    // model to reason even when search is slower than the initial answer.
    const pending = withTimeout(
      lookup(),
      remaining,
      'Phone research timed out'
    ).catch(() => null);
    // A broader lookup for exactly this product and topic may already be
    // almost done. Race it against the focused query within the same budget.
    const broad =
      focus && alreadyAdmitted ? warming.get(keyFor(undefined)) : undefined;
    const inlineMs = broad ? 2100 : 1500;
    if (!alreadyAdmitted || !synthesisReserveMs || remaining <= inlineMs)
      return pending;
    const keepAlive = () => {
      if (signal.aborted) return;
      try {
        after(async () => {
          await pending;
        });
      } catch {
        // Standalone callers still respect the original deadline.
      }
    };
    // A completed same-topic lookup used to be consulted only after the
    // entire inline timeout. Prefer an exact hit, otherwise let the already
    // verified public facts unblock synthesis while the focus refresh runs.
    const broader =
      broad ??
      (focus
        ? researchEkaetteProductSpecs({
            ...request,
            focus: undefined,
            cacheOnly: true,
            abortSignal: signal,
          }).catch(() => null)
        : undefined);
    const first = broader
      ? Promise.race([
          pending.then((spec) => (spec ? { spec, refresh: false } : null)),
          broader.then((spec) => (spec ? { spec, refresh: true } : null)),
        ]).then(async (winner) => {
          if (winner) return winner;
          const spec = (await pending) ?? (await broader);
          return { spec, refresh: false };
        })
      : pending.then((spec) => ({ spec, refresh: false }));
    try {
      const { spec, refresh } = await withTimeout(
        first,
        inlineMs,
        'Continue research after reply'
      );
      if (refresh) keepAlive();
      return signal.aborted ? null : spec;
    } catch {
      keepAlive();
      return null;
    }
  };
}
