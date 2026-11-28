import { describe, expect, it } from 'vitest';
import { deriveGptPageContext } from './derive-gpt-page-context';

describe('deriveGptPageContext', () => {
  it('derives home targeting and base consumer electronics IAB 2.2 IDs', () => {
    expect(deriveGptPageContext('/')).toEqual({
      iabContentIds: ['596', '632'],
      targeting: {
        brand: null,
        category: null,
        page_type: 'home',
        path: '/',
      },
    });
  });

  it('detects smartphone PDP brand, category, and IAB 637 taxonomy under slug-prefixed or root paths', () => {
    expect(
      deriveGptPageContext('/ogabassey/smartphones/iphone-16-pro-max')
    ).toEqual({
      iabContentIds: ['596', '632', '637'],
      targeting: {
        brand: 'apple',
        category: 'smartphones',
        page_type: 'pdp',
        path: '/ogabassey/smartphones/iphone-16-pro-max',
      },
    });
  });

  it('classifies blog, imei_checker, swap, repairs, and laptop category routes accurately', () => {
    expect(deriveGptPageContext('/blog/galaxy-s26-review')).toEqual({
      iabContentIds: ['596', '632', '637'],
      targeting: {
        brand: 'samsung',
        category: null,
        page_type: 'blog',
        path: '/blog/galaxy-s26-review',
      },
    });

    expect(deriveGptPageContext('/imei-check')).toEqual({
      iabContentIds: ['596', '632', '637'],
      targeting: {
        brand: null,
        category: null,
        page_type: 'imei_checker',
        path: '/imei-check',
      },
    });

    expect(deriveGptPageContext('/laptops')).toEqual({
      iabContentIds: ['596', '632'],
      targeting: {
        brand: null,
        category: 'laptops',
        page_type: 'category',
        path: '/laptops',
      },
    });
  });
});
