import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resetPublishedEdgeEventsForTests } from './quiz-edge-auto-publish';
import { createMockQuizAutoPublishSupabase } from './quiz-edge-auto-publish.test-helpers';
import { resetQuizEdgeSweepStateForTests } from './quiz-edge-sweep-runner';
import {
  resetQuizEdgePublisher,
  runQuizEdgePublisher,
} from './run-quiz-edge-publisher';

const origin = 'https://baci-quiz-room-prototype.ogabassey-ai.workers.dev';
const key = 'b'.repeat(64);
const { priority, warn } = vi.hoisted(() => ({
  priority: vi.fn(),
  warn: vi.fn(),
}));
vi.mock('./quiz-edge-work-priority', () => ({
  readQuizEdgeWorkPriority: priority,
}));
vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn, error: vi.fn() },
}));
beforeEach(() => {
  resetQuizEdgePublisher();
  resetPublishedEdgeEventsForTests();
  resetQuizEdgeSweepStateForTests();
  vi.resetAllMocks();
  vi.stubEnv('QUIZ_EDGE_WORKER_URL', origin);
  vi.stubEnv('QUIZ_EDGE_PUBLICATION_SECRET', key);
  vi.stubEnv('QUIZ_INTERNAL_COORDINATOR_SECRET', undefined);
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://usebaci.com');
  vi.stubEnv('CRON_SECRET', 'unused');
  priority.mockResolvedValue({ kind: 'retained' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function retainedClient() {
  const db = createMockQuizAutoPublishSupabase({
    events: [
      {
        id: 'evt-4',
        merchant_id: 'merch-1',
        mode: 'live',
        status: 'completed',
        finalization_state: 'awarded',
        ends_at: new Date(Date.now() - 3600000).toISOString(),
        question_count: 10,
      },
    ],
    results: [],
    customers: [
      { id: 'deleted', user_id: 'gone', deleted_at: new Date().toISOString() },
    ],
    awards: [],
    suppressions: [{ attempt_id: 'suppressed' }],
  });
  const from = db.from.bind(db);
  return Object.assign(db, {
    from: (table: string) => {
      if (table === 'merchants') {
        const q = {
          select: () => q,
          eq: () => q,
          abortSignal: () => q,
          maybeSingle: async () => ({ data: { slug: 'store' }, error: null }),
        };
        return q;
      }
      const q = from(table as 'quiz_events');
      if (table === 'quiz_events') Object.assign(q, { abortSignal: () => q });
      return q;
    },
  });
}
it('publishes the schedule, reads both cursors and propagates deletions and suppressions using only Cloudflare', async () => {
  const network = vi.fn<typeof fetch>(async (url, init) => {
    if (String(url).includes('/sync-cursor'))
      return Response.json({ cursor: null });
    if (String(url).includes('/materialize-shards'))
      return Response.json({ materialized: true });
    if (String(url).includes('/events-snapshot'))
      return Response.json({
        applied: true,
        sourceUpdatedAtMs: JSON.parse(String(init?.body)).sourceUpdatedAtMs,
      });
    return Response.json({ ok: true });
  });
  vi.stubGlobal('fetch', network);
  await runQuizEdgePublisher(retainedClient(), true, undefined, true);
  const paths = network.mock.calls.map(([url, options]) => {
    const target = new URL(String(url));
    expect(target.origin).toBe(origin);
    expect(options?.redirect).toBe('error');
    expect(new Headers(options?.headers).get('Authorization')).toBe(
      `Bearer ${key}`
    );
    return target.pathname + target.search;
  });
  expect(paths).toEqual(
    expect.arrayContaining([
      '/api/quiz/admin/sync-cursor?key=auto_publish',
      '/api/quiz/admin/sync-cursor?key=events_snapshot',
      '/api/quiz/admin/events-snapshot',
      '/api/quiz/admin/materialize-shards?eventId=evt-4',
    ])
  );
  const privacy = network.mock.calls
    .filter(([url]) => String(url).endsWith('/privacy-state'))
    .map(([, init]) => JSON.parse(String(init?.body)));
  expect(privacy).toContainEqual(
    expect.objectContaining({ deletedCustomerIds: ['deleted'] })
  );
  expect(privacy).toContainEqual(
    expect.objectContaining({ suppressedAttemptIds: ['suppressed'] })
  );
});
it('backs off denied requests without a Web retry or logging credentials', async () => {
  using clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const network = vi.fn<typeof fetch>(
    async () => new Response(null, { status: 403 })
  );
  vi.stubGlobal('fetch', network);
  await runQuizEdgePublisher(retainedClient(), true);
  expect(network).toHaveBeenCalledTimes(2);
  clock.mockReturnValue(59000);
  await runQuizEdgePublisher(retainedClient(), true);
  expect(network).toHaveBeenCalledTimes(2);
  expect(warn).toHaveBeenCalledOnce();
  expect(JSON.stringify(warn.mock.calls)).not.toContain(key);
  clock.mockReturnValue(60000);
  await runQuizEdgePublisher(retainedClient(), false);
  expect(network).toHaveBeenCalledTimes(4);
});

it('waits for Worker Retry-After even when a new mutation arrives', async () => {
  using clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const network = vi.fn<typeof fetch>(
    async () =>
      new Response(null, { status: 429, headers: { 'retry-after': '12' } })
  );
  vi.stubGlobal('fetch', network);
  await runQuizEdgePublisher(retainedClient(), true);
  clock.mockReturnValue(11_999);
  await runQuizEdgePublisher(retainedClient(), true);
  expect(network).toHaveBeenCalledTimes(2);
  clock.mockReturnValue(12_000);
  await runQuizEdgePublisher(retainedClient(), false);
  expect(network).toHaveBeenCalledTimes(4);
});
