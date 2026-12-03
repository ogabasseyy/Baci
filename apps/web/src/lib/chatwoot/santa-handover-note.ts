import type { SantaHandover } from '@/ai/santa-wish-handover';

function money(amount: number, currency: string): string {
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  }).format(amount);
}

const PUSH_NAME_MAX_LENGTH = 72;

function facts(handover: SantaHandover): string[] {
  const { currency } = handover;
  return [
    handover.productName ? `Product: ${handover.productName}.` : '',
    handover.shopperOffer
      ? `Amount the shopper mentioned: ${money(handover.shopperOffer, currency)}.`
      : '',
    handover.checkedPrice
      ? `Store-checked Santa price: ${money(handover.checkedPrice, currency)}.`
      : '',
    handover.catalogPrice
      ? `Usual price: ${money(handover.catalogPrice, currency)}.`
      : '',
  ].filter(Boolean);
}

/**
 * The private note the team reads when Santa passes a wish on: why, the
 * product, the amount the shopper mentioned and the store-checked prices, and that nothing
 * is agreed. Never a cost or a discount limit.
 */
export function santaHandoverNote(handover: SantaHandover): string {
  return [
    `Santa passed this wish to the team because ${handover.reason}.`,
    ...facts(handover),
    'Nothing has been agreed, and this chat cannot put a custom price in the cart. Answer the customer here',
  ].join(' ');
}

/**
 * The merchant-app push. The app's inbox hides private notes, so this is
 * where the team first reads the wish.
 */
export function santaHandoverPushBody(handover: SantaHandover): string {
  const name = handover.productName
    ? handover.productName.length > PUSH_NAME_MAX_LENGTH
      ? `${handover.productName.slice(0, PUSH_NAME_MAX_LENGTH - 1)}…`
      : handover.productName
    : '';
  const offer = handover.shopperOffer
    ? `, mentioned ${money(handover.shopperOffer, handover.currency)}`
    : '';
  const usual = handover.catalogPrice
    ? ` (usual ${money(handover.catalogPrice, handover.currency)})`
    : '';
  const wish = name
    ? `Santa wish: ${name}${offer}${usual}.`
    : 'Santa passed a wish to your team.';
  return `${wish} Nothing agreed yet. Open the chat to answer.`;
}
