import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { fetchQuizEventsFromEdge } from './quiz-edge-events';

jest.mock('@/services/quiz-auth-headers', () => ({
  getQuizAuthHeaders: jest.fn(async () => ({
    headers: { Authorization: 'Bearer test-jwt' },
  })),
}));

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

  it('returns null when EXPO_PUBLIC_QUIZ_EDGE_URL or admissionTicket is unset', async () => {
    expect(
      await fetchQuizEventsFromEdge('/api/quiz/events?merchantId=m1')
    ).toBeNull();
    delete process.env.EXPO_PUBLIC_QUIZ_EDGE_URL;
    expect(
      await fetchQuizEventsFromEdge('/api/quiz/events?merchantId=m1', {
        admissionTicket: 'signed-ticket',
      })
    ).toBeNull();
  });

  it('returns stamped events from Cloudflare across paginated pages', async () => {
    const secondEvent = {
      ...VALID_EVENT,
      id: '33333333-3333-4333-8333-333333333333',
      title: 'Evening Quiz',
    };
    const fetchMock = jest
      .fn<typeof fetch>()
      .mockResolvedValueOnce({
        ok: true,
        headers: new Headers({ 'X-Baci-Quiz-Snapshot-Version': '1000' }),
        json: async () => ({
          contractVersion: 2,
          entryMode: 'free-v1',
          events: [VALID_EVENT],
          pagination: { hasMore: true, limit: 50, nextOffset: 50, offset: 0 },
          serverNow: '2026-12-01T09:00:05.000Z',
        }),
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        headers: new Headers({ 'X-Baci-Quiz-Snapshot-Version': '1000' }),
        json: async () => ({
          contractVersion: 2,
          entryMode: 'free-v1',
          events: [secondEvent],
          pagination: {
            hasMore: false,
            limit: 50,
            nextOffset: null,
            offset: 50,
          },
          serverNow: '2026-12-01T09:00:05.000Z',
        }),
      } as unknown as Response);
    global.fetch = fetchMock;

    const events = await fetchQuizEventsFromEdge(
      '/api/quiz/events?merchantId=m1',
      { admissionTicket: 'signed-ticket' }
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(events).toHaveLength(2);
    expect(events?.[0]?.status).toBe('active');
    expect(events?.[1]?.id).toBe(secondEvent.id);
    expect(events?.[0]?.serverNow).toBe('2026-12-01T09:00:05.000Z');
    expect(typeof events?.[0]?.serverNowReceivedAtMs).toBe('number');
  });

  it('returns null when snapshot revision changes mid-pagination', async () => {
    const fetchMock = jest
      .fn<typeof fetch>()
      .mockResolvedValueOnce({
        ok: true,
        headers: new Headers({ 'X-Baci-Quiz-Snapshot-Version': '1000' }),
        json: async () => ({
          contractVersion: 2,
          entryMode: 'free-v1',
          events: [VALID_EVENT],
          pagination: { hasMore: true, limit: 50, nextOffset: 50, offset: 0 },
          serverNow: '2026-12-01T09:00:05.000Z',
        }),
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        headers: new Headers({ 'X-Baci-Quiz-Snapshot-Version': '2000' }),
        json: async () => ({
          contractVersion: 2,
          entryMode: 'free-v1',
          events: [
            { ...VALID_EVENT, id: '33333333-3333-4333-8333-333333333333' },
          ],
          pagination: {
            hasMore: false,
            limit: 50,
            nextOffset: null,
            offset: 50,
          },
          serverNow: '2026-12-01T09:00:06.000Z',
        }),
      } as unknown as Response);
    global.fetch = fetchMock;

    await expect(
      fetchQuizEventsFromEdge('/api/quiz/events?merchantId=m1', {
        admissionTicket: 'signed-ticket',
      })
    ).resolves.toBeNull();
  });

  it('returns null when multi-page response omits snapshot version header', async () => {
    const fetchMock = jest
      .fn<typeof fetch>()
      .mockResolvedValueOnce({
        ok: true,
        headers: new Headers(),
        json: async () => ({
          contractVersion: 2,
          entryMode: 'free-v1',
          events: [VALID_EVENT],
          pagination: { hasMore: true, limit: 50, nextOffset: 50, offset: 0 },
          serverNow: '2026-12-01T09:00:05.000Z',
        }),
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        headers: new Headers({ 'X-Baci-Quiz-Snapshot-Version': '2000' }),
        json: async () => ({
          contractVersion: 2,
          entryMode: 'free-v1',
          events: [
            { ...VALID_EVENT, id: '33333333-3333-4333-8333-333333333333' },
          ],
          pagination: {
            hasMore: false,
            limit: 50,
            nextOffset: null,
            offset: 50,
          },
          serverNow: '2026-12-01T09:00:06.000Z',
        }),
      } as unknown as Response);
    global.fetch = fetchMock;

    await expect(
      fetchQuizEventsFromEdge('/api/quiz/events?merchantId=m1', {
        admissionTicket: 'signed-ticket',
      })
    ).resolves.toBeNull();
  });

  it('returns null when merchant has active invite-gated test events so origin fallback preserves them', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      headers: new Headers({ 'X-Baci-Quiz-Has-Test-Events': '1' }),
      json: async () => ({
        contractVersion: 2,
        entryMode: 'free-v1',
        events: [VALID_EVENT],
        pagination: { hasMore: false, limit: 50, nextOffset: null, offset: 0 },
        serverNow: '2026-12-01T09:00:05.000Z',
      }),
    })) as unknown as typeof fetch;

    await expect(
      fetchQuizEventsFromEdge('/api/quiz/events?merchantId=m1', {
        admissionTicket: 'signed-ticket',
      })
    ).resolves.toBeNull();
  });

  it('returns null on 404 or empty snapshot so origin fallback handles private invites', async () => {
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 404,
      headers: new Headers(),
      json: async () => ({ code: 'QUIZ_SNAPSHOT_NOT_FOUND' }),
    })) as unknown as typeof fetch;

    await expect(
      fetchQuizEventsFromEdge('/api/quiz/events?merchantId=m1', {
        admissionTicket: 'signed-ticket',
      })
    ).resolves.toBeNull();
  });
});
