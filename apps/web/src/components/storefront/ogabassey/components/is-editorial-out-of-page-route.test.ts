import { describe, expect, it } from 'vitest';
import { isEditorialOutOfPageRoute } from './is-editorial-out-of-page-route';

describe('isEditorialOutOfPageRoute', () => {
  it('enables out-of-page ads on blog, imei-check, quiz, swap, and repairs routes', () => {
    expect(isEditorialOutOfPageRoute('/blog')).toBe(true);
    expect(isEditorialOutOfPageRoute('/blog/iphone-17-guide')).toBe(true);
    expect(isEditorialOutOfPageRoute('/ogabassey/blog/reviews')).toBe(true);
    expect(isEditorialOutOfPageRoute('/imei-check')).toBe(true);
    expect(isEditorialOutOfPageRoute('/ogabassey/quiz')).toBe(true);
    expect(isEditorialOutOfPageRoute('/swap')).toBe(true);
    expect(isEditorialOutOfPageRoute('/repairs')).toBe(true);
  });

  it('keeps out-of-page ads strictly disabled on shopping, PDP, cart, and checkout routes', () => {
    expect(isEditorialOutOfPageRoute('/')).toBe(false);
    expect(isEditorialOutOfPageRoute('/ogabassey')).toBe(false);
    expect(isEditorialOutOfPageRoute('/products')).toBe(false);
    expect(isEditorialOutOfPageRoute('/smartphones')).toBe(false);
    expect(isEditorialOutOfPageRoute('/smartphones/iphone-16')).toBe(false);
    expect(isEditorialOutOfPageRoute('/cart')).toBe(false);
    expect(isEditorialOutOfPageRoute('/checkout')).toBe(false);
    expect(isEditorialOutOfPageRoute('/repair/booking')).toBe(false);
    expect(isEditorialOutOfPageRoute(null)).toBe(false);
  });
});
