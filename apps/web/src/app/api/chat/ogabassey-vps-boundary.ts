import type { StorefrontAgentUiProduct } from '@/schemas/storefront-agent-ui-contract';
import { actionRequest, hasCatalogProductCue } from './fast-catalog-language';
import { isPhoneBuyingAdvice } from './is-phone-buying-advice';
import {
  hasForeignCurrencyMention,
  validatePriceSpans,
} from './ogabassey-catalog-agent-prices';
import { OGABASSEY_UNVERIFIED_MUTATION_ACTION } from './ogabassey-model-providers';
import { parsePhoneOptions } from './ogabassey-phone-options';

// Transport eligibility only. Ambiguous turns stay with the local assistant.
const contact =
  /@|https?:|\b(?:address|street|avenue|road|crescent|estate|junction|apartment|postcod[e]|courier|send to|pickup|whatsapp|contact|call me|name is|email|tel|rd|ave|st)\b/iu;
const spokenDigits =
  /(?:\b(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)\b[\s,.-]*){4}/iu;
const followUp =
  /\b(?:stock|available|availability|price|cost|how much|storage|colou?rs?|condition|compare|better|cheaper|original choice|camera|battery|which one|recommend)\b/iu;
export function eligibleShoppingQuestion(text: string, hasCards: boolean) {
  if (actionRequest.test(text) || contact.test(text) || spokenDigits.test(text))
    return false;
  if (hasCatalogProductCue(text)) return true;
  if (!hasCards) return false;
  const options = parsePhoneOptions(text);
  return (
    followUp.test(text) ||
    isPhoneBuyingAdvice(text) ||
    Boolean(
      options.storage.length ||
        options.colors.length ||
        options.conditions.length
    )
  );
}

const forbidden =
  /@|https?:|www\.|\b(?:bank|pay|payments?|account|deposit|transfer|refund|otp|pin|checkout|whatsapp|password|send money|card details)\b|(?:\d[ .-]*){10}/iu;

export function acceptsShoppingNarration(
  text: string,
  products: StorefrontAgentUiProduct[],
  prices: Set<number>
) {
  if (
    forbidden.test(text) ||
    OGABASSEY_UNVERIFIED_MUTATION_ACTION.test(text) ||
    hasForeignCurrencyMention(text, 'NGN')
  )
    return false;
  if (
    !products.length &&
    /\b(?:stock|available|availability|sold out|price)\b/i.test(text)
  )
    return false;
  // Require canonical naira amounts, preserving fractions even when two SKUs
  // differ by less than one naira. Reject bare prices and unsupported scales.
  const spans = validatePriceSpans(text, undefined, () => true, products);
  if (!spans.valid) return false;
  for (const { start, end } of spans.spans) {
    const amount = text.slice(start, end);
    if (
      !/^₦(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/.test(amount) ||
      !prices.has(Number(amount.slice(1).replaceAll(',', '')))
    )
      return false;
  }
  return spans.spans.length === Array.from(text.matchAll(/₦/g)).length;
}
