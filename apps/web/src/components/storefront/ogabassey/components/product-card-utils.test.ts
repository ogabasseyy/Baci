import { describe, expect, it } from 'vitest';
import type { Product } from '../types';
import {
  hasVisibleRating,
  resolveProductCardBadge,
  stripHtml,
} from './product-card-utils';

describe('stripHtml', () => {
  it('removes nested and standard HTML tags safely', () => {
    expect(stripHtml('<p>Hello <b>world</b></p>')).toBe('Hello world');
    expect(stripHtml('<<script>script>alert(1)</script>')).toBe(
      'script>alert(1)'
    );
    expect(stripHtml('')).toBe('');
  });
});

describe('hasVisibleRating', () => {
  it('returns true only for finite positive numbers', () => {
    expect(hasVisibleRating(4.5)).toBe(true);
    expect(hasVisibleRating(0)).toBe(false);
    expect(hasVisibleRating(-1)).toBe(false);
    expect(hasVisibleRating(Number.NaN)).toBe(false);
    expect(hasVisibleRating(undefined)).toBe(false);
  });
});

describe('resolveProductCardBadge', () => {
  it('resolves platform badges and shortened labels', () => {
    expect(
      resolveProductCardBadge({
        variant_attributes: { Platform: 'PlayStation 5' },
      } as unknown as Product)
    ).toEqual({
      colorClass: 'ogabassey-product-card-badge--playstation',
      label: 'PS5',
    });

    expect(
      resolveProductCardBadge({
        variant_attributes: { Platform: ['PS5', 'Xbox'] },
      } as unknown as Product)
    ).toEqual({
      colorClass: 'ogabassey-product-card-badge--multi',
      label: 'Multi-Platform',
    });
  });

  it('falls back to condition badges or null when absent', () => {
    expect(resolveProductCardBadge({ condition: 'New' } as Product)).toEqual({
      colorClass: 'ogabassey-product-card-badge--new',
      label: 'New',
    });
    expect(resolveProductCardBadge({} as Product)).toBeNull();
  });

  it('formats condition badges with conditionPreset while preserving canonical styling', () => {
    expect(
      resolveProductCardBadge(
        { condition: 'new' } as Product,
        'nigerian_electronics'
      )
    ).toEqual({
      colorClass: 'ogabassey-product-card-badge--new',
      label: 'Brand New',
    });
    expect(
      resolveProductCardBadge(
        { condition: 'used' } as Product,
        'nigerian_electronics'
      )
    ).toEqual({
      colorClass: 'ogabassey-product-card-badge--condition',
      label: 'Tested UK Used',
    });
    expect(
      resolveProductCardBadge({ condition: 'open_box' } as Product, 'standard')
    ).toEqual({
      colorClass: 'ogabassey-product-card-badge--condition',
      label: 'Open Box',
    });
  });
});
