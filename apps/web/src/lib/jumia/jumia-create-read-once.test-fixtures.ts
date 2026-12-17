import type { JumiaCreateSettlementFrame } from './jumia-create-settlement';
import { work } from './jumia-create-settlement.test-fixtures';

export const token = 'synthetic-bearer.123';
export const opaque = ' //+&=?%💡 ';
export const sellerSku = ' SKU/+&=? Exact ';
export const feedUrl =
  'https://vendor-api-staging.jumia.com/feeds/12345678-1111-4111-8111-000000000011';
export const unavailable = {
  status: 0,
  complete: false,
  hasContentRange: false,
  body: null,
};

export function fixture(
  kind: 'feed' | 'catalog' = 'feed',
  cursor: string | null = opaque
) {
  const input = work();
  const item = input.items[0];
  if (!item) throw new Error('Expected a synthetic item');
  const read: JumiaCreateSettlementFrame['read'] =
    kind === 'feed' ? { kind } : { kind, sellerSku: item.sellerSku, cursor };
  input.checkpoint =
    kind === 'feed'
      ? { stage: 'feed', revision: 1, spent: 1, issue: null }
      : {
          stage: 'catalog',
          revision: 4,
          spent: cursor === null ? 1 : 2,
          candidate: null,
          tokens: cursor === null ? [] : [cursor],
          seenProductIds: [],
          seenVariationIds: [],
          witnesses: [],
          rows: input.items.map(({ itemId, sellerSku }) => ({
            kind: 'pending',
            itemId,
            sellerSku,
            feedProductId: null,
          })),
        };
  return {
    frame: { work: input, read },
    signal: new AbortController().signal,
    readUntil: Date.now() + 10_000,
    credential: {
      scope: { ...input.scope },
      expiresAt: Date.now() + 15_000,
      accessToken: token,
      activeBusinessClientCodes: [input.scope.businessClientCode],
    },
  };
}

export function reply(url: string, body: BodyInit | null, init?: ResponseInit) {
  return Object.defineProperty(new Response(body, init), 'url', { value: url });
}
