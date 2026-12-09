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
              return {
                data: filtered.slice(0, n),
                error: null,
                count: filtered.length,
              };
            },
          };
          return chain;
        }
        if (table === 'quiz_deleted_customer_tombstones') {
          const chain = {
            select: () => chain,
            eq: () => chain,
            order: () => chain,
            limit: async () => ({ data: [], error: null, count: 0 }),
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
        return budgetCalls <= 7 ? 2_000 : -10;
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

  it('reads fresh deletion rows on every sweep without using Worker cursors for complete pages', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      Response.json({ applied: true })
    );
    const deletedAt = '2026-12-01T09:10:00.000Z';
    const softDeleted = [{ id: 'soft-deleted', deleted_at: deletedAt }];
    const hardDeleted = [
      { customer_id: 'hard-deleted', deleted_at: deletedAt },
    ];
    const client = {
      from(table: string) {
        const chain = {
          select: () => chain,
          eq: () => chain,
          not: () => chain,
          order: () => chain,
          range: async () => ({ data: [], error: null }),
          limit: async () => ({
            data: table === 'customers' ? softDeleted : hardDeleted,
            count:
              table === 'customers' ? softDeleted.length : hardDeleted.length,
            error: null,
          }),
        };
        return chain;
      },
    } as unknown as QuizFinalizationClient;
    const sweep = () =>
      refreshMaterializedEventPrivacy({
        client,
        eventId: '11111111-1111-4111-8111-111111111111',
        merchantId: 'merch-1',
        workerUrl: 'https://edge.test',
        coordinatorSecret: 'secret',
        fetchImpl: fetchMock,
        remainingBudgetMs: () => 2_000,
      });

    await expect(sweep()).resolves.toBe(true);
    await expect(sweep()).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    softDeleted.push({ id: 'another-soft-delete', deleted_at: deletedAt });
    hardDeleted.push({
      customer_id: 'another-hard-delete',
      deleted_at: deletedAt,
    });
    await expect(sweep()).resolves.toBe(true);

    expect(
      fetchMock.mock.calls.map(([url]) => new URL(String(url)).pathname)
    ).toEqual(Array(4).fill('/api/quiz/admin/privacy-state'));
    expect(
      fetchMock.mock.calls.map(
        ([, init]) => JSON.parse(String(init?.body)).deletedCustomerIds
      )
    ).toEqual([
      ['soft-deleted'],
      ['hard-deleted'],
      ['another-soft-delete', 'soft-deleted'],
      ['another-hard-delete', 'hard-deleted'],
    ]);
  });

  it.each([
    { case: 'malformed deletion row', count: 1, deletedAt: 'invalid' },
    {
      case: 'truncated deletion rows',
      count: 2,
      deletedAt: '2026-12-01T09:10:00Z',
    },
    { case: 'expired root read', count: 1, deletedAt: '2026-12-01T09:10:00Z' },
  ])('keeps publication pending on $case', async ({
    case: scenario,
    count,
    deletedAt,
  }) => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      Response.json({ cursor: null })
    );
    let budget = 2_000;
    let exhaustedPage = false;
    const client = {
      from: () => {
        const chain = {
          select: () => chain,
          eq: () => chain,
          not: () => chain,
          order: () => chain,
          or: () => {
            exhaustedPage = true;
            return chain;
          },
          range: async () => ({ data: [], error: null }),
          limit: () => {
            if (scenario === 'expired root read') budget = 0;
            return Promise.resolve({
              data: exhaustedPage
                ? []
                : [{ id: 'deleted', deleted_at: deletedAt }],
              count: exhaustedPage ? 1 : count,
              error: null,
            });
          },
        };
        return chain;
      },
    } as unknown as QuizFinalizationClient;
    await expect(
      refreshMaterializedEventPrivacy({
        client,
        eventId: '11111111-1111-4111-8111-111111111111',
        merchantId: 'merch-1',
        publishedStatus: 'completed',
        workerUrl: 'https://edge.test',
        coordinatorSecret: 'secret',
        fetchImpl: fetchMock,
        remainingBudgetMs: () => budget,
      })
    ).resolves.toBe(false);
    expect(
      fetchMock.mock.calls.some(([, init]) =>
        String(init?.body).includes('publishedStatus')
      )
    ).toBe(false);
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'GET')
    ).toBe(scenario === 'truncated deletion rows');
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
            count: 1,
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
