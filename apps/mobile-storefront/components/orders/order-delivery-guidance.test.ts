import { describe, expect, it } from '@jest/globals';
import { getOrderDeliveryGuidance } from './order-delivery-guidance';

describe('getOrderDeliveryGuidance', () => {
  it('explains processing after payment and GIGL station pickup ETA for Calabar orders', () => {
    expect(
      getOrderDeliveryGuidance({
        statusKey: 'awaiting_payment',
        deliveryMethod: 'pickup_station',
        shippingProvider: 'GIGL',
        shippingCity: 'Calabar',
        shippingState: 'Cross River',
        trackingNumber: null,
      })
    ).toEqual({
      processingText:
        'Processing begins once payment is confirmed (usually within 1 business day).',
      deliveryText:
        'GIG Logistics station pickup in Calabar: estimated 2–5 business days after dispatch.',
    });
  });

  it('shows 1–2 business days delivery estimate for Lagos orders', () => {
    expect(
      getOrderDeliveryGuidance({
        statusKey: 'confirmed',
        deliveryMethod: 'door',
        shippingProvider: null,
        shippingCity: 'Ikeja',
        shippingState: 'Lagos',
        trackingNumber: null,
      })
    ).toEqual({
      processingText:
        'Orders are typically processed and dispatched within 1 business day. Tracking details appear here once shipped.',
      deliveryText:
        'Delivery to Ikeja: estimated 1–2 business days after dispatch.',
    });
  });

  it('shows store pickup guidance for pickup orders', () => {
    expect(
      getOrderDeliveryGuidance({
        statusKey: 'placed',
        deliveryMethod: 'pickup',
      })
    ).toEqual({
      processingText: 'Orders are typically prepared within 1 business day.',
      deliveryText:
        'Store pickup: we will notify you as soon as your order is ready for collection.',
    });
  });

  it('omits pre-dispatch processing notice once shipped with tracking', () => {
    expect(
      getOrderDeliveryGuidance({
        statusKey: 'shipped',
        deliveryMethod: 'pickup_station',
        shippingProvider: 'GIGL',
        shippingCity: 'Calabar',
        shippingState: 'Cross River',
        trackingNumber: 'GIG123456',
      })
    ).toEqual({
      processingText: null,
      deliveryText:
        'GIG Logistics station pickup in Calabar: estimated 2–5 business days from dispatch.',
    });
  });

  it.each([
    'delivered',
    'cancelled',
    'returned',
  ] as const)('returns null for terminal status %s', (statusKey) => {
    expect(
      getOrderDeliveryGuidance({
        statusKey,
        deliveryMethod: 'door',
        shippingState: 'Lagos',
      })
    ).toBeNull();
  });
});
