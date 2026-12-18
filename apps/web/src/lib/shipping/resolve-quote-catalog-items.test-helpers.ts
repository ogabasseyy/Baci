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
  ilikeError?: { message: string } | null;
}) {
  const selectCalls: string[] = [];
  const eqCalls: [string, unknown][] = [];
  const inCalls: [string, unknown[]][] = [];
  const ilikeCalls: [string, string][] = [];
  const orderCalls: [string, { ascending?: boolean } | undefined][] = [];
  const rangeCalls: [number, number][] = [];

  const from = vi.fn((table: string) => {
    if (table !== 'products') {
      throw new Error(`Unexpected table: ${table}`);
    }

    const filters = {
      idIn: false,
      nameIn: false,
      nameIlike: false,
      orderColumn: null as string | null,
      orderAscending: true,
    };

    const resolveRows = (slice?: { from: number; to: number }) => {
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
        if (options.ilikeError) {
          return Promise.resolve({ data: null, error: options.ilikeError });
        }
        const rows = [...(options.byIlike ?? [])];
        if (filters.orderColumn === 'id') {
          rows.sort((left, right) =>
            filters.orderAscending
              ? left.id.localeCompare(right.id)
              : right.id.localeCompare(left.id)
          );
        }
        const data = slice ? rows.slice(slice.from, slice.to + 1) : rows;
        return Promise.resolve({ data, error: null });
      }
      return Promise.resolve({ data: [], error: null });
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
      order: vi.fn((column: string, opts?: { ascending?: boolean }) => {
        orderCalls.push([column, opts]);
        filters.orderColumn = column;
        filters.orderAscending = opts?.ascending !== false;
        return builder;
      }),
      range: vi.fn((fromIndex: number, toIndex: number) => {
        rangeCalls.push([fromIndex, toIndex]);
        return resolveRows({ from: fromIndex, to: toIndex });
      }),
      limit: vi.fn(() => resolveRows()),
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
    orderCalls,
    rangeCalls,
  };
}
