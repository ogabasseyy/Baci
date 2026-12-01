import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import {
  fetchQuizEventsFromEdge,
  requestQuizEdgeAttestationNonce,
  runWithEdgeAttestationRetry,
} from './quiz-edge-events';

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

  it('returns null when EXPO_PUBLIC_QUIZ_EDGE_URL is unset', async () => {
    delete process.env.EXPO_PUBLIC_QUIZ_EDGE_URL;
    const result = await fetchQuizEventsFromEdge(
      '/api/quiz/events?merchantId=m1'
    );
    expect(result).toBeNull();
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
      '/api/quiz/events?merchantId=m1'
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
      fetchQuizEventsFromEdge('/api/quiz/events?merchantId=m1')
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
      fetchQuizEventsFromEdge('/api/quiz/events?merchantId=m1')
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
      fetchQuizEventsFromEdge('/api/quiz/events?merchantId=m1')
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
      fetchQuizEventsFromEdge('/api/quiz/events?merchantId=m1')
    ).resolves.toBeNull();
  });

  it('requests an attestation nonce and retries once on QUIZ_ATTESTATION_REQUIRED 401', async () => {
    const fetchMock = jest.fn<typeof fetch>().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ nonce: 'bqc1.payload.sig', expiresAtMs: 999999 }),
    } as unknown as Response);
    global.fetch = fetchMock;

    const nonce = await requestQuizEdgeAttestationNonce(
      'https://quiz-edge.example.workers.dev',
      VALID_EVENT.id
    );
    expect(nonce).toBe('bqc1.payload.sig');

    const run = jest
      .fn<(headers?: Record<string, string>) => Promise<string>>()
      .mockRejectedValueOnce(
        Object.assign(new Error('Attestation required'), {
          status: 401,
          code: 'QUIZ_ATTESTATION_REQUIRED',
        })
      )
      .mockResolvedValueOnce('started-ok');

    const result = await runWithEdgeAttestationRetry(
      'https://quiz-edge.example.workers.dev',
      VALID_EVENT.id,
      run
    );
    expect(result).toBe('started-ok');
    expect(run).toHaveBeenNthCalledWith(1);
    expect(run).toHaveBeenNthCalledWith(2, {
      'X-Baci-Quiz-Attestation-Nonce': 'bqc1.payload.sig',
    });
  });

  it('rethrows original error when attestation challenge fails or error is unrelated', async () => {
    global.fetch = jest.fn<typeof fetch>().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({}),
    } as unknown as Response);

    const attestationErr = Object.assign(new Error('Attestation required'), {
      status: 401,
      code: 'QUIZ_ATTESTATION_REQUIRED',
    });
    await expect(
      runWithEdgeAttestationRetry(
        'https://quiz-edge.example.workers.dev',
        VALID_EVENT.id,
        async () => {
          throw attestationErr;
        }
      )
    ).rejects.toBe(attestationErr);

    const otherErr = Object.assign(new Error('Forbidden'), {
      status: 403,
      code: 'QUIZ_FORBIDDEN',
    });
    const runOther = jest
      .fn<() => Promise<string>>()
      .mockRejectedValue(otherErr);
    await expect(
      runWithEdgeAttestationRetry(
        'https://quiz-edge.example.workers.dev',
        VALID_EVENT.id,
        runOther
      )
    ).rejects.toBe(otherErr);
    expect(runOther).toHaveBeenCalledTimes(1);
  });
});
