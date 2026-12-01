import { describe, expect, it } from 'vitest';
import { hasExplicitVariantOrOfferQuery } from './has-explicit-variant-or-offer-query';

describe('hasExplicitVariantOrOfferQuery', () => {
  it('treats attributes in different insertion orders as equal when selection matches canonical defaults', () => {
    expect(
      hasExplicitVariantOrOfferQuery(
        { offerId: null, missing: false },
        {
          variantId: 'variant-1',
          condition: 'used',
          attributes: { storage: '128GB', color: 'Black' },
        },
        {
          variantId: 'variant-1',
          condition: 'used',
          attributes: { color: 'Black', storage: '128GB' },
        }
      )
    ).toBe(false);

    expect(
      hasExplicitVariantOrOfferQuery(
        { offerId: null, missing: false },
        undefined,
        undefined
      )
    ).toBe(false);
  });

  it('detects explicit attribute, condition, variantId, or route offer differences', () => {
    expect(
      hasExplicitVariantOrOfferQuery(
        { offerId: null, missing: false },
        {
          variantId: 'variant-1',
          condition: 'used',
          attributes: { storage: '256GB', color: 'Black' },
        },
        {
          variantId: 'variant-1',
          condition: 'used',
          attributes: { color: 'Black', storage: '128GB' },
        }
      )
    ).toBe(true);

    expect(
      hasExplicitVariantOrOfferQuery(
        { offerId: null, missing: false },
        {
          variantId: 'variant-1',
          condition: 'new',
          attributes: { storage: '128GB' },
        },
        {
          variantId: 'variant-1',
          condition: 'used',
          attributes: { storage: '128GB' },
        }
      )
    ).toBe(true);

    expect(
      hasExplicitVariantOrOfferQuery(
        { offerId: null, missing: false },
        { variantId: 'variant-2', attributes: { storage: '128GB' } },
        { variantId: 'variant-1', attributes: { storage: '128GB' } }
      )
    ).toBe(true);

    expect(
      hasExplicitVariantOrOfferQuery(
        { offerId: 'offer-1', missing: false },
        undefined,
        undefined
      )
    ).toBe(true);

    expect(
      hasExplicitVariantOrOfferQuery(
        { offerId: null, missing: true },
        undefined,
        undefined
      )
    ).toBe(true);
  });
});
