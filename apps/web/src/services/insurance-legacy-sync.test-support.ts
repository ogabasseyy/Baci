import type { SupabaseClient } from '@supabase/supabase-js';
import { vi } from 'vitest';

export function makeRangeQuery<T>(rows: T[]) {
  return {
    order: () => ({
      range: (from: number, to: number) =>
        Promise.resolve({
          data: rows.slice(from, to + 1),
          error: null,
        }),
    }),
  };
}

export function makeLegacySyncSupabaseMock(options: {
  merchant?: { id: string; slug: string };
  existingPolicies?: unknown[];
  incompletePolicies?: unknown[];
  customers?: unknown[];
  insertedRows?: Record<string, unknown>[];
  updatedRows?: Array<{ id: string; patch: Record<string, unknown> }>;
  reconciledUpdates?: Array<{
    patch: Record<string, unknown>;
    id: string;
    statuses: string[];
  }>;
}): SupabaseClient {
  const merchant = options.merchant ?? { id: 'merch-1', slug: 'ogabassey' };
  return {
    from: vi.fn((table: string) => {
      if (table === 'merchants') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () =>
                Promise.resolve({
                  data: merchant,
                  error: null,
                }),
            }),
          }),
        };
      }
      if (table === 'order_insurance_policies') {
        return {
          select: () => ({
            eq: () => ({
              is: () => ({
                in: () => makeRangeQuery(options.incompletePolicies ?? []),
              }),
              not: () => makeRangeQuery(options.existingPolicies ?? []),
            }),
          }),
          insert: (payload: Record<string, unknown>) => {
            options.insertedRows?.push(payload);
            return Promise.resolve({ error: null });
          },
          update: (patch: Record<string, unknown>) => ({
            eq: (col: string, id: string) => {
              if (options.reconciledUpdates) {
                return {
                  is: () => ({
                    in: (_statusCol: string, statuses: string[]) => {
                      options.reconciledUpdates?.push({ patch, id, statuses });
                      return Promise.resolve({ error: null });
                    },
                  }),
                };
              }
              void col;
              options.updatedRows?.push({ id, patch });
              return Promise.resolve({ error: null });
            },
          }),
        };
      }
      return {
        select: () => ({
          eq: () => makeRangeQuery(options.customers ?? []),
        }),
      };
    }),
  } as unknown as SupabaseClient;
}
