import { type CartItem, useCartStore } from '@/stores/cart-store';
import { captureSubmittedCheckoutCart } from './capture-submitted-checkout-cart';

jest.mock('@/lib/deferred-bank-offer-cart', () => ({
  deferredBankOfferCart: {
    capture: jest.fn(() => null),
  },
}));

const ITEM_A = {
  id: 'line-a',
  product_id: '11111111-1111-4111-8111-111111111111',
  name: 'Phone',
  price: 200000,
  quantity: 1,
} as unknown as CartItem;

const ITEM_B = {
  id: 'line-b',
  product_id: '22222222-2222-4222-8222-222222222222',
  name: 'Charger',
  price: 15000,
  quantity: 1,
} as unknown as CartItem;

describe('captureSubmittedCheckoutCart', () => {
  beforeEach(() => {
    useCartStore.setState({
      items: [ITEM_A, ITEM_B],
      checkoutGeneration: 'gen-1',
      cartWideNegotiationActive: false,
    });
  });

  it('captures all cart items when scopedItemIds is undefined', () => {
    const result = captureSubmittedCheckoutCart('paystack', undefined);
    expect(result.itemsSnapshot.map((item) => item.id)).toEqual([
      'line-a',
      'line-b',
    ]);
  });

  it('captures only matching items when scopedItemIds is non-empty', () => {
    const result = captureSubmittedCheckoutCart('paystack', ['line-b']);
    expect(result.itemsSnapshot.map((item) => item.id)).toEqual(['line-b']);
  });

  it('returns an empty snapshot instead of falling back to the whole cart when scopedItemIds is empty', () => {
    const result = captureSubmittedCheckoutCart('paystack', []);
    expect(result.itemsSnapshot).toEqual([]);
  });
});
