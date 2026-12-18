import type { SupabaseClient } from '@supabase/supabase-js';
import { vi } from 'vitest';

export interface RenewalMockOptions {
  policy: Record<string, unknown> | null;
  reserveRow?: { id: string } | null;
  finalUpdateError?: { message: string } | null;
  asyncUpdateMatched?: boolean;
  reconciledRow?: Record<string, unknown> | null;
}

export function makeRenewalSupabase(opts: RenewalMockOptions) {
  const updates: {
    payload: Record<string, unknown>;
    filters: [string, string, unknown][];
  }[] = [];
  let selectCall = 0;

  const supabase = {
    from: vi.fn(() => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: () => {
              selectCall += 1;
              if (selectCall === 1) {
                return Promise.resolve({ data: opts.policy, error: null });
              }
              return Promise.resolve({
                data: opts.reconciledRow ?? null,
                error: null,
              });
            },
          }),
        }),
      }),
      update: vi.fn((payload: Record<string, unknown>) => {
        const filters: [string, string, unknown][] = [];
        const isReserve =
          payload.last_renewal_status === 'pending' &&
          payload.last_renewal_request_id === null;
        const isAsyncPendingWrite =
          payload.last_renewal_status === 'pending' &&
          typeof payload.last_renewal_request_id === 'string';

        const resultPromise = Promise.resolve(
          isReserve
            ? {
                data:
                  opts.reserveRow === undefined
                    ? { id: String(opts.policy?.id ?? 'pol-1') }
                    : opts.reserveRow,
                error: null,
              }
            : isAsyncPendingWrite
              ? {
                  data:
                    opts.asyncUpdateMatched === false
                      ? null
                      : { id: String(opts.policy?.id ?? 'pol-1') },
                  error: opts.finalUpdateError ?? null,
                }
              : {
                  data: { id: String(opts.policy?.id ?? 'pol-1') },
                  error: opts.finalUpdateError ?? null,
                }
        );

        const chain = {
          eq: vi.fn((col: string, val: unknown) => {
            filters.push(['eq', col, val]);
            return chain;
          }),
          or: vi.fn((expr: string) => {
            filters.push(['or', expr, true]);
            return chain;
          }),
          select: vi.fn(() => chain),
          maybeSingle: vi.fn(() => {
            updates.push({ payload, filters });
            return resultPromise;
          }),
          // biome-ignore lint/suspicious/noThenProperty: Supabase update builders are awaitable without select/maybeSingle.
          then: (
            onFulfilled: (val: unknown) => unknown,
            onRejected?: (err: unknown) => unknown
          ) => {
            updates.push({ payload, filters });
            return resultPromise.then(onFulfilled, onRejected);
          },
        };
        return chain;
      }),
    })),
  } as unknown as SupabaseClient;

  return { supabase, updates };
}
