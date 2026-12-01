import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { QuizFinalizationClient } from './quiz-edge-auto-publish-client';
import type { UntypedTableClient } from './quiz-edge-auto-publish-mapper';
import { refreshMaterializedEventPrivacy } from './quiz-edge-privacy-refresh';
import { resetPublishedEdgeEventsState } from './quiz-edge-sync-cursor';

describe('refreshMaterializedEventPrivacy', () => {
  beforeEach(() => {
    resetPublishedEdgeEventsState();
  });

  it('pushes suppressions immediately and resumes participant deleted-customer scans across sweeps', async () => {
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

    const participants = Array.from({ length: 600 }, (_, i) => ({
      customer_id: `cust-${i}`,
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
          return {
            select: () => ({
              in: async (_col: string, ids: string[]) => ({
                data: ids.map((id) => ({
                  id,
                  user_id: `u-${id}`,
                  deleted_at: id === 'cust-550' ? '2026-12-01T09:20:00Z' : null,
                })),
                error: null,
              }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    } as unknown as QuizFinalizationClient;

    const untyped = {
      from: () => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              range: async (from: number, to: number) => ({
                data: participants.slice(from, to + 1),
                error: null,
              }),
            }),
          }),
        }),
      }),
    } as unknown as UntypedTableClient;

    // First sweep: allow suppressions + page 0 (500 rows), then exhaust budget before page 1
    let pageChecks = 0;
    await refreshMaterializedEventPrivacy({
      client,
      untyped,
      eventId: '11111111-1111-4111-8111-111111111111',
      workerUrl: 'https://edge.test',
      coordinatorSecret: 'secret',
      fetchImpl: fetchMock,
      remainingBudgetMs: () => {
        pageChecks += 1;
        return pageChecks <= 3 ? 2_000 : -10;
      },
    });

    // Suppressions pushed immediately and cursor persisted at offset 500
    expect(pushedBodies).toEqual([
      {
        eventId: '11111111-1111-4111-8111-111111111111',
        suppressedAttemptIds: ['att-sup-1'],
        deletedCustomerIds: [],
        mode: 'append',
      },
    ]);
    expect(savedCursor).toBe('500');

    // Second sweep (after cold start): resumes at 500, finds cust-550, pushes append, resets cursor
    resetPublishedEdgeEventsState();
    await refreshMaterializedEventPrivacy({
      client,
      untyped,
      eventId: '11111111-1111-4111-8111-111111111111',
      workerUrl: 'https://edge.test',
      coordinatorSecret: 'secret',
      fetchImpl: fetchMock,
      remainingBudgetMs: () => 2_000,
    });

    expect(savedCursor).toBeNull();
    expect(pushedBodies).toContainEqual({
      eventId: '11111111-1111-4111-8111-111111111111',
      suppressedAttemptIds: [],
      deletedCustomerIds: ['cust-550'],
      mode: 'append',
    });
  });
});
