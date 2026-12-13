// The inline checkout owns the active step. A navigation suggestion is
// not a request to collect a name in the general conversation.
export const INLINE_CHECKOUT_GUIDANCE =
  'Follow the checkout prompts here to review your cart and choose how to pay.';

const FALSE_CART_MUTATION_CLAIM =
  /\b(?:i(?:['’]ve| have| just)?\s+added|added\s+(?:it|that|this|the\b[^.!?\n]*)\s+to\s+(?:your\s+)?cart|placed\s+(?:your\s+)?order)\b/i;

const OPTIONS_CONTROL_REFERENCE =
  /\b(?:(?:in|under|via|from|tap|click|select|use|open|see|view|check)\s+(?:the\s+)?options|options\s+(?:below|button|menu|panel|tab))\b/i;

export type ShoppingFallbackKind =
  | 'checkout_help'
  | 'order_help'
  | 'cart_action'
  | 'storefront_only'
  | 'choose_options'
  | 'missing_model';

export function resolveShoppingReply(input: {
  aiReply: string;
  kind: ShoppingFallbackKind;
  isFirstTurn: boolean;
  productName?: string;
  forceFallback?: boolean;
}): string {
  const greeting = input.isFirstTurn ? 'Hello! Welcome. ' : '';
  const name = input.productName?.trim() || 'item';

  const fallbackByKind: Record<ShoppingFallbackKind, string> = {
    checkout_help: `${greeting}I’d be happy to help you check out right here.`,
    order_help: `${greeting}You can check your order status in the secure order panel below.`,
    cart_action: `${greeting}I’ve pulled up the ${name} for you. Feel free to adjust any option below or head to checkout when you’re ready.`,
    storefront_only: `${greeting}Here is the ${name}. Open the product below to pick your preferred option.`,
    choose_options: `${greeting}Here is the ${name}. Please pick your preferred option below, then tap Add to cart or let me know which one you’d like.`,
    missing_model: `${greeting}I’d be glad to help you find that! Which model are you looking for?`,
  };

  const trimmed = input.aiReply.trim();
  if (input.forceFallback || input.kind === 'missing_model' || !trimmed) {
    return fallbackByKind[input.kind];
  }
  if (FALSE_CART_MUTATION_CLAIM.test(trimmed)) {
    return fallbackByKind[input.kind];
  }
  if (
    input.kind === 'storefront_only' &&
    OPTIONS_CONTROL_REFERENCE.test(trimmed)
  ) {
    return fallbackByKind.storefront_only;
  }
  return trimmed;
}
