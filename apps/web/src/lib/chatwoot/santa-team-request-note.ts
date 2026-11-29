import type { SantaTeamRequest } from '@/ai/chat-santa-team-request';

function money(amount: number, currency: string): string {
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  }).format(amount);
}

/**
 * The reason the team reads in the private note when Santa asks them about a
 * wish. It carries only the product, the shopper's offer and the usual price.
 */
export function santaTeamRequestNote(request: SantaTeamRequest): string {
  return `a Santa wish needs your decision: the customer wishes for ${request.productName} at ${money(request.offeredPrice, request.currency)} (usual price ${money(request.catalogPrice, request.currency)}). Santa could not approve it, and this chat cannot put a custom price in the cart, so a reply alone does not change what they pay. Answer the customer here (for example with a store discount code if you agree)`;
}

const PUSH_NAME_MAX_LENGTH = 80;

/**
 * The push the merchant app shows. The app's inbox hides private notes, so
 * this is where the team first reads the wish and the price.
 */
export function santaTeamRequestPushBody(request: SantaTeamRequest): string {
  const name =
    request.productName.length > PUSH_NAME_MAX_LENGTH
      ? `${request.productName.slice(0, PUSH_NAME_MAX_LENGTH - 1)}…`
      : request.productName;
  return `Santa wish: ${name} at ${money(request.offeredPrice, request.currency)} (usual ${money(request.catalogPrice, request.currency)}). Open the chat to answer the customer.`;
}
