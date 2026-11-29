import { describe, expect, it } from 'vitest';
import {
  fillSantaPricePlaceholders,
  unknownSantaPricePlaceholders,
} from './santa-price-placeholders';

const offer = (name: string, grantedPrice: number) => ({
  productId: name,
  slug: 'demo',
  name,
  catalogPrice: 100000,
  grantedPrice,
  currency: 'NGN',
});
const offers = [offer('Phone A', 98000), offer('Phone B', 49000)];

describe('Santa price placeholders', () => {
  it('fills each product with its own checked price', () => {
    expect(
      fillSantaPricePlaceholders(
        'Phone B is {{PRICE:Phone B}} and phone a is {{ price: Phone A }}!',
        offers
      )
    ).toBe('Phone B is ₦49,000 and phone a is ₦98,000!');
  });

  it('names placeholders for products with no checked offer', () => {
    expect(
      unknownSantaPricePlaceholders(
        '{{PRICE:Phone A}} and {{PRICE:Phone C}}',
        offers
      )
    ).toEqual(['Phone C']);
  });

  it('fills a product granted twice with its best price, as the cart charges', () => {
    expect(
      fillSantaPricePlaceholders('{{PRICE:Phone A}}', [
        offer('Phone A', 98000),
        offer('Phone A', 99000),
      ])
    ).toBe('₦98,000');
  });

  it('matches the full catalog name of a product whose offer name was cut', () => {
    const full = `Phone ${'Z'.repeat(250)}`;
    const cut = offer(full.slice(0, 200), 98000);
    const text = `{{PRICE:${full}}}`;
    expect(unknownSantaPricePlaceholders(text, [cut])).toEqual([]);
    expect(fillSantaPricePlaceholders(text, [cut])).toBe('₦98,000');
  });

  it('treats two products sharing a cut name as unknown, never as each other', () => {
    const base = 'Phone '.padEnd(200, 'Z');
    const a = { ...offer(base, 98000), productId: 'a' };
    const b = { ...offer(base, 90000), productId: 'b' };
    const text = `{{PRICE:${base}A}}`;
    expect(unknownSantaPricePlaceholders(text, [a, b])).toEqual([`${base}A`]);
  });
});
