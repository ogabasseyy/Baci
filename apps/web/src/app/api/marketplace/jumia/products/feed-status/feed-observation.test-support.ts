import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, vi } from 'vitest';
import type { JumiaFeedDetailsResponse } from '@/schemas/jumia';

export const CURSOR = '2026-08-01T00:00:00.000Z';
export const TOKEN = 'private-provider-error-and-token';
export const item = {
  status: 'SUCCESS',
  sellerSKU: 'SKU-1',
  productSid: 'provider-product-1',
  createdAt: CURSOR,
  updatedAt: CURSOR,
};

export function feed(overrides: Partial<JumiaFeedDetailsResponse> = {}) {
  return {
    feedSid: 'feed-1',
    status: 'COMPLETED',
    feedType: 'ProductCreate',
    feedSource: 'API',
    total: 1,
    completed: 1,
    failed: 0,
    createdBy: { sid: 'sid', name: 'API', email: 'api@example.com' },
    feedItems: [item],
    ...overrides,
  };
}

type Mapping = {
  id: string;
  last_feed_id: string | null;
  last_synced_at: string;
  merchant_id: string;
  jumia_shop_id: string;
  marketplace_key: string;
  sync_error: string;
  sync_status: string;
  jumia_seller_sku: string | null;
  jumia_product_id: string;
};

export function mapping(overrides: Partial<Mapping> = {}): Mapping {
  return {
    id: 'mapping-1',
    last_feed_id: 'feed-1',
    last_synced_at: CURSOR,
    merchant_id: 'merchant-1',
    jumia_shop_id: 'shop-1',
    marketplace_key: 'ng',
    sync_status: 'pending',
    sync_error: 'existing diagnostic',
    jumia_seller_sku: 'SKU-1',
    jumia_product_id: 'kept-product-id',
    ...overrides,
  };
}

export function mappingDatabase(rows: Mapping[], failOnWrite?: number) {
  const update = vi.fn((values: Partial<Mapping>) => {
    const filters: Array<(row: Mapping) => boolean> = [];
    const builder = {
      eq: <K extends keyof Mapping>(column: K, value: Mapping[K]) => {
        filters.push((row) => row[column] === value);
        return builder;
      },
      in: <K extends keyof Mapping>(column: K, values: Mapping[K][]) => {
        filters.push((row) => values.includes(row[column]));
        return builder;
      },
      // biome-ignore lint/suspicious/noThenProperty: PostgREST query builders are intentionally awaitable.
      then: (
        resolve: (result: { count: number | null; error: unknown }) => unknown
      ) => {
        const matches = rows.filter((row) =>
          filters.every((filter) => filter(row))
        );
        const failed = update.mock.calls.length === failOnWrite;
        if (!failed) for (const row of matches) Object.assign(row, values);
        return Promise.resolve({
          error: failed ? { message: TOKEN } : null,
          count: failed ? null : matches.length,
        }).then(resolve);
      },
    };
    return builder;
  });
  const from = vi.fn((table: string) => {
    expect(table).toBe('jumia_product_mappings');
    return { update };
  });
  return { from, supabase: { from } as unknown as SupabaseClient, update };
}
