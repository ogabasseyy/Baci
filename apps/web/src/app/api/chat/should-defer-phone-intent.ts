import {
  hasAccessorySignal,
  hasNegatedBudget,
  hasUnsupportedStockRequest,
  LAPTOP_SIGNAL,
  nonCatalogRequest,
  resolveWifiOnly,
  TABLET_SIGNAL,
} from './fast-catalog-language';
import { hasExternalPhoneCapacity } from './has-external-phone-capacity';
import { hasUnrecognizedHandset } from './has-unrecognized-handset';
import { isIndependentTopic } from './is-ogabassey-independent-topic';
import { isOgabasseyPhonePart } from './is-ogabassey-phone-part';
import { isUnrelatedPhoneDetailQuestion } from './is-unrelated-phone-detail-question';

const UNRECOGNIZED_MODEL =
  /\b(?:iphone\s*(?:\d|se\b|x\b)|(?:samsung\s+|galaxy\s*)(?:[a-z]|note)\s*\d|(?:google\s+)?pixel\s*\d)/i;

export function shouldDeferPhoneIntent(
  latest: string,
  hasModel: boolean,
  resolvedReference = false,
  technicalDiscussion = false
) {
  return (
    hasUnrecognizedHandset(latest) ||
    resolveWifiOnly(latest).wifiOnly ||
    (!hasModel &&
      (UNRECOGNIZED_MODEL.test(latest) ||
        (!technicalDiscussion &&
          !resolvedReference &&
          isUnrelatedPhoneDetailQuestion(latest)))) ||
    nonCatalogRequest.test(latest) ||
    hasNegatedBudget(latest) ||
    hasAccessorySignal(latest) ||
    LAPTOP_SIGNAL.test(latest) ||
    TABLET_SIGNAL.test(latest) ||
    isOgabasseyPhonePart(latest) ||
    (!technicalDiscussion && /\bwhat(?:['’]s|\s+is)\s+new\b/i.test(latest)) ||
    hasUnsupportedStockRequest(latest) ||
    hasExternalPhoneCapacity(latest) ||
    isIndependentTopic(latest) ||
    /\b(?:repair|broken|trade[ -]?in|swap|fix|sell my|vs\.?\s+(?:an?\s+)?(?:android|phones?))\b/i.test(
      latest
    )
  );
}
