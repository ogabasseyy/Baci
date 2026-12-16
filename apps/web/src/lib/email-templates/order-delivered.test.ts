import { describe, expect, it } from 'vitest';
import {
  generateOrderDeliveredEmail,
  generateOrderDeliveredText,
} from './order-delivered';

const basePayload = {
  orderNumber: 'ORD-005',
  customerName: 'Jane Doe',
  items: [{ name: 'Gadget', quantity: 1 }],
  merchantName: 'TestShop',
  merchantUrl: 'https://testshop.usebaci.com',
};

describe('Order delivered email', () => {
  describe('registration info in footer', () => {
    it('includes RC number when provided', () => {
      const html = generateOrderDeliveredEmail({
        ...basePayload,
        merchantRcNumber: 'RC-33333',
      });

      expect(html).toContain('RC: RC-33333');
    });
  });

  describe('plain text variant', () => {
    it('returns plain text with order details and product review CTA', () => {
      const text = generateOrderDeliveredText(basePayload);

      expect(text).toContain('Your Order Has Been Delivered');
      expect(text).toContain('ORD-005');
      expect(text).toContain('Jane Doe');
      expect(text).toContain('Gadget');
      expect(text).toContain('REVIEW YOUR PURCHASE');
      expect(text).toContain('Shop again at https://testshop.usebaci.com');
    });

    it('includes a Google review link when a place id is provided', () => {
      const text = generateOrderDeliveredText({
        ...basePayload,
        googlePlaceId: 'place-123',
      });

      expect(text).toContain(
        'https://search.google.com/local/writereview?placeid=place-123'
      );
    });

    it('omits the Google Places review section when no place id is provided', () => {
      const text = generateOrderDeliveredText(basePayload);

      expect(text).not.toContain('writereview');
    });
  });

  describe('per-item Rate & Review Product links and Review Your Purchase CTA', () => {
    it('renders per-item Rate & Review Product links and prominent CTA even without googlePlaceId', () => {
      const itemReviewUrl =
        'https://ogabassey.com/smartphones/iphone-13?review=1&order=11111111-1111-4111-8111-111111111111#reviews';
      const html = generateOrderDeliveredEmail({
        ...basePayload,
        merchantUrl: 'https://ogabassey.com',
        items: [{ name: 'iPhone 13', quantity: 1, reviewUrl: itemReviewUrl }],
      });
      const text = generateOrderDeliveredText({
        ...basePayload,
        merchantUrl: 'https://ogabassey.com',
        items: [{ name: 'iPhone 13', quantity: 1, reviewUrl: itemReviewUrl }],
      });

      expect(html).toContain('Rate &amp; Review Product');
      expect(html).toContain('⭐ Review Your Purchase');
      expect(html).toContain(
        'https://ogabassey.com/smartphones/iphone-13?review=1&amp;order=11111111-1111-4111-8111-111111111111#reviews'
      );
      expect(html).not.toContain('Rate Us on Google');

      expect(text).toContain(`Rate & Review Product: ${itemReviewUrl}`);
      expect(text).toContain('⭐ REVIEW YOUR PURCHASE');
    });

    it('renders both Product Review CTA and Google Places CTA when googlePlaceId is present', () => {
      const html = generateOrderDeliveredEmail({
        ...basePayload,
        googlePlaceId: 'ChIJ123',
        items: [
          {
            name: 'Galaxy S24',
            quantity: 1,
            reviewUrl:
              'https://testshop.usebaci.com/smartphones/galaxy-s24?review=1#reviews',
          },
        ],
      });

      expect(html).toContain('⭐ Review Your Purchase');
      expect(html).toContain('⭐ Rate Us on Google');
      expect(html).toContain('placeid=ChIJ123');
    });
  });

  describe('HTML escaping (XSS prevention)', () => {
    it('escapes user data, strips unsafe javascript: reviewUrl, and URL-encodes the review place id', () => {
      const XSS = '<script>alert(1)</script>';
      const html = generateOrderDeliveredEmail({
        ...basePayload,
        orderNumber: XSS,
        customerName: XSS,
        items: [{ name: XSS, quantity: 1, reviewUrl: 'javascript:alert(1)' }],
        supportEmail: XSS,
        merchantName: XSS,
        merchantUrl: 'javascript:alert(1)',
        googlePlaceId: XSS,
      });

      expect(html).not.toContain('<script>alert(1)</script>');
      expect(html).not.toContain('javascript:alert(1)');
      expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
      expect(html).toContain('placeid=%3Cscript%3E');
    });
  });

  describe('Ogabassey Assurance post-delivery activation CTA', () => {
    it('includes activation guide and link when order has assured items', () => {
      const html = generateOrderDeliveredEmail({
        ...basePayload,
        hasAssurance: true,
        insuredItems: ['iPhone 16 Pro'],
        assuranceHubUrl: 'https://testshop.usebaci.com/account/assurance',
      });
      const text = generateOrderDeliveredText({
        ...basePayload,
        hasAssurance: true,
        insuredItems: ['iPhone 16 Pro'],
        assuranceHubUrl: 'https://testshop.usebaci.com/account/assurance',
      });

      expect(html).toContain('Activate Your Ogabassey Assurance');
      expect(html).toContain('iPhone 16 Pro');
      expect(html).toContain('Activate Protection Now');
      expect(text).toContain('ACTIVATE YOUR OGABASSEY ASSURANCE');
      expect(text).toContain('https://testshop.usebaci.com/account/assurance');
    });
  });
});
