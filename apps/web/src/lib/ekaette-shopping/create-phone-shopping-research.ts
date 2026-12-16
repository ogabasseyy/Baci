import type { ChatProductResult } from '@/ai/chat-product-result';
import {
  type EkaetteProductSpecResult,
  researchEkaetteProductSpecs,
} from '@/ai/ekaette-product-research';
import { OGABASSEY_CHAT_MODEL_ID } from '@/app/api/chat/ogabassey-model-providers';
import { withTimeout } from '@/app/api/chat/route-helpers';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import { admitPaidPhoneShopping } from './admit-paid-phone-shopping';

export function createPhoneShoppingResearch(
  merchantId: string,
  signal: AbortSignal,
  alreadyAdmitted: boolean,
  deadlineMs = Number.POSITIVE_INFINITY,
  focus?: ShoppingPlan['researchFocus']
) {
  return async (
    product: ChatProductResult,
    topic: EkaetteProductSpecResult['topic']
  ) => {
    // Optional manufacturer evidence must leave time to checkpoint and
    // deliver the verified listings, even if a provider ignores cancellation.
    const remaining = Math.min(6000, deadlineMs - Date.now() - 500);
    if (signal.aborted || remaining <= 0) return null;
    const abortSignal = AbortSignal.any([
      signal,
      AbortSignal.timeout(remaining),
    ]);
    const lookup = async () => {
      const admitted =
        alreadyAdmitted || (await admitPaidPhoneShopping(merchantId));
      if (!admitted || abortSignal.aborted) return null;
      return researchEkaetteProductSpecs({
        model: OGABASSEY_CHAT_MODEL_ID,
        product,
        topic,
        focus,
        abortSignal,
      });
    };
    try {
      return await withTimeout(lookup(), remaining, 'Phone research timed out');
    } catch {
      return null;
    }
  };
}
