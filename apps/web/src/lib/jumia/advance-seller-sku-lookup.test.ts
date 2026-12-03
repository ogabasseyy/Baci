import { describe, expect, it, vi } from 'vitest';
import { retrievedProduct } from '@/schemas/jumia/catalog-products.test-fixtures';
import { advanceSellerSkuLookup } from './advance-seller-sku-lookup';

vi.mock('server-only', () => ({}));

const scope = {
  bindingId: 'lookup-1',
  shopId: retrievedProduct.shop.id,
  sellerSku: retrievedProduct.variations[0].sellerSku,
};
const terminal = { products: [], isLastPage: true, nextToken: null };
const page = (nextToken: string) => ({
  ...terminal,
  isLastPage: false,
  nextToken,
});
const reset = (pageCap = 3) =>
  advanceSellerSkuLookup({ kind: 'reset', scope, pageCap });

function checkpoint(result: ReturnType<typeof advanceSellerSkuLookup>) {
  if (result.status !== 'pending') throw new Error('expected pending lookup');
  return result.checkpoint;
}

function advance(
  current = checkpoint(reset()),
  body: unknown = terminal,
  cursor = current.expectedCursor,
  requestScope = scope
) {
  return advanceSellerSkuLookup({
    kind: 'page',
    scope,
    checkpoint: current,
    request: { scope: requestScope, cursor },
    body,
  });
}

describe('advanceSellerSkuLookup', () => {
  it('establishes absence from a valid terminal first page', () => {
    expect(advance()).toEqual({ status: 'absent' });
  });

  it('advances through an immutable ordered checkpoint to terminal absence', () => {
    const initial = checkpoint(reset());
    const next = checkpoint(advance(Object.freeze(initial), page(' A ')));
    Object.freeze(next.tokenHistory);
    const last = checkpoint(advance(Object.freeze(next), page('B')));

    expect(initial).toMatchObject({
      successfulPages: 0,
      expectedCursor: null,
      tokenHistory: [],
    });
    expect(next).toMatchObject({
      successfulPages: 1,
      expectedCursor: ' A ',
      tokenHistory: [' A '],
    });
    expect(last).toMatchObject({
      successfulPages: 2,
      expectedCursor: 'B',
      tokenHistory: [' A ', 'B'],
    });
    expect(advance(last)).toEqual({ status: 'absent' });
  });

  it('does not count a deferred request as evidence and can resume it', () => {
    const current = checkpoint(advance(checkpoint(reset()), page('A')));
    const result = advanceSellerSkuLookup({
      kind: 'defer',
      scope,
      checkpoint: current,
    });

    expect(result).toEqual({ status: 'pending', checkpoint: current });
    expect(advance(checkpoint(result))).toEqual({ status: 'absent' });
  });

  it('never lets a stale or untrusted request cursor establish absence', () => {
    const current = checkpoint(advance(checkpoint(reset()), page('A')));
    expect(advance(current, terminal, null)).toEqual({
      status: 'inconclusive',
      reason: 'request-mismatch',
    });
    expect(advance(current, terminal, ' A ')).toEqual({
      status: 'inconclusive',
      reason: 'request-mismatch',
    });
  });

  it('does not substitute a body cursor for missing dispatch metadata', () => {
    const current = checkpoint(advance(checkpoint(reset()), page('A')));
    const result = advanceSellerSkuLookup({
      kind: 'page',
      scope,
      checkpoint: current,
      request: null as never,
      body: { ...terminal, cursor: 'A' },
    });

    expect(result).toEqual({
      status: 'inconclusive',
      reason: 'request-mismatch',
    });
  });

  it.each([
    { ...scope, bindingId: 'lookup-2' },
    { ...scope, shopId: 'shop-2' },
    { ...scope, sellerSku: 'exact' },
  ])('rejects another exact lookup scope (%j)', (different) => {
    const initial = checkpoint(reset());
    expect(advance(initial, terminal, null, different)).toEqual({
      status: 'inconclusive',
      reason: 'request-mismatch',
    });
    expect(advance({ ...initial, scope: different })).toEqual({
      status: 'inconclusive',
      reason: 'checkpoint-mismatch',
    });
  });

  it.each([
    'A',
    'B',
    '',
    '   ',
  ])('rejects a reused or blank continuation (%j)', (token) => {
    const next = checkpoint(advance(checkpoint(reset()), page('A')));
    const last = checkpoint(advance(next, page('B')));
    expect(advance(last, page(token))).toEqual({
      status: 'inconclusive',
      reason: 'invalid-page',
    });
  });

  it('accepts terminal evidence on the final permitted page only', () => {
    const last = checkpoint(advance(checkpoint(reset(2)), page('A')));
    expect(advance(last)).toEqual({ status: 'absent' });
    expect(advance(last, page('B'))).toEqual({
      status: 'inconclusive',
      reason: 'page-cap',
    });
  });

  it.each([0, 1001, 2.5, Number.NaN])('rejects invalid cap %s', (cap) => {
    expect(reset(cap)).toEqual({
      status: 'inconclusive',
      reason: 'invalid-config',
    });
  });

  it('accepts the upper cap boundary and starts at page one', () => {
    expect(checkpoint(reset(1000))).toMatchObject({
      pageCap: 1000,
      expectedCursor: null,
    });
  });

  it.each([
    { successfulPages: 1 },
    { successfulPages: -1 },
    { successfulPages: 0.5 },
    { successfulPages: 1, tokenHistory: ['A'] },
    { expectedCursor: 'A' },
    { successfulPages: 1, expectedCursor: 'A', tokenHistory: ['B'] },
    { successfulPages: 2, expectedCursor: 'A', tokenHistory: ['A', 'A'] },
    { successfulPages: 1, expectedCursor: '', tokenHistory: [''] },
    {
      successfulPages: 1,
      expectedCursor: 'A',
      tokenHistory: ['A'],
      pageCap: 1,
    },
    { successfulPages: 2, expectedCursor: 'A', tokenHistory: [undefined, 'A'] },
  ])('rejects corrupt persisted history (%j)', (patch) => {
    const corrupt = { ...checkpoint(reset()), ...patch };
    expect(advance(corrupt as ReturnType<typeof checkpoint>)).toEqual({
      status: 'inconclusive',
      reason: 'invalid-checkpoint',
    });
  });

  it('treats malformed evidence as inconclusive', () => {
    expect(
      advance(checkpoint(reset()), { ...terminal, products: null })
    ).toEqual({ status: 'inconclusive', reason: 'invalid-page' });
  });

  it('returns a collision without returning a product or linking authority', () => {
    expect(
      advance(checkpoint(reset()), {
        ...terminal,
        products: [retrievedProduct],
      })
    ).toEqual({ status: 'collision' });
  });

  it('explicitly resets to page one and rejects a response from the abandoned run', () => {
    const beforeReset = checkpoint(advance(checkpoint(reset()), page('A')));
    const newScope = { ...scope, bindingId: 'lookup-2' };
    const afterReset = checkpoint(
      advanceSellerSkuLookup({ kind: 'reset', scope: newScope, pageCap: 3 })
    );
    expect(beforeReset.tokenHistory).toEqual(['A']);
    expect(afterReset).toMatchObject({
      expectedCursor: null,
      tokenHistory: [],
      successfulPages: 0,
    });
    expect(
      advanceSellerSkuLookup({
        kind: 'page',
        scope: newScope,
        checkpoint: afterReset,
        request: { scope, cursor: null },
        body: terminal,
      })
    ).toEqual({ status: 'inconclusive', reason: 'request-mismatch' });
  });
});
