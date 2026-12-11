import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as recoveryPinLoader from '@/lib/shipping/load-nigeria-recovery-pin';
import { loadCheckoutShippingQuotes } from './checkout-shipping-quote-loader';

const receiver = {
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

const cart = [
  { name: 'iPhone 13', negotiatedPrice: 0, price: 500_000, quantity: 1 },
];

function quoteResponse(id = 'road-quote') {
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

function createState() {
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

describe('loadCheckoutShippingQuotes lazy recovery-pin geometry', () => {
  beforeEach(() => {
    global.fetch = vi.fn().mockImplementation(() => Promise.resolve(quoteResponse()));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('cancels an older request before fetch when superseded while loading recovery-pin geometry', async () => {
    global.fetch = vi.fn().mockResolvedValue(quoteResponse('new-quote'));
    const state = createState();

    const firstRequest = loadCheckoutShippingQuotes(receiver, cart, state);
    const secondRequest = loadCheckoutShippingQuotes(
      { ...receiver, city: 'Obio-Akpor' },
      cart,
      state
    );
    await Promise.all([firstRequest, secondRequest]);

    expect(global.fetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(
      String(vi.mocked(global.fetch).mock.calls[0]?.[1]?.body)
    );
    expect(body.receiver.city).toBe('Obio-Akpor');
  });

  it('sets merchant_rates_only=true when coordinates fall outside Nigeria or are missing, and false for pickup', async () => {
    const state = createState();
    await loadCheckoutShippingQuotes(
      { ...receiver, latitude: 51.5074, longitude: -0.1278 },
      cart,
      state
    );
    const outsideBody = JSON.parse(
      String(vi.mocked(global.fetch).mock.calls[0]?.[1]?.body)
    );
    expect(outsideBody.merchant_rates_only).toBe(true);

    const noCoordState = createState();
    await loadCheckoutShippingQuotes(
      { ...receiver, latitude: undefined, longitude: undefined },
      cart,
      noCoordState
    );
    const noCoordBody = JSON.parse(
      String(vi.mocked(global.fetch).mock.calls[1]?.[1]?.body)
    );
    expect(noCoordBody.merchant_rates_only).toBe(true);

    const pickupState = createState();
    await loadCheckoutShippingQuotes(
      { ...receiver, deliveryPreference: 'pickup_station' },
      cart,
      pickupState
    );
    const pickupBody = JSON.parse(
      String(vi.mocked(global.fetch).mock.calls[2]?.[1]?.body)
    );
    expect(pickupBody.merchant_rates_only).toBe(false);
  });

  it('logs a timeout warning and clears quotes when the timeout fires while the lazy geometry import stays pending', async () => {
    vi.useFakeTimers();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const originalLoad = recoveryPinLoader.loadNigeriaRecoveryPin;
    const loaderSpy = vi
      .spyOn(recoveryPinLoader, 'loadNigeriaRecoveryPin')
      .mockImplementation((signal) =>
        originalLoad(signal, () => new Promise(() => {}))
      );
    try {
      const state = createState();
      const pending = loadCheckoutShippingQuotes(receiver, cart, state);
      vi.advanceTimersByTime(15_000);
      await pending;

      expect(global.fetch).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith('Shipping quote request timed out');
      expect(state.setShippingQuotes).toHaveBeenCalledWith([]);
      expect(state.setResolvedQuoteRequestKey).toHaveBeenCalledWith('');
      expect(state.setSelectedQuoteId).toHaveBeenCalledWith('');
      expect(state.setIsLoadingQuotes).toHaveBeenCalledWith(false);
    } finally {
      loaderSpy.mockRestore();
      warnSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('falls back to merchant_rates_only=true when the geometry chunk fails to load', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const originalLoad = recoveryPinLoader.loadNigeriaRecoveryPin;
    const loaderSpy = vi
      .spyOn(recoveryPinLoader, 'loadNigeriaRecoveryPin')
      .mockImplementation((signal) =>
        originalLoad(signal, () => Promise.reject(new Error('chunk failed')))
      );
    try {
      const state = createState();
      await loadCheckoutShippingQuotes(receiver, cart, state);

      expect(warnSpy).toHaveBeenCalledWith(
        'Failed to load Nigeria boundary geometry; falling back to merchant rates only:',
        expect.any(Error)
      );
      expect(global.fetch).toHaveBeenCalledTimes(1);
      const body = JSON.parse(
        String(vi.mocked(global.fetch).mock.calls[0]?.[1]?.body)
      );
      expect(body.merchant_rates_only).toBe(true);
      expect(state.setShippingQuotes).toHaveBeenCalledWith([
        expect.objectContaining({ id: 'road-quote' }),
      ]);
      expect(state.setIsLoadingQuotes).toHaveBeenLastCalledWith(false);
    } finally {
      loaderSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });
});
