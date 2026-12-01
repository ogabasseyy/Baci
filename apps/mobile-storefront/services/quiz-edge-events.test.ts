import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { fetchQuizEventsFromEdge } from './quiz-edge-events';

const VALID_EVENT = {
  backendMode: 'edge_rooms',
  contractVersion: 2,
  endsAt: '2026-12-01T09:04:00.000Z',
  id: '11111111-1111-4111-8111-111111111111',
  liveWindowSeconds: 240,
  maxAttempts: 1,
  maximumPlaySeconds: 150,
  mode: 'live',
  prizeName: 'iPhone 16 Pro',
  prizeProduct: {
    condition: 'new',
    id: '22222222-2222-4222-8222-222222222222',
    imageUrl: null,
    name: 'iPhone 16 Pro',
    variantId: null,
  },
  questionCount: 10,
  resultsPublishedAt: null,
  rulesVersion: 'v2',
  startsAt: '2026-12-01T09:00:00.000Z',
  status: 'active',
  timePerQuestionSeconds: 15,
  timeZone: 'Africa/Lagos',
  title: 'Daily Phone Quiz',
};

describe('fetchQuizEventsFromEdge', () => {
  const originalEnv = process.env.EXPO_PUBLIC_QUIZ_EDGE_URL;
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env.EXPO_PUBLIC_QUIZ_EDGE_URL =
      'https://quiz-edge.example.workers.dev';
  });

  afterEach(() => {
    process.env.EXPO_PUBLIC_QUIZ_EDGE_URL = originalEnv;
    global.fetch = originalFetch;
  });

  it('returns null when EXPO_PUBLIC_QUIZ_EDGE_URL is unset', async () => {
    delete process.env.EXPO_PUBLIC_QUIZ_EDGE_URL;
    const result = await fetchQuizEventsFromEdge(
      '/api/quiz/events?merchantId=m1'
    );
    expect(result).toBeNull();
  });

  it('returns stamped events from Cloudflare when snapshot is available', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        contractVersion: 2,
        entryMode: 'free-v1',
        events: [VALID_EVENT],
        pagination: { hasMore: false, limit: 50, nextOffset: null, offset: 0 },
        serverNow: '2026-12-01T09:00:05.000Z',
      }),
    })) as unknown as typeof fetch;

    const events = await fetchQuizEventsFromEdge(
      '/api/quiz/events?merchantId=m1'
    );
    expect(events).toHaveLength(1);
    expect(events?.[0]?.status).toBe('active');
    expect(events?.[0]?.serverNow).toBe('2026-12-01T09:00:05.000Z');
    expect(typeof events?.[0]?.serverNowReceivedAtMs).toBe('number');
  });

  it('returns null on 404 or empty snapshot so origin fallback handles private invites', async () => {
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 404,
      json: async () => ({ code: 'QUIZ_SNAPSHOT_NOT_FOUND' }),
    })) as unknown as typeof fetch;

    await expect(
      fetchQuizEventsFromEdge('/api/quiz/events?merchantId=m1')
    ).resolves.toBeNull();
  });
});
