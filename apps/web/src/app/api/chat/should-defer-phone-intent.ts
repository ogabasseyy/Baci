import {
  ACCESSORY_SIGNAL,
  hasUnsupportedStockRequest,
  LAPTOP_SIGNAL,
  nonCatalogRequest,
  TABLET_SIGNAL,
} from './fast-catalog-language';
import { hasExternalPhoneCapacity } from './has-external-phone-capacity';
import { isIndependentTopic } from './is-ogabassey-independent-topic';
import { isOgabasseyPhonePart } from './is-ogabassey-phone-part';
import { isUnrelatedPhoneDetailQuestion } from './is-unrelated-phone-detail-question';

export function shouldDeferPhoneIntent(latest: string, hasModel: boolean) {
  return (
    (!hasModel && isUnrelatedPhoneDetailQuestion(latest)) ||
    nonCatalogRequest.test(latest) ||
    ACCESSORY_SIGNAL.test(latest) ||
    LAPTOP_SIGNAL.test(latest) ||
    TABLET_SIGNAL.test(latest) ||
    isOgabasseyPhonePart(latest) ||
    /\bwhat(?:['’]s|\s+is)\s+new\b/i.test(latest) ||
    hasUnsupportedStockRequest(latest) ||
    hasExternalPhoneCapacity(latest) ||
    isIndependentTopic(latest) ||
    /\b(?:repair|broken|trade[ -]?in|swap|fix|sell my|vs\.?\s+(?:an?\s+)?(?:android|phones?))\b/i.test(
      latest
    )
  );
}
