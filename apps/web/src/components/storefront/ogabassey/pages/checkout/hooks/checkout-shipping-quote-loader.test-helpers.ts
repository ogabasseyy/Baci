import { vi } from 'vitest';

export const receiver = {
  address: '1 Airport Road',
  city: 'Port Harcourt',
  deliveryPreference: 'door' as const,
  email: 'customer@example.com',
  fName: 'Ada',
  lName: 'Lovelace',
  latitude: 4.8156,
  longitude: 7.0498,
  phone: '08012345678',
  state: 'Rivers',
  country: 'Nigeria',
  countryCode: 'NG',
  cartSubtotal: 500_000,
};

export const cart = [
  { name: 'iPhone 13', negotiatedPrice: 0, price: 500_000, quantity: 1 },
];

export function quoteResponse(id = 'road-quote') {
  return new Response(
    JSON.stringify({
      quotes: {
        all: [
          {
            carrierName: 'GIG Logistics',
            currency: 'NGN',
            displayName: 'GIG Logistics - Home Delivery',
            estimatedDays: 3,
            id,
            insuranceIncluded: true,
            pickupIncluded: true,
            price: 5659,
            provider: 'GIGL',
            serviceTier: 'Standard',
          },
        ],
      },
    }),
    { status: 200 }
  );
}

export function createQuoteLoaderTestState() {
  return {
    activeAbortController: { current: null as AbortController | null },
    currentRequestKey: '',
    force: false,
    requestSequence: { current: 0 },
    setIsLoadingQuotes: vi.fn(),
    setResolvedQuoteRequestKey: vi.fn(),
    setSelectedQuoteId: vi.fn(),
    setShippingQuotes: vi.fn(),
  };
}
