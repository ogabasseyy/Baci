import type { StorefrontAgentUiProduct } from '@/schemas/storefront-agent-ui-contract';
import { hasGroundedCatalogResultText } from './ogabassey-catalog-agent-grounding';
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
    (!replacementOffer &&
      (/\b(?:new|used|preowned|renewed|secondhand|sealed)\b/iu.test(text) ||
        /\b(?:remaining|units?|selling\s+(?:out|fast|quickly)|almost\s+(?:sold|gone)|running\s+(?:low|out)|last\s+(?:few|one)|low\s+stock|limited\s+(?:supply|quantities)|going\s+fast)\b/iu.test(
          text
        ))) ||
    OGABASSEY_UNVERIFIED_MUTATION_ACTION.test(text) ||
    hasForeignCurrencyMention(text, 'NGN')
  )
    return false;
  // The pilot serves verified catalogue turns only. Leave open-ended
  // conversations without product evidence on the storefront responder.
  if (!products.length) return false;
  if (
    !replacementOffer &&
    !(products.length === 1 && /^₦[\d,.]+$/u.test(text)) &&
    !hasGroundedCatalogResultText(
      text,
      [
        {
          type: 'present_products',
          intent: 'discover',
          title: 'Products I found',
          products,
        },
      ],
      'NGN'
    )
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
