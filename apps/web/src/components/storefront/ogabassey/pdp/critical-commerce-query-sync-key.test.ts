import { describe, expect, it } from 'vitest';
import { buildCriticalQuerySyncKey } from './critical-commerce-query-sync-key';

describe('buildCriticalQuerySyncKey', () => {
  it('produces identical keys for matching attributes regardless of insertion order', () => {
    const leftKey = buildCriticalQuerySyncKey({
      initialOfferId: 'offer-used',
      initialVariantSelection: {
        attributes: { color: 'Titanium Black', storage: '256GB' },
        condition: 'used',
        variantId: 'var-256-black',
      },
      routeOfferMissing: false,
    });
    const rightKey = buildCriticalQuerySyncKey({
      canonicalReset: false,
      initialOfferId: 'offer-used',
      initialVariantSelection: {
        attributes: { storage: '256GB', color: 'Titanium Black' },
        condition: 'used',
        variantId: 'var-256-black',
      },
    });

    expect(leftKey).toBe(rightKey);
  });

  it('distinguishes changes to offer, variant, condition, missing-offer gate, or canonical reset', () => {
    const baseKey = buildCriticalQuerySyncKey({
      initialOfferId: 'offer-1',
      initialVariantSelection: {
        attributes: { storage: '256GB' },
        condition: 'new',
        variantId: 'var-1',
      },
    });

    expect(
      buildCriticalQuerySyncKey({
        canonicalReset: true,
        initialOfferId: 'offer-1',
        initialVariantSelection: {
          attributes: { storage: '256GB' },
          condition: 'new',
          variantId: 'var-1',
        },
      })
    ).not.toBe(baseKey);

    expect(
      buildCriticalQuerySyncKey({
        initialOfferId: 'offer-2',
        initialVariantSelection: {
          attributes: { storage: '256GB' },
          condition: 'new',
          variantId: 'var-1',
        },
      })
    ).not.toBe(baseKey);

    expect(
      buildCriticalQuerySyncKey({
        initialOfferId: 'offer-1',
        initialVariantSelection: {
          attributes: { storage: '256GB' },
          condition: 'used',
          variantId: 'var-1',
        },
      })
    ).not.toBe(baseKey);

    expect(
      buildCriticalQuerySyncKey({
        initialOfferId: 'offer-1',
        initialVariantSelection: {
          attributes: { storage: '256GB' },
          condition: 'new',
          variantId: 'var-1',
        },
        routeOfferMissing: true,
      })
    ).not.toBe(baseKey);
  });
});

it('uses a deterministic order even for different keys that collate equally', () => {
  const attributes = { 'é': 'one', 'e\u0301': 'two' };
  const reversed = Object.fromEntries(Object.entries(attributes).reverse());
  expect(buildCriticalQuerySyncKey({ initialVariantSelection: { attributes } })).toBe(
    buildCriticalQuerySyncKey({ initialVariantSelection: { attributes: reversed } })
  );
});
