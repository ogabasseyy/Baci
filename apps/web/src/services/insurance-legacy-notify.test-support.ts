import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, vi } from 'vitest';

export interface LegacyCandidateRow {
  id: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_email: string | null;
  mycover_policy_number: string | null;
  policy_expiry_date: string | null;
  items_insured: Record<string, unknown>;
}

export function makeLegacyNotifySupabaseMock(options: {
  candidates: LegacyCandidateRow[];
  customers?: Array<{ id: string; user_id: string | null }>;
  onClaim?: (
    id: string,
    eqCalls: [string, unknown][],
    orCalls: string[]
  ) => boolean;
  stampedIds?: string[];
  releasedPatches?: Array<{
    id: string;
    patch: { legacy_linked_notified_at: string | null };
  }>;
}): SupabaseClient {
  return {
    from: vi.fn((table: string) => {
      if (table === 'order_insurance_policies') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  is: () => ({
                    not: () => ({
                      or: () => ({
                        order: () => ({
                          order: () => ({
                            limit: (limitCount: number) => {
                              expect(limitCount).toBe(50);
                              return Promise.resolve({
                                data: options.candidates,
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
          update: (patch: { legacy_linked_notified_at: string | null }) => {
            const eqCalls: [string, unknown][] = [];
            const orCalls: string[] = [];
            const isRelease = patch.legacy_linked_notified_at === null;

            const releaseChain = {
              eq: (col: string, val: unknown) => {
                eqCalls.push([col, val]);
                if (col === 'legacy_linked_notified_at') {
                  const rowId = String(
                    eqCalls.find(([c]) => c === 'id')?.[1] ?? ''
                  );
                  options.releasedPatches?.push({ id: rowId, patch });
                  return Promise.resolve({ error: null });
                }
                return releaseChain;
              },
            };

            if (isRelease) {
              return releaseChain;
            }

            const claimChain = {
              eq: (col: string, val: unknown) => {
                eqCalls.push([col, val]);
                return claimChain;
              },
              or: (expr: string) => {
                orCalls.push(expr);
                return claimChain;
              },
              is: () => ({
                select: () => ({
                  maybeSingle: () => {
                    const rowId = String(
                      eqCalls.find(([c]) => c === 'id')?.[1] ?? ''
                    );
                    const allowed = options.onClaim
                      ? options.onClaim(rowId, eqCalls, orCalls)
                      : true;
                    if (allowed) {
                      options.stampedIds?.push(rowId);
                    }
                    return Promise.resolve({
                      data: allowed ? { id: rowId } : null,
                      error: null,
                    });
                  },
                }),
              }),
            };
            return claimChain;
          },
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
    }),
  } as unknown as SupabaseClient;
}
