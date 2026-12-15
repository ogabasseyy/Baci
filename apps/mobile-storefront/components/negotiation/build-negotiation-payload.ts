import { buildCartSnapshot, summarizeCartForItemInfo } from '@baci/shared/lib';
import type { NegotiationCustomerContact } from './negotiation-customer-contact';
import {
  buildNegotiationRequestItemInfo,
  toNegotiationCartLine,
} from './negotiation-offer-helpers';
import type { UseNegotiationModalControllerParams } from './useNegotiationModalController.types';

export function buildNegotiationPayload({
  currentPrice,
  itemInfo,
  type,
  cartItems,
  merchantId,
  customerContact,
  offer,
}: Pick<
  UseNegotiationModalControllerParams,
  'currentPrice' | 'itemInfo' | 'type' | 'cartItems'
> & {
  merchantId: string;
  customerContact: NegotiationCustomerContact;
  offer: string;
}) {
  const offerAmount =
    Number.parseFloat(offer.replace(/[^0-9.]/g, '')) || currentPrice * 0.9;

  const cartSnapshot =
    type === 'total' && cartItems
      ? buildCartSnapshot(cartItems.map(toNegotiationCartLine))
      : [];
  if (type === 'total' && cartSnapshot.length === 0) {
    return null;
  }
  const totalItemInfo =
    type === 'total'
      ? summarizeCartForItemInfo(cartSnapshot, currentPrice)
      : null;

  return {
    merchant_id: merchantId,
    customer_id: customerContact.userId,
    customer_email: customerContact.normalizedEmail,
    type,
    item_info: buildNegotiationRequestItemInfo({
      itemInfo,
      totalItemInfo,
      type,
    }),
    cart_snapshot: cartSnapshot.length > 0 ? cartSnapshot : null,
    offered_price: offerAmount,
    customer_phone: customerContact.normalizedPhone,
    status: 'pending' as const,
  };
}
