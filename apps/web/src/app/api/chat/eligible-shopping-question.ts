import { actionRequest, hasCatalogProductCue } from './fast-catalog-language';
import { isPublicShoppingText } from './is-public-shopping-text';

// Conversation context establishes the shopping flow. Let the model interpret
// follow-ups without attempting to classify individual words or colours.
export function eligibleShoppingQuestion(text: string, hasCards: boolean) {
  return (
    !actionRequest.test(text) &&
    isPublicShoppingText(text) &&
    (hasCards ||
      hasCatalogProductCue(text) ||
      /\b(?:tecno|infinix|xiaomi|redmi|oppo|huawei|nokia)\b/i.test(text))
  );
}
