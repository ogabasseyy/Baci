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
});
