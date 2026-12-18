import { describe, expect, it } from 'vitest';
import { observeLegacyStockFeed } from './legacy-stock-feed-observation';

const expected = {
  feedId: 'legacy-stock-feed',
  sellerSku: 'SKU-EXACT',
  productId: 'c6a7dc74-36c0-48a5-acf3-10728447ca65',
};
const timestamp = '2026-12-17T08:00:00Z';
const target = {
  sellerSKU: expected.sellerSku,
  productSid: expected.productId,
  status: 'COMPLETED',
  createdAt: timestamp,
  updatedAt: timestamp,
};
const sibling = {
  ...target,
  sellerSKU: 'SKU-SIBLING',
  productSid: '02fba902-2e63-4b07-a4fa-a9dc84ec81fb',
};
const feed = {
  feedSid: expected.feedId,
  feedType: 'STOCK_UPDATE',
  feedSource: 'API',
  status: 'COMPLETED',
  total: 1,
  completed: 1,
  failed: 0,
  createdBy: { sid: 'supplier', name: 'Synthetic', email: 'stock@example.com' },
  feedItems: [target],
};

function read(body: unknown = feed) {
  return {
    status: 200,
    hasContentRange: false,
    body: { kind: 'read' as const, text: JSON.stringify(body) },
  };
}

describe('legacy stock feed observation', () => {
  it('exposes only the exact item completion as reported by the provider', () => {
    expect(
      observeLegacyStockFeed(
        expected,
        read({ ...feed, reportUrl: 'https://example.com/private-report' })
      )
    ).toBe('provider-reported-completed');
  });

  it('reports the exact failed item on a complete, consistent mixed feed', () => {
    expect(
      observeLegacyStockFeed(
        expected,
        read({
          ...feed,
          status: 'FAILED',
          total: 2,
          failed: 1,
          feedItems: [sibling, { ...target, status: 'FAILED' }],
        })
      )
    ).toBe('provider-reported-failed');
  });

  it.each([
    ['no read', null],
    ['not found despite a matching body', { ...read(), status: 404 }],
    ['partial HTTP status', { ...read(), status: 206 }],
    ['content range on a 200', { ...read(), hasContentRange: true }],
    ['interrupted body', { ...read(), body: { kind: 'deadline' as const } }],
    [
      'malformed JSON',
      { ...read(), body: { kind: 'read' as const, text: '{"feedSid":' } },
    ],
    [
      'duplicate JSON keys that would otherwise collapse to the target feed',
      {
        ...read(),
        body: {
          kind: 'read' as const,
          text: JSON.stringify(feed).replace(
            '"feedSid":',
            '"feedSid":"other-feed","feedSid":'
          ),
        },
      },
    ],
    ['oversized decoded UTF-8', read({ ...feed, extra: 'é'.repeat(600_000) })],
  ])('holds %s', (_name, observation) => {
    expect(observeLegacyStockFeed(expected, observation)).toBe('held');
  });

  it.each([
    ['a mismatched feed ID', { feedSid: 'different-feed' }],
    ['a padded feed ID', { feedSid: ` ${expected.feedId} ` }],
    ['a different feed type', { feedType: 'PRICE_UPDATE' }],
    ['a nonterminal feed', { status: 'PROCESSING' }],
    ['an unverified terminal spelling', { status: 'success' }],
    ['aggregate success alone', { feedItems: [] }],
    ['an omitted item', { total: 2, completed: 2 }],
    ['a feed failure without failed items', { status: 'FAILED' }],
    ['completed count disagrees with items', { completed: 0, failed: 1 }],
    ['noninteger counts', { completed: 0.5 }],
    ['provider feed errors', { errorMessage: 'Private provider error' }],
    ['unmodeled feed error details', { errors: { message: 'Private issue' } }],
    ['a provider error code without constraint data', { code: 'FEED_ERROR' }],
    [
      'a provider error with constraint data',
      {
        code: 'FEED_ERROR',
        data: [{ code: 'INVALID_STOCK', message: 'Private constraint' }],
      },
    ],
    ['a malformed provider error envelope', { code: null, data: [] }],
    ['constraint data missing a provider error code', { data: [{}] }],
  ])('holds %s', (_name, changes) => {
    expect(
      observeLegacyStockFeed(expected, read({ ...feed, ...changes }))
    ).toBe('held');
  });

  it.each([
    [
      'padded expected seller SKU even when the feed echoes it',
      { sellerSku: ` ${expected.sellerSku}` },
      { sellerSKU: ` ${target.sellerSKU}` },
    ],
    [
      'padded expected product ID even when the feed echoes it',
      { productId: `${expected.productId} ` },
      { productSid: `${target.productSid} ` },
    ],
  ])('holds %s', (_name, receipt, changes) => {
    expect(
      observeLegacyStockFeed(
        { ...expected, ...receipt },
        read({ ...feed, feedItems: [{ ...target, ...changes }] })
      )
    ).toBe('held');
  });

  it.each([
    ['a nonmatching SKU', { sellerSKU: ` ${target.sellerSKU} ` }],
    ['a nonmatching product ID', { productSid: sibling.productSid }],
    ['an absent product ID', { productSid: undefined }],
    ['a nonterminal item', { status: 'PENDING' }],
    ['an unverified item status', { status: 'APPROVED' }],
    ['an item with an error message', { errorMessage: 'Unexpected error' }],
    [
      'an item with structured errors',
      { errors: { globalMessages: ['Private issue'] } },
    ],
  ])('holds %s', (_name, changes) => {
    expect(
      observeLegacyStockFeed(
        expected,
        read({ ...feed, feedItems: [{ ...target, ...changes }] })
      )
    ).toBe('held');
  });

  it.each([
    [
      'duplicate SKU with another product',
      { ...sibling, sellerSKU: target.sellerSKU },
    ],
    [
      'duplicate product ID with another SKU',
      { ...sibling, productSid: target.productSid },
    ],
    [
      'case alias of the product ID with another SKU',
      { ...sibling, productSid: target.productSid.toUpperCase() },
    ],
    [
      'padded alias of the seller SKU with another product',
      { ...sibling, sellerSKU: ` ${target.sellerSKU} ` },
    ],
    [
      'padded alias of the product ID with another SKU',
      { ...sibling, productSid: ` ${target.productSid} ` },
    ],
    [
      'an additional item missing its product ID',
      { ...sibling, productSid: undefined },
    ],
  ])('holds %s', (_name, otherItem) => {
    expect(
      observeLegacyStockFeed(
        expected,
        read({
          ...feed,
          total: 2,
          completed: 2,
          feedItems: [target, otherItem],
        })
      )
    ).toBe('held');
  });

  it('holds an exact FAILED item accompanied by an ambiguous error envelope', () => {
    expect(
      observeLegacyStockFeed(
        expected,
        read({
          ...feed,
          status: 'FAILED',
          completed: 0,
          failed: 1,
          feedItems: [{ ...target, status: 'FAILED', errors: {} }],
        })
      )
    ).toBe('held');
  });
});
