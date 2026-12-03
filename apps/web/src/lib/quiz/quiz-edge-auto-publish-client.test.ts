import { describe, expect, it, vi } from 'vitest';
import { getEdgeMaterializationStatus } from './quiz-edge-auto-publish-client';
import {
  loadEventAttemptSets,
  postEdgeShardBatch,
  type QuizFinalizationClient,
  resolveCustomerUserIds,
} from './quiz-edge-auto-publish-queries';

describe('quiz-edge-auto-publish-client', () => {
  it('parses edge materialization status and handles HTTP/network errors', async () => {
    const okFetch = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ materialized: true, nextOffset: 500 }), {
          status: 200,
        })
    );
    expect(
      await getEdgeMaterializationStatus({
        workerUrl: 'https://edge.test',
        coordinatorSecret: 'secret',
        eventId: 'evt-1',
        fetchImpl: okFetch,
      })
    ).toEqual({ ok: true, materialized: true, nextOffset: 500 });

    const errFetch = vi.fn<typeof fetch>(
      async () => new Response('err', { status: 503 })
    );
    expect(
      await getEdgeMaterializationStatus({
        workerUrl: 'https://edge.test',
        coordinatorSecret: 'secret',
        eventId: 'evt-1',
        fetchImpl: errFetch,
      })
    ).toEqual({ ok: false });
  });

  it('posts shard batches and returns false on network failure', async () => {
    const okFetch = vi.fn<typeof fetch>(
      async () => new Response('{"ok":true}', { status: 200 })
    );
    expect(
      await postEdgeShardBatch({
        workerUrl: 'https://edge.test',
        coordinatorSecret: 'secret',
        eventId: 'evt-1',
        payload: { test: true },
        fetchImpl: okFetch,
        timeoutMs: 1_000,
      })
    ).toBe(true);

    const failFetch = vi.fn<typeof fetch>(async () => {
      throw new Error('offline');
    });
    expect(
      await postEdgeShardBatch({
        workerUrl: 'https://edge.test',
        coordinatorSecret: 'secret',
        eventId: 'evt-1',
        payload: {},
        fetchImpl: failFetch,
        timeoutMs: 1_000,
      })
    ).toBe(false);
  });

  it('chunks customer lookups and tracks deleted_at flags', async () => {
    const inCalls: string[][] = [];
    const client = {
      from: () => ({
        select: () => ({
          in: async (_col: string, ids: string[]) => {
            inCalls.push(ids);
            return {
              data: ids.map((id) => ({
                id,
                user_id: `u-${id}`,
                deleted_at: id === 'c-0' ? '2026-12-01T00:00:00Z' : null,
              })),
              error: null,
            };
          },
        }),
      }),
    } as unknown as QuizFinalizationClient;

    const ids = Array.from({ length: 120 }, (_, i) => `c-${i}`);
    const res = await resolveCustomerUserIds(client, ids);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(inCalls).toHaveLength(2);
      expect(res.map.get('c-119')).toBe('u-c-119');
      expect(res.deletedCustomerIds.has('c-0')).toBe(true);
      expect(res.deletedCustomerIds.has('c-1')).toBe(false);
    }
  });

  it('loads award and suppression sets in parallel and fails closed on query error', async () => {
    const client = {
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              range: async () =>
                table === 'quiz_awards'
                  ? { data: [{ attempt_id: 'a-1' }], error: null }
                  : { data: null, error: { message: 'boom' } },
            }),
          }),
        }),
      }),
    } as unknown as QuizFinalizationClient;

    expect(await loadEventAttemptSets(client, 'evt-1')).toEqual({ ok: false });
  });
});
