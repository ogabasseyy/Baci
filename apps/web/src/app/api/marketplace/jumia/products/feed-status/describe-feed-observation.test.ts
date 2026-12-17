import { describe, expect, it } from 'vitest';
import { describeFeedObservation } from './describe-feed-observation';
import { feed, item, mapping, TOKEN } from './feed-observation.test-support';

describe('describeFeedObservation', () => {
  it('observes completion for coherent, exactly matched creation evidence', () => {
    expect(describeFeedObservation(feed(), 'feed-1', [mapping()])).toBe(
      'COMPLETED'
    );
  });

  it.each([
    ['an unrelated feed type', feed({ feedType: 'StockUpdate' })],
    ['an unrelated source', feed({ feedSource: 'VendorCenter' })],
    ['unfinished counts', feed({ total: 2, completed: 1 })],
    ['missing feed items', feed({ total: 2, completed: 2 })],
    [
      'duplicate SKUs',
      feed({ total: 2, completed: 2, feedItems: [item, item] }),
    ],
    [
      'duplicate product IDs',
      feed({
        total: 2,
        completed: 2,
        feedItems: [item, { ...item, sellerSKU: 'SKU-2' }],
      }),
    ],
    [
      'conflicting item status',
      feed({ feedItems: [{ ...item, status: 'REJECTED' }] }),
    ],
    ['top-level error text', feed({ errorMessage: TOKEN })],
    [
      'item error text',
      feed({ feedItems: [{ ...item, errorMessage: TOKEN }] }),
    ],
    [
      'structured item errors',
      feed({ feedItems: [{ ...item, errors: { globalMessages: [TOKEN] } }] }),
    ],
  ] as const)('keeps creation status unverified when evidence contains %s', (_case, details) => {
    expect(describeFeedObservation(details, 'feed-1', [mapping()])).toBe(
      'UNVERIFIED'
    );
  });

  it('does not use a sole provider item as an identity fallback for a null SKU', () => {
    expect(
      describeFeedObservation(feed(), 'feed-1', [
        mapping({ jumia_seller_sku: null }),
      ])
    ).toBe('UNVERIFIED');
  });

  it('does not share a single provider item between two local mappings of one SKU', () => {
    expect(
      describeFeedObservation(feed(), 'feed-1', [
        mapping(),
        mapping({ id: 'mapping-2' }),
      ])
    ).toBe('UNVERIFIED');
  });

  it('does not report partial evidence against duplicate selected mapping SKUs', () => {
    expect(
      describeFeedObservation(feed({ total: 2, failed: 1 }), 'feed-1', [
        mapping(),
        mapping({ id: 'mapping-2' }),
      ])
    ).toBe('UNVERIFIED');
  });

  it('observes completion when two local mappings each have a distinct matching item', () => {
    const second = {
      ...item,
      sellerSKU: 'SKU-2',
      productSid: 'provider-product-2',
    };
    expect(
      describeFeedObservation(
        feed({ total: 2, completed: 2, feedItems: [item, second] }),
        'feed-1',
        [mapping(), mapping({ id: 'mapping-2', jumia_seller_sku: 'SKU-2' })]
      )
    ).toBe('COMPLETED');
  });

  it('does not report completion without any selected mappings', () => {
    expect(describeFeedObservation(feed(), 'feed-1', [])).toBe('UNVERIFIED');
  });

  it('does not trust a padded feed identifier even if both sides match', () => {
    expect(
      describeFeedObservation(feed({ feedSid: ' feed-1 ' }), ' feed-1 ', [
        mapping(),
      ])
    ).toBe('UNVERIFIED');
  });

  it('does not trust a padded SKU even if both sides match', () => {
    const sellerSKU = ' SKU-1 ';
    expect(
      describeFeedObservation(
        feed({ feedItems: [{ ...item, sellerSKU }] }),
        'feed-1',
        [mapping({ jumia_seller_sku: sellerSKU })]
      )
    ).toBe('UNVERIFIED');
  });

  it('does not trim a padded provider product identifier into trusted evidence', () => {
    expect(
      describeFeedObservation(
        feed({ feedItems: [{ ...item, productSid: ' provider-product-1 ' }] }),
        'feed-1',
        [mapping()]
      )
    ).toBe('UNVERIFIED');
  });
});
