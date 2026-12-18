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
      deleted_at: `2026-12-01T09:00:${String(Math.floor(i / 60)).padStart(2, '0')}.${String(i % 60).padStart(3, '0')}Z`,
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
          let cursorTs: string | null = null;
          let cursorId: string | null = null;
          const chain = {
            select: () => chain,
            eq: () => chain,
            not: () => chain,
            order: () => chain,
            or: (expr: string) => {
              const match =
                /deleted_at\.gt\.([^,]+),and\(deleted_at\.eq\.[^,]+,id\.gt\.([^)]+)\)/.exec(
                  expr
                );
              if (match) {
                cursorTs = match[1] ?? null;
                cursorId = match[2] ?? null;
              }
              return chain;
            },
            limit: async (n: number) => {
              const sorted = [...deletedCustomers].sort((a, b) =>
                a.deleted_at === b.deleted_at
                  ? a.id.localeCompare(b.id)
                  : a.deleted_at.localeCompare(b.deleted_at)
              );
              const filtered = sorted.filter(
                (c) =>
                  !cursorTs ||
                  !cursorId ||
                  c.deleted_at > cursorTs ||
                  (c.deleted_at === cursorTs && c.id > cursorId)
              );
              return { data: filtered.slice(0, n), error: null };
            },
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
      publishedStatus: 'completed',
      publishedAtMs: 1_760_000_000_000,
      workerUrl: 'https://edge.test',
      coordinatorSecret: 'secret',
      fetchImpl: fetchMock,
      remainingBudgetMs: () => {
        budgetCalls += 1;
        return budgetCalls <= 4 ? 2_000 : -10;
      },
    });

    expect(firstOk).toBe(false);
    expect(savedCursor).toBe(`${deletedCustomers[499]?.deleted_at}|cust-0499`);
    // Must NOT publish commit marker while deleted-customer scan is incomplete
    expect(
      pushedBodies.some(
        (b) => (b as { publishedStatus?: string }).publishedStatus
      )
    ).toBe(false);
    expect(pushedBodies[0]).toEqual({
      eventId: '11111111-1111-4111-8111-111111111111',
      suppressedAttemptIds: ['att-sup-1'],
      deletedCustomerIds: [],
      mode: 'append',
      retentionExpiresAtMs: 9_999_999,
    });

    // A lower-ID customer deleted AFTER the checkpoint must be picked up on resume
    deletedCustomers.push({
      id: 'cust-0000-new',
      deleted_at: '2026-12-01T09:59:00.000Z',
    });

    // Second sweep resumes by (deleted_at, id), finds cust-0500, cust-0501, and newly deleted lower-ID cust-0000-new
    resetPublishedEdgeEventsState();
    const secondOk = await refreshMaterializedEventPrivacy({
      client,
      eventId: '11111111-1111-4111-8111-111111111111',
      merchantId: 'merch-1',
      retentionExpiresAtMs: 9_999_999,
      publishedStatus: 'completed',
      publishedAtMs: 1_760_000_000_000,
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
      deletedCustomerIds: ['cust-0000-new', 'cust-0500', 'cust-0501'],
      mode: 'append',
      retentionExpiresAtMs: 9_999_999,
    });
    expect(pushedBodies.at(-1)).toEqual({
      eventId: '11111111-1111-4111-8111-111111111111',
      suppressedAttemptIds: [],
      deletedCustomerIds: [],
      mode: 'append',
      retentionExpiresAtMs: 9_999_999,
      publishedStatus: 'completed',
      publishedAtMs: 1_760_000_000_000,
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
          or: () => chain,
          order: () => chain,
          limit: async () => ({
            data: [
              { id: 'cust-del-1', deleted_at: '2026-12-01T09:10:00.000Z' },
            ],
            error: null,
          }),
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
