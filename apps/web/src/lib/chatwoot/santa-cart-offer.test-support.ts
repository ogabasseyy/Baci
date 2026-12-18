/** Synthetic offers and chat rows shared by the Santa cart lookup tests. */
export const MERCHANT = '11111111-1111-4111-8111-111111111111';
export const NOW = new Date('2026-12-10T12:00:00Z');
export const offer = {
  productId: 'p-1',
  slug: 'demo-phone-x',
  name: 'Demo Phone X',
  catalogPrice: 100000,
  grantedPrice: 98000,
  currency: 'NGN',
};
export const terms = {
  productId: 'p-1',
  slug: 'demo-phone-x',
  name: 'Demo Phone X',
  catalogPrice: 100000,
  maxDiscountPercentage: 2,
};
export const input = {
  merchantId: MERCHANT,
  conversationId: 7,
  productSlug: 'demo-phone-x',
  now: NOW,
};
export const tenant = {
  merchantId: MERCHANT,
  priceNegotiationEnabled: true,
  currencyCode: 'NGN',
};

export function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 10,
    message_type: 1,
    private: false,
    created_at: NOW.getTime() / 1000 - 60,
    content: 'Ho ho ho',
    content_attributes: { baci_santa_offers: [offer] },
    sender: { type: 'agent_bot' },
    ...overrides,
  };
}

export const offering = (grantedPrice: number, id = 10) =>
  row({
    id,
    content_attributes: { baci_santa_offers: [{ ...offer, grantedPrice }] },
  });
