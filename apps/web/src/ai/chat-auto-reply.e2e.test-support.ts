export const E2E_MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const PRODUCT_1_ID = '22222222-2222-4222-8222-222222222222';
const VARIANT_1_ID = '33333333-3333-4333-8333-333333333333';

export const E2E_BINDING = {
  merchantId: E2E_MERCHANT_ID,
  accountId: 2,
  inboxId: 20,
  apiAccessToken: 'agent-token',
  botApiAccessToken: 'bot-token',
  apiOrigin: 'https://chat.example.test',
};

export const E2E_TENANT = {
  merchantId: E2E_MERCHANT_ID,
  merchantSlug: 'ogabassey',
  businessName: 'Ogabassey',
  currencyCode: 'NGN',
  priceNegotiationEnabled: false,
};

export const E2E_IPHONE_13 = {
  id: PRODUCT_1_ID,
  name: 'iPhone 13',
  slug: 'iphone-13',
  brand: 'Apple',
  category: 'Smartphones',
  description: 'Apple smartphone',
  price: 385000,
  stock: 4,
  status: 'active' as const,
  image_url: 'https://cdn.example.test/iphone-13.avif',
  has_variants: true,
  has_condition_offers: false,
};

export const E2E_GALAXY_S24 = {
  id: '55555555-5555-4555-8555-555555555555',
  name: 'Samsung Galaxy S24',
  slug: 'samsung-galaxy-s24',
  brand: 'Samsung',
  category: 'Smartphones',
  description: 'Samsung flagship',
  price: 690000,
  stock: 2,
  status: 'active' as const,
  image_url: 'https://cdn.example.test/s24.avif',
  has_variants: false,
  has_condition_offers: false,
};

export const E2E_PDP_SNAPSHOT = {
  status: 'found' as const,
  value: {
    kind: 'product' as const,
    product: {
      id: PRODUCT_1_ID,
      merchant_id: E2E_MERCHANT_ID,
      slug: 'iphone-13',
      name: 'iPhone 13',
      price: 385000,
      status: 'active',
      has_variants: true,
      has_condition_offers: false,
      manage_stock: true,
      images: ['https://cdn.example.test/iphone-13.avif'],
      product_variants: [
        {
          id: VARIANT_1_ID,
          product_id: PRODUCT_1_ID,
          attributes: { storage: '128GB', color: 'Blue' },
          condition: 'used',
          price_override: 385000,
          stock_quantity: 2,
          in_stock: true,
        },
      ],
    },
  },
};

export const E2E_DELIVERY_RATES = {
  quotes: [
    {
      id: '66666666-6666-4666-8666-666666666666',
      provider: 'MERCHANT',
      serviceTier: 'Express',
      carrierName: 'GIG Logistics',
      displayName: 'Lagos Same-Day Delivery',
      estimatedDays: 1,
      deliveryRange: 'Same day',
      price: 4500,
      currency: 'NGN',
      pickupIncluded: false,
      insuranceIncluded: false,
      expiresAt: new Date(),
    },
  ],
};
