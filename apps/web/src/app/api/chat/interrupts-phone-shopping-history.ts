import { nonCatalogRequest } from './fast-catalog-language';
import { isIndependentTopic } from './is-ogabassey-independent-topic';

export function interruptsPhoneShoppingHistory(text: string) {
  return (
    isIndependentTopic(text) ||
    nonCatalogRequest.test(
      text.replace(/\bwarrant(?:y|ies)(?:\s+polic(?:y|ies))?\b/gi, '')
    )
  );
}
