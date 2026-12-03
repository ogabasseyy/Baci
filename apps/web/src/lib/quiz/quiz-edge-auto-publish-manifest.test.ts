import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  resetPublishedEdgeEventsForTests,
  syncFinalizedEdgeQuizShards,
} from './quiz-edge-auto-publish';
import { createMockQuizAutoPublishSupabase } from './quiz-edge-auto-publish.test-helpers';

beforeEach(() => {
  vi.stubEnv('QUIZ_EDGE_WORKER_URL', 'https://quiz-edge.example.com');
  vi.stubEnv('QUIZ_INTERNAL_COORDINATOR_SECRET', 'secret-123');
  resetPublishedEdgeEventsForTests();
});
afterEach(() => vi.unstubAllEnvs());

it.each([
  false,
  true,
])('reserves archive publication for the Worker and refreshes privacy when materialized (%s)', async (materialized) => {
  const client = createMockQuizAutoPublishSupabase({
    events: [
      {
        id: 'archive-event',
        merchant_id: 'merchant',
        mode: 'live',
        status: 'completed',
        finalization_state: 'awarded',
        admission_settlement_version: 'v2_edge_manifest',
        ends_at: '2026-12-01T09:15:00.000Z',
        edge_persisted_close_at: '2026-12-01T09:16:00.000Z',
        results_published_at: '2026-12-01T09:16:00.000Z',
        question_count: 1,
        compliance_verified: true,
        regulatory_basis: 'free_skill_competition',
        regulatory_jurisdiction: 'Nigeria',
        regulatory_evidence_ref: 'reference-1',
        rules_version: 'live-v1',
      },
    ],
    results: [],
    customers: [],
    awards: [],
    suppressions: [{ attempt_id: 'suppressed-canonical' }],
    manifestSuppressions: [{ attempt_id: 'suppressed-nonwinner' }],
  });
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'GET' && url.includes('/sync-cursor'))
      return Response.json({ cursor: null });
    if (init?.method === 'GET' && url.includes('/materialize-shards'))
      return Response.json({ materialized });
    return Response.json({ ok: true });
  });
  expect(
    await syncFinalizedEdgeQuizShards(client, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      nowMs: Date.parse('2026-12-08T09:15:30.000Z'),
    })
  ).toEqual({ eventsPublished: 0, eventsFailed: 0 });
  expect(
    fetchMock.mock.calls.some(
      ([url, init]) =>
        url.includes('/materialize-shards') && init?.method === 'POST'
    )
  ).toBe(false);
  const privacy = fetchMock.mock.calls.find(
    ([url, init]) => url.includes('/privacy-state') && init?.method === 'POST'
  );
  if (materialized) {
    expect(JSON.parse(String(privacy?.[1]?.body))).toMatchObject({
      suppressedAttemptIds: ['suppressed-canonical', 'suppressed-nonwinner'],
      retentionExpiresAtMs: Date.parse('2026-12-08T09:16:00.000Z'),
    });
  } else expect(privacy).toBeUndefined();
});
