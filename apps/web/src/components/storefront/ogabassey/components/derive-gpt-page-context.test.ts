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

  it('distinguishes PDP routes from nested catalog brand/price-band listing routes', () => {
    expect(deriveGptPageContext('/products/iphone-15')).toEqual({
      iabContentIds: ['596', '632', '637'],
      targeting: {
        brand: 'apple',
        category: 'smartphones',
        page_type: 'pdp',
        path: '/products/iphone-15',
      },
    });

    expect(deriveGptPageContext('/products')).toEqual({
      iabContentIds: ['596', '632'],
      targeting: {
        brand: null,
        category: null,
        page_type: 'catalog',
        path: '/products',
      },
    });

    expect(deriveGptPageContext('/smartphones/brands/apple')).toEqual({
      iabContentIds: ['596', '632', '637'],
      targeting: {
        brand: 'apple',
        category: 'smartphones',
        page_type: 'category',
        path: '/smartphones/brands/apple',
      },
    });
  });

  it('keeps headphone and non-phone Apple/Samsung routes out of smartphone IAB 637', () => {
    expect(deriveGptPageContext('/headphones/sony-wh-1000xm5')).toEqual({
      iabContentIds: ['596', '632'],
      targeting: {
        brand: 'sony',
        category: 'audio',
        page_type: 'pdp',
        path: '/headphones/sony-wh-1000xm5',
      },
    });

    expect(deriveGptPageContext('/laptops/apple-macbook-pro')).toEqual({
      iabContentIds: ['596', '632'],
      targeting: {
        brand: 'apple',
        category: 'laptops',
        page_type: 'pdp',
        path: '/laptops/apple-macbook-pro',
      },
    });

    expect(deriveGptPageContext('/blog/galaxy-tab-s10-review')).toEqual({
      iabContentIds: ['596', '632'],
      targeting: {
        brand: 'samsung',
        category: null,
        page_type: 'blog',
        path: '/blog/galaxy-tab-s10-review',
      },
    });

    expect(deriveGptPageContext('/blog/google-pixel-buds-pro-review')).toEqual({
      iabContentIds: ['596', '632'],
      targeting: {
        brand: 'google',
        category: 'audio',
        page_type: 'blog',
        path: '/blog/google-pixel-buds-pro-review',
      },
    });

    expect(deriveGptPageContext('/smartphones/asus-rog-phone-8-gaming')).toEqual({
      iabContentIds: ['596', '632', '637'],
      targeting: {
        brand: 'asus',
        category: 'smartphones',
        page_type: 'pdp',
        path: '/smartphones/asus-rog-phone-8-gaming',
      },
    });

    expect(deriveGptPageContext('/products/google-pixel-8-pro')).toEqual({
      iabContentIds: ['596', '632', '637'],
      targeting: {
        brand: 'google',
        category: null,
        page_type: 'pdp',
        path: '/products/google-pixel-8-pro',
      },
    });
  });

  it('classifies smartphone blog articles and imei_checker routes with IAB 637', () => {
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
  });
});
