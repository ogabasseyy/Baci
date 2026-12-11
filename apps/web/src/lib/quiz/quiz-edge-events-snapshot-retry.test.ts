import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, expect, it, vi } from 'vitest';
import type { Database } from '@/types/supabase';
import { syncActiveEdgeQuizEventSnapshots } from './quiz-edge-events-snapshot';
import { refreshMaterializedEventPrivacy } from './quiz-edge-privacy-refresh';

vi.mock('./quiz-edge-privacy-refresh', () => ({
  refreshMaterializedEventPrivacy: vi.fn().mockResolvedValue(true),
}));

const now = Date.parse('2026-12-05T14:00:00Z');
const rows = [
  { id: 'first', merchant_id: 'one', status: 'completed' },
  { id: 'second', merchant_id: 'two', status: 'active' },
].map((row) => ({
  ...row,
  updated_at: '2026-12-05T13:50:00Z',
  ends_at: '2026-12-05T14:05:00Z',
}));

function mockClient() {
  return {
    from: (table: string) => ({
      select: (columns: string) => {
        let resuming = false;
        const query = {
          abortSignal: () => query,
          eq: () => query,
          in: () => query,
          gte: () => query,
          order: () => query,
          or: () => {
            resuming = true;
            return query;
          },
          limit: async () => ({
            data: columns.startsWith('id, merchant_id')
              ? resuming
                ? rows.slice(1)
                : rows
              : [],
            error: null,
          }),
          maybeSingle: async () => ({
            data: table === 'merchants' ? { slug: 'store' } : null,
            error: null,
          }),
        };
        return query;
      },
    }),
  } as unknown as SupabaseClient<Database>;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.mocked(refreshMaterializedEventPrivacy).mockClear();
});

it.each([
  200, 500, 503,
])('preserves later merchant privacy and the proper retry state across pages after a %i snapshot', async (firstStatus) => {
  vi.stubEnv('QUIZ_EDGE_WORKER_URL', 'https://quiz-edge.example');
  vi.stubEnv('QUIZ_INTERNAL_COORDINATOR_SECRET', 'synthetic-test-key');
  using clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  let cursor: string | null = null;
  const published: string[] = [];
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    if (String(input).includes('/sync-cursor')) {
      if (init?.method === 'GET') return Response.json({ cursor });
      cursor = JSON.parse(String(init?.body)).cursor;
      return Response.json({ applied: true });
    }
    const { merchantId } = JSON.parse(String(init?.body));
    published.push(merchantId);
    if (published.length === 1) {
      clock.mockReturnValue(now + 1_000);
      return Response.json(
        { code: 'QUIZ_SNAPSHOT_MIRROR_FAILED' },
        { status: firstStatus }
      );
    }
    return Response.json({ ok: true });
  });
  const client = mockClient();
  const run = (deadlineMs: number) =>
    syncActiveEdgeQuizEventSnapshots(client, {
      deadlineMs,
      fetchImpl,
      nowMs: now,
    });

  expect((await run(now + 1_000)).pending).toBe(true);
  expect(published).toEqual(['one']);
  expect(cursor).toMatch(firstStatus === 200 ? /\|first$/ : /^retry:[\w-]+$/);

  const resumed = await run(now + 5_000);
  expect(published).toEqual(['one', 'two']);
  expect(refreshMaterializedEventPrivacy).toHaveBeenCalledWith(
    expect.objectContaining({ eventId: 'second' })
  );
  if (firstStatus === 200) {
    expect(resumed.pending).toBeUndefined();
    expect(cursor).toBeNull();
  } else {
    expect(resumed.pending).toBe(true);
    expect(cursor).toBe('retry:');
    expect((await run(now + 5_000)).pending).toBeUndefined();
    expect(cursor).toBeNull();
    expect(published).toEqual(['one', 'two', 'one', 'two']);
  }
});

it('limits a stuck Worker snapshot so a later merchant gets privacy work', async () => {
  vi.stubEnv('QUIZ_EDGE_WORKER_URL', 'https://quiz-edge.example');
  vi.stubEnv('QUIZ_INTERNAL_COORDINATOR_SECRET', 'synthetic-test-key');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const finished = vi.fn();
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    if (String(input).includes('/sync-cursor')) {
      return Response.json({ cursor: null, applied: true });
    }
    const { merchantId } = JSON.parse(String(init?.body));
    if (merchantId === 'one') {
      return new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(init.signal?.reason)
        );
      });
    }
    return Response.json({ ok: true });
  });
  const run = syncActiveEdgeQuizEventSnapshots(mockClient(), {
    deadlineMs: Date.now() + 2_500,
    fetchImpl,
    nowMs: now,
  }).then(finished);

  await vi.advanceTimersByTimeAsync(1_000);
  expect(finished).toHaveBeenCalledWith({ merchantsSynced: 1, pending: true });
  expect(refreshMaterializedEventPrivacy).toHaveBeenCalledWith(
    expect.objectContaining({ eventId: 'second' })
  );
  await run;
});
