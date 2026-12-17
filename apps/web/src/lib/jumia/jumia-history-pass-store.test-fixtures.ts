import { vi } from 'vitest';
import type { JumiaHistoryCatalogPorts } from './jumia-history-catalog-reader';
import {
  binding,
  credential,
  response,
} from './jumia-history-catalog-reader.test-fixtures';
import { listing, page } from './jumia-history-observation.test-fixtures';
import type {
  JumiaHistoryCAS,
  JumiaHistoryPassRecord,
} from './jumia-history-pass-store';

export function durableFixture<T extends { revision: string }>() {
  const rows = new Map<string, T>();
  const store: JumiaHistoryCAS<T> = {
    load: (key) => Promise.resolve(structuredClone(rows.get(key) ?? null)),
    replace: (key, revision, value) => {
      if ((rows.get(key)?.revision ?? null) !== revision)
        return Promise.resolve(false);
      rows.set(key, structuredClone(value));
      return Promise.resolve(true);
    },
  };
  return { rows, store };
}

export function observationInfrastructure() {
  const first = binding();
  const second = {
    ...first,
    scope: {
      ...first.scope,
      productId: '80000000-0000-4000-8000-000000000008',
      variationId: '90000000-0000-4000-8000-000000000009',
      sellerSku: 'R5-FIXED-SECOND',
    },
  };
  const members = [first, second].map((authority, index) => ({
    authority,
    knownCreatedProduct: true,
    itemId: `70000000-0000-4000-8000-00000000000${index + 1}`,
  }));
  const persistence = durableFixture<JumiaHistoryPassRecord>();
  const consume = vi.fn(() => true);
  const send = vi.fn((url: string) => {
    const bound = [first, second].find(
      ({ scope }) =>
        scope.sellerSku === new URL(url).searchParams.get('sellerSku')
    );
    if (!bound) return new Response(null, { status: 404 });
    const product = listing();
    return response(
      url,
      JSON.stringify(
        page([
          {
            ...product,
            id: bound.scope.productId,
            variations: [
              {
                ...product.variations[0],
                id: bound.scope.variationId,
                sellerSku: bound.scope.sellerSku,
              },
            ],
          },
        ])
      )
    );
  });
  const sendOnce: JumiaHistoryCatalogPorts['sendOnce'] = ({ admitWire }) => {
    const admitted = admitWire();
    return Promise.resolve(
      admitted ? send(admitted.url) : new Response(null, { status: 503 })
    );
  };
  const membership = vi.fn(() => Promise.resolve(members));
  const catalog: JumiaHistoryCatalogPorts = {
    readCredential: ({ query }) => {
      const pinned = [first, second].find(
        ({ scope }) => scope.sellerSku === query.sellerSku
      );
      return Promise.resolve(pinned ? credential(query, pinned) : null);
    },
    reserveQuota: () => Promise.resolve({ consume }),
    sendOnce,
  };
  return { ...persistence, members, membership, catalog, send, consume };
}
