import type { ChatProductResult } from '@/ai/chat-product-result';
import {
  type EkaetteProductSpecResult,
  researchEkaetteProductSpecs,
} from '@/ai/ekaette-product-research';
import { OGABASSEY_OPENAI_MODEL_ID } from '@/app/api/chat/ogabassey-model-providers';
import { admitPaidPhoneShopping } from './admit-paid-phone-shopping';

export function createPhoneShoppingResearch(
  merchantId: string,
  signal: AbortSignal,
  alreadyAdmitted: boolean
) {
  return async (
    product: ChatProductResult,
    topic: EkaetteProductSpecResult['topic']
  ) => {
    if (signal.aborted) return null;
    const admitted =
      alreadyAdmitted || (await admitPaidPhoneShopping(merchantId));
    if (!admitted || signal.aborted) return null;
    return researchEkaetteProductSpecs({
      model: OGABASSEY_OPENAI_MODEL_ID,
      product,
      topic,
      abortSignal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
    });
  };
}
