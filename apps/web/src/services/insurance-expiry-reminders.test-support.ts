import type { SupabaseClient } from '@supabase/supabase-js';
import { expect } from 'vitest';

export function makeCandidateSelectChain(data: unknown[]) {
  return {
    eq: () => ({
      eq: () => ({
        gte: () => ({
          lte: () => ({
            is: () => ({
              not: (col: string, op: string, val: unknown) => {
                expect([col, op, val]).toEqual(['customer_email', 'is', null]);
                return {
                  neq: (nCol: string, nVal: unknown) => {
                    expect([nCol, nVal]).toEqual(['customer_email', '']);
                    return {
                      order: () => ({
                        order: () => ({
                          limit: (limitCount: number) => {
                            expect(limitCount).toBe(50);
                            return Promise.resolve({ data, error: null });
                          },
                        }),
                      }),
                    };
                  },
                };
              },
            }),
          }),
        }),
      }),
    }),
  };
}

export function makeClaimReleaseReminderSupabase(options: {
  candidates: unknown[];
  customers?: Array<{ id: string; user_id: string }>;
  updates: Array<{ id: string; patch: Record<string, unknown> }>;
  canClaim?: (id: string) => boolean;
}): SupabaseClient {
  return {
    from: (table: string) => {
      if (table === 'order_insurance_policies') {
        return {
          select: () => makeCandidateSelectChain(options.candidates),
          update: (patch: Record<string, unknown>) => ({
            eq: (_col: string, id: string) => ({
              eq: () => ({
                eq: () => ({
                  // biome-ignore lint/suspicious/noThenProperty: Supabase update builder is awaitable on the 3-eq release path and chainable on the claim path.
                  then: (
                    onFulfilled?: (val: { error: null }) => unknown,
                    onRejected?: (err: unknown) => unknown
                  ) => {
                    options.updates.push({ id, patch });
                    return Promise.resolve({ error: null }).then(
                      onFulfilled,
                      onRejected
                    );
                  },
                  eq: () => ({
                    gte: () => ({
                      lte: () => ({
                        is: () => ({
                          select: () => ({
                            maybeSingle: () => {
                              const claimed = options.canClaim
                                ? options.canClaim(id)
                                : true;
                              if (claimed && !options.canClaim) {
                                options.updates.push({ id, patch });
                              }
                              return Promise.resolve({
                                data: claimed ? { id } : null,
                                error: null,
                              });
                            },
                          }),
                        }),
                      }),
                    }),
                  }),
                }),
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            in: () =>
              Promise.resolve({
                data: options.customers ?? [],
                error: null,
              }),
          }),
        }),
      };
    },
  } as unknown as SupabaseClient;
}
