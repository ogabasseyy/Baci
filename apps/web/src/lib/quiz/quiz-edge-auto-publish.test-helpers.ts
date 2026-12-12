import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/supabase';

export function createMockQuizAutoPublishSupabase(options: {
  events: Record<string, unknown>[];
  results: Record<string, unknown>[];
  customers: { id: string; user_id: string; deleted_at?: string | null }[];
  awards: Record<string, unknown>[];
  awardsError?: { message: string } | null;
  suppressions?: Record<string, unknown>[];
  manifestSuppressions?: Record<string, unknown>[];
  suppressionsError?: { message: string } | null;
}) {
  return {
    from(table: string) {
      if (table === 'quiz_events') {
        let gtId: string | null = null;
        const chain = {
          select: () => chain,
          eq: () => chain,
          in: () => chain,
          gt: (_col: string, val: string) => {
            gtId = val;
            return chain;
          },
          gte: () => chain,
          or: () => chain,
          order: () => chain,
          limit: async (count: number) => ({
            data: options.events
              .filter((e) => !gtId || String(e.id) > gtId)
              .slice(0, count),
            error: null,
          }),
        };
        return chain;
      }
      if (table === 'quiz_event_results_v2') {
        let gtRank = 0;
        const chain = {
          select: () => chain,
          eq: () => chain,
          gt: (_col: string, val: number) => {
            gtRank = val;
            return chain;
          },
          order: () => chain,
          limit: async (count: number) => ({
            data: options.results
              .filter((r) => Number(r.rank ?? 0) > gtRank)
              .slice(0, count),
            error: null,
            count: options.results.length,
          }),
          range: async (from: number, to: number) => ({
            data: options.results.slice(from, to + 1),
            error: null,
            count: options.results.length,
          }),
        };
        return chain;
      }
      if (table === 'customers') {
        let gtId: string | null = null;
        const chain = {
          select: () => chain,
          abortSignal: () => chain,
          eq: () => chain,
          not: () => chain,
          or: (expr: string) => {
            gtId = /id\.gt\.([^)]+)\)/.exec(expr)?.[1] ?? null;
            return chain;
          },
          order: () => chain,
          gt: (_col: string, val: string) => {
            gtId = val;
            return chain;
          },
          limit: (limit: number) => {
            const deleted = options.customers.filter(
              (c) => Boolean(c.deleted_at) && (!gtId || c.id > gtId)
            );
            return Promise.resolve({
              data: deleted.slice(0, limit),
              error: null,
            });
          },
          in: async (_col: string, ids: string[]) => ({
            data: options.customers.filter((c) => ids.includes(c.id)),
            error: null,
          }),
        };
        return chain;
      }
      if (table === 'quiz_deleted_customer_tombstones') {
        const chain = {
          select: () => chain,
          abortSignal: () => chain,
          eq: () => chain,
          order: () => chain,
          limit: async () => ({ data: [], error: null }),
        };
        return chain;
      }
      if (table === 'quiz_awards') {
        const chain = {
          select: () => chain,
          eq: () => chain,
          order: () => chain,
          range: async (from: number, to: number) => ({
            data: options.awardsError
              ? null
              : options.awards.slice(from, to + 1),
            error: options.awardsError ?? null,
          }),
        };
        return chain;
      }
      if (
        table === 'quiz_leaderboard_identity_suppressions' ||
        table === 'quiz_edge_effective_identity_suppressions'
      ) {
        const suppressions = [
          ...(options.suppressions ?? []),
          ...(table === 'quiz_edge_effective_identity_suppressions'
            ? (options.manifestSuppressions ?? [])
            : []),
        ];
        const chain = {
          select: () => chain,
          eq: () => chain,
          order: () => chain,
          range: async (from: number, to: number) => ({
            data: options.suppressionsError
              ? null
              : suppressions.slice(from, to + 1),
            error: options.suppressionsError ?? null,
          }),
        };
        return chain;
      }
      throw new Error(`Unexpected table ${table}`);
    },
  } as unknown as SupabaseClient<Database>;
}
