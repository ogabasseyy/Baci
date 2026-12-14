import type { StorefrontAgentUiProduct } from '@/schemas/storefront-agent-ui-contract';
import { hasGroundedSpecAndPolicyClaims } from './ogabassey-catalog-agent-attributes';
import {
  hasForeignCurrencyMention,
  validatePriceSpans,
} from './ogabassey-catalog-agent-prices';
import { OGABASSEY_UNVERIFIED_MUTATION_ACTION } from './ogabassey-model-providers';

const forbidden =
  /@|https?:|www\.|\b(?:deliver\w*|shipping|shipped|warrant\w*|pickup|pick up|reserved?|guarantee\w*|tomorrow|scarce|limited stock|left|bank|pay|payments?|account|deposit|transfer|refund|otp|pin|checkout|whatsapp|password|send money|card details)\b|(?:\d[ .-]*){10}/iu;

export function acceptsShoppingNarration(
  text: string,
  products: StorefrontAgentUiProduct[],
  prices: Set<number>,
  replacementOffer?: string
) {
  if (
    forbidden.test(text) ||
    /\b(?:hundred|thousand|million|billion|naira|kobo|NGN)\b/iu.test(text) ||
    (!replacementOffer && !hasGroundedSpecAndPolicyClaims(text, products)) ||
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
