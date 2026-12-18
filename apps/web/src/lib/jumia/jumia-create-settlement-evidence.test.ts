import { describe, expect, it } from 'vitest';
import {
  type JumiaCreateUnresolvedReason,
  MAX_CREATE_FEED_ITEMS,
} from '@/schemas/jumia/create-settlement-work';
import {
  feed,
  id,
  type Reading,
  work,
} from './jumia-create-settlement.test-fixtures';
import { evaluateOriginalCreateFeed } from './jumia-create-settlement-evidence';

describe('evaluateOriginalCreateFeed', () => {
  it('projects covered rows in work order without exposing provider metadata', () => {
    const original = work();
    const [first, second] = original.items;
    const reading = feed(
      ['COMPLETED', 'FAILED'],
      { status: 'FAILED', reportUrl: 'https://example.test/private-report' },
      { errorMessage: 'private provider detail' },
      id(9)
    );

    expect(
      evaluateOriginalCreateFeed(
        { ...original, items: [second, first] },
        reading
      )
    ).toEqual({
      kind: 'covered',
      rows: [
        {
          kind: 'rejected',
          itemId: second.itemId,
          sellerSku: second.sellerSku,
        },
        {
          kind: 'pending',
          itemId: first.itemId,
          sellerSku: first.sellerSku,
          feedProductId: id(9),
        },
      ],
      evidence: {
        kind: 'feed',
        feedId: original.feedId,
        feedType: 'ProductCreate',
        feedSource: 'API',
        status: 'FAILED',
        total: 2,
        completed: 1,
        failed: 1,
        rows: [
          { sellerSku: second.sellerSku, status: 'FAILED', productId: null },
          { sellerSku: first.sellerSku, status: 'COMPLETED', productId: id(9) },
        ],
      },
    });
  });

  it('keeps a completed item with no productSid pending, not created', () => {
    const original = work();
    const [item] = original.items;
    expect(
      evaluateOriginalCreateFeed(
        { ...original, items: [item] },
        feed(['COMPLETED'])
      )
    ).toEqual({
      kind: 'covered',
      rows: [
        {
          kind: 'pending',
          itemId: item.itemId,
          sellerSku: item.sellerSku,
          feedProductId: null,
        },
      ],
      evidence: {
        kind: 'feed',
        feedId: original.feedId,
        feedType: 'ProductCreate',
        feedSource: 'API',
        status: 'COMPLETED',
        total: 1,
        completed: 1,
        failed: 0,
        rows: [
          { sellerSku: item.sellerSku, status: 'COMPLETED', productId: null },
        ],
      },
    });
  });

  const valid = feed(['COMPLETED', 'FAILED']);
  const [first, second] = work().items;
  it.each<readonly [string, Reading, JumiaCreateUnresolvedReason]>([
    [
      'another receipt',
      feed(['COMPLETED', 'FAILED'], { feedSid: id(19) }),
      'feed-invalid',
    ],
    [
      'a duplicate SKU',
      feed(['COMPLETED', 'FAILED'], {}, { sellerSKU: first.sellerSku }),
      'feed-invalid',
    ],
    [
      'a whitespace-altered SKU instead of the exact wire identity',
      feed(['COMPLETED', 'FAILED'], {}, { sellerSKU: ` ${second.sellerSku} ` }),
      'feed-invalid',
    ],
    [
      'a noncanonical productSid',
      feed(
        ['COMPLETED', 'FAILED'],
        {},
        {},
        'ABCDABCD-ABCD-4BCD-8BCD-ABCDABCDABCD'
      ),
      'feed-invalid',
    ],
    [
      'a failure from another client',
      feed(
        ['COMPLETED', 'FAILED'],
        {},
        {
          errors: {
            businessClients: { code: 'other-ng', messages: ['failed'] },
          },
        }
      ),
      'feed-invalid',
    ],
    [
      'a completed row with failure details',
      feed(
        ['FAILED', 'COMPLETED'],
        {},
        { errors: { globalMessages: ['failed'] } }
      ),
      'feed-invalid',
    ],
    ['a truncated response', { ...valid, complete: false }, 'feed-invalid'],
    ['a ranged response', { ...valid, hasContentRange: true }, 'feed-invalid'],
    ['a non-200 response', { ...valid, status: 206 }, 'feed-unavailable'],
    [
      'too many feed items',
      feed([], {
        feedItems: Array.from(
          { length: MAX_CREATE_FEED_ITEMS + 1 },
          (_, n) => ({
            sellerSKU: `synthetic-${n}`,
            status: 'COMPLETED',
            createdAt: '2025-12-01T18:00:00Z',
            updatedAt: '2025-12-01T18:00:00Z',
          })
        ),
      }),
      'feed-invalid',
    ],
    [
      'a nonterminal receipt',
      feed(['COMPLETED', 'FAILED'], { status: 'PROCESSING' }),
      'feed-not-terminal',
    ],
    [
      'an unsupported source',
      feed(['COMPLETED', 'FAILED'], { feedSource: 'PORTAL' }),
      'feed-unsupported',
    ],
    [
      'an incomplete item list',
      feed(['COMPLETED'], { total: 2, failed: 1 }),
      'feed-incomplete',
    ],
    [
      'contradictory counters',
      feed(['COMPLETED', 'FAILED'], { completed: 2, failed: 0 }),
      'feed-incomplete',
    ],
  ])('holds %s without returning any evidence', (_description, reading, reason) => {
    expect(evaluateOriginalCreateFeed(work(), reading)).toEqual({
      kind: 'hold',
      reason,
    });
  });
});
