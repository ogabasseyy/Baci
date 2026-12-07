import type { SupabaseClient } from '@supabase/supabase-js';
import { vi } from 'vitest';

export interface CatalogProductRow {
  commodity_code: string | null;
  dimensions: unknown;
  id: string;
  name: string;
  weight_unit: string | null;
  weight_value: number | null;
}

export function createProductsQueryMock(options: {
  byId?: CatalogProductRow[];
  byName?: CatalogProductRow[];
  byIlike?: CatalogProductRow[];
  error?: { message: string } | null;
}) {
  const selectCalls: string[] = [];
  const eqCalls: [string, unknown][] = [];
  const inCalls: [string, unknown[]][] = [];
  const ilikeCalls: [string, string][] = [];

  const from = vi.fn((table: string) => {
    if (table !== 'products') {
      throw new Error(`Unexpected table: ${table}`);
    }

    const filters = {
      idIn: false,
      nameIn: false,
      nameIlike: false,
    };

    const builder = {
      select: vi.fn((columns: string) => {
        selectCalls.push(columns);
        return builder;
      }),
      eq: vi.fn((column: string, value: unknown) => {
        eqCalls.push([column, value]);
        return builder;
      }),
      in: vi.fn((column: string, values: unknown[]) => {
        inCalls.push([column, values]);
        if (column === 'id') filters.idIn = true;
        if (column === 'name') filters.nameIn = true;
        return builder;
      }),
      ilike: vi.fn((column: string, pattern: string) => {
        ilikeCalls.push([column, pattern]);
        if (column === 'name') filters.nameIlike = true;
        return builder;
      }),
      limit: vi.fn(() => {
        if (options.error) {
          return Promise.resolve({ data: null, error: options.error });
        }
        if (filters.idIn) {
          return Promise.resolve({ data: options.byId ?? [], error: null });
        }
        if (filters.nameIn) {
          return Promise.resolve({ data: options.byName ?? [], error: null });
        }
        if (filters.nameIlike) {
          return Promise.resolve({ data: options.byIlike ?? [], error: null });
        }
        return Promise.resolve({ data: [], error: null });
      }),
    };

    return builder;
  });

  return {
    supabase: { from } as unknown as SupabaseClient,
    from,
    selectCalls,
    eqCalls,
    inCalls,
    ilikeCalls,
  };
}
