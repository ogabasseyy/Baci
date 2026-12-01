import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { QuizFinalizationClient } from './quiz-edge-auto-publish-queries';
import { refreshMaterializedEventPrivacy } from './quiz-edge-privacy-refresh';
import { resetPublishedEdgeEventsState } from './quiz-edge-sync-cursor';

describe('refreshMaterializedEventPrivacy', () => {
  beforeEach(() => {
    resetPublishedEdgeEventsState();
  });

  it('pushes suppressions immediately and resumes merchant-wide deleted-customer scans across sweeps', async () => {
    let savedCursor: string | null = null;
    const pushedBodies: unknown[] = [];

    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      const urlStr = String(url);
      if (urlStr.includes('/sync-cursor') && init?.method === 'GET') {
        return new Response(JSON.stringify({ cursor: savedCursor }), {
          status: 200,
        });
      }
      if (urlStr.includes('/sync-cursor') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { cursor: string | null };
        savedCursor = body.cursor;
        return new Response('{"ok":true}', { status: 200 });
      }
      if (urlStr.includes('/privacy-state') && init?.method === 'POST') {
        pushedBodies.push(JSON.parse(String(init.body)));
        return new Response('{"applied":true}', { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });

    const deletedCustomers = Array.from({ length: 502 }, (_, i) => ({
      id: `cust-${String(i).padStart(4, '0')}`,
    }));
    const client = {
      from(table: string) {
        if (table === 'quiz_leaderboard_identity_suppressions') {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  range: async (from: number, to: number) => ({
                    data: [{ attempt_id: 'att-sup-1' }].slice(from, to + 1),
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        if (table === 'customers') {
          let gtId: string | null = null;
          let limitCount = 500;
          const chain = {
            select: () => chain,
            eq: () => chain,
            not: () => chain,
            order: () => chain,
            limit: (n: number) => {
              limitCount = n;
              return chain;
            },
            gt: (_col: string, val: string) => {
              gtId = val;
              return chain;
            },
            // biome-ignore lint/suspicious/noThenProperty: Supabase query builder is thenable
            then: (resolve: (val: unknown) => void) =>
              resolve({
                data: deletedCustomers
                  .filter((c) => !gtId || c.id > gtId)
                  .slice(0, limitCount),
                error: null,
              }),
          };
          return chain;
        }
        throw new Error(`Unexpected table ${table}`);
      },
    } as unknown as QuizFinalizationClient;

    // First sweep: allow suppressions + page 0 (500 deleted customers), then exhaust budget before page 1
    let budgetCalls = 0;
    const firstOk = await refreshMaterializedEventPrivacy({
      client,
      eventId: '11111111-1111-4111-8111-111111111111',
      merchantId: 'merch-1',
      retentionExpiresAtMs: 9_999_999,
      workerUrl: 'https://edge.test',
      coordinatorSecret: 'secret',
      fetchImpl: fetchMock,
      remainingBudgetMs: () => {
        budgetCalls += 1;
        return budgetCalls <= 4 ? 2_000 : -10;
      },
    });

    expect(firstOk).toBe(false);
    expect(savedCursor).toBe('cust-0499');
    expect(pushedBodies[0]).toEqual({
      eventId: '11111111-1111-4111-8111-111111111111',
      suppressedAttemptIds: ['att-sup-1'],
      deletedCustomerIds: [],
      mode: 'append',
      retentionExpiresAtMs: 9_999_999,
    });

    // Second sweep resumes after cust-0499, finds cust-0500 & cust-0501 (including nonparticipants), resets cursor
    resetPublishedEdgeEventsState();
    const secondOk = await refreshMaterializedEventPrivacy({
      client,
      eventId: '11111111-1111-4111-8111-111111111111',
      merchantId: 'merch-1',
      retentionExpiresAtMs: 9_999_999,
      workerUrl: 'https://edge.test',
      coordinatorSecret: 'secret',
      fetchImpl: fetchMock,
      remainingBudgetMs: () => 2_000,
    });

    expect(secondOk).toBe(true);
    expect(savedCursor).toBeNull();
    expect(pushedBodies).toContainEqual({
      eventId: '11111111-1111-4111-8111-111111111111',
      suppressedAttemptIds: [],
      deletedCustomerIds: ['cust-0500', 'cust-0501'],
      mode: 'append',
      retentionExpiresAtMs: 9_999_999,
    });
  });

  it('returns false when deleting-customer privacy push fails so the caller retries before advancing', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      const urlStr = String(url);
      if (urlStr.includes('/sync-cursor') && init?.method === 'GET') {
        return new Response(JSON.stringify({ cursor: null }), { status: 200 });
      }
      if (urlStr.includes('/privacy-state') && init?.method === 'POST') {
        return new Response('error', { status: 500 });
      }
      return new Response('{"ok":true}', { status: 200 });
    });
    const client = {
      from(table: string) {
        if (table === 'quiz_leaderboard_identity_suppressions') {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  range: async () => ({ data: [], error: null }),
                }),
              }),
            }),
          };
        }
        const chain = {
          select: () => chain,
          eq: () => chain,
          not: () => chain,
          order: () => chain,
          limit: () => chain,
          gt: () => chain,
          // biome-ignore lint/suspicious/noThenProperty: Supabase query builder is thenable
          then: (resolve: (val: unknown) => void) =>
            resolve({ data: [{ id: 'cust-del-1' }], error: null }),
        };
        return chain;
      },
    } as unknown as QuizFinalizationClient;

    const ok = await refreshMaterializedEventPrivacy({
      client,
      eventId: '11111111-1111-4111-8111-111111111111',
      merchantId: 'merch-1',
      retentionExpiresAtMs: 9_999_999,
      workerUrl: 'https://edge.test',
      coordinatorSecret: 'secret',
      fetchImpl: fetchMock,
      remainingBudgetMs: () => 2_000,
    });
    expect(ok).toBe(false);
  });
});
