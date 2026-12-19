import { analyzeFastCatalogBudget } from './fast-catalog-budget';
import * as catalogLanguage from './fast-catalog-language';
import { merchantLookupSubject } from './get-phone-lookup-subject';

export function catalogSearchTerms(
  text: string,
  keepProductTypes = false
): string {
  const catalogText = catalogLanguage.stripCatalogAvailabilityPhrases(
    analyzeFastCatalogBudget(text).searchText
  );
  return catalogLanguage
    .normalizeCatalogSearchNouns(
      catalogLanguage.stripRelativePricePhrases(
        catalogLanguage.normalizeUseCasePhrases(
          catalogLanguage.catalogConnectivity(catalogText).operand
        )
      )
    )
    .replace(/\bi['’](?:m|d|ll|ve)\b/gi, ' ')
    .replace(/\ball\s+(?:brands?|models?)\b/gi, ' ')
    .replace(/\bbrands\b/gi, ' ')
    .replace(
      /\b(?:show|me|find|please|recommend|recommendation|suggest|looking|for|buy|order|shop|sell|carry|best|good|great|cheap|affordable|(gaming|camera|smartphones?|phones?|laptops?|notebooks?|tablets?)|with|under|actually|instead|about|a|an|the|my|what|which|is|am|are|available|can|should|i|need|want|get|got|do|does|you|have|of|and|how|much|price|cost|any|in|store|to|it|that|this)\b/gi,
      (_, productType?: string) =>
        keepProductTypes && productType ? productType : ' '
    )
    .replace(/\bbattery\b(?!\s+(?:charger|case)\b)/gi, (noun) =>
      keepProductTypes ? noun : ' '
    )
    .replace(/[?!,;:]+|(?<!\d)\.|\.(?!\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}
// The same merchant-local product operand must own both the search and
// the limit. It is never part of a recovery provider's shopping request.
export function merchantSearchTerms(text: string, currency: string) {
  return (
    merchantLookupSubject(text, currency) ??
    catalogSearchTerms(
      analyzeFastCatalogBudget(text, currency).searchText,
      true
    )
  );
}
