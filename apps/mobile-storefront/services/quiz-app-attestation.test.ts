import { requestQuizV2 } from '@/services/quiz-request';
import {
  getEdgeQuizAttestationHeaders,
  getQuizAttestationHeaders,
  QUIZ_APP_CHECK_HEADER,
  QUIZ_ATTESTATION_NONCE_HEADER,
  registerQuizAttestationTokenProvider,
} from './quiz-app-attestation';

jest.mock('@/services/quiz-request', () => ({
  QUIZ_EDGE_READ_TIMEOUT_MS: 2_500,
  requestQuizV2: jest.fn(),
}));

const mockRequest = requestQuizV2 as jest.Mock;
const VALID_NONCE = 'n'.repeat(43);

describe('getQuizAttestationHeaders', () => {
  beforeEach(() => {
    mockRequest.mockReset();
    registerQuizAttestationTokenProvider(null);
  });

  it('fetches a challenge then a fresh token and returns both headers', async () => {
    mockRequest.mockResolvedValue({ expiresAt: 'x', nonce: VALID_NONCE });
    const provider = jest.fn().mockResolvedValue('tok');
    const headers = await getQuizAttestationHeaders('e1', {}, provider);
    expect(headers).toEqual({
      [QUIZ_APP_CHECK_HEADER]: 'tok',
      [QUIZ_ATTESTATION_NONCE_HEADER]: VALID_NONCE,
    });
    expect(mockRequest.mock.invocationCallOrder[0]).toBeLessThan(
      provider.mock.invocationCallOrder[0]
    );
  });

  it('returns null when the device cannot mint a token', async () => {
    mockRequest.mockResolvedValue({ expiresAt: 'x', nonce: VALID_NONCE });
    expect(
      await getQuizAttestationHeaders('e1', {}, async () => null)
    ).toBeNull();
  });

  it('returns null instead of throwing when the challenge fails', async () => {
    mockRequest.mockRejectedValue(new Error('offline'));
    const provider = jest.fn();
    expect(await getQuizAttestationHeaders('e1', {}, provider)).toBeNull();
    expect(provider).not.toHaveBeenCalled();
  });

  it('does not request a challenge when no provider is registered', async () => {
    expect(await getQuizAttestationHeaders('e1', {})).toBeNull();
    expect(mockRequest).not.toHaveBeenCalled();
  });
});

describe('getEdgeQuizAttestationHeaders', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    registerQuizAttestationTokenProvider(null);
    global.fetch = jest.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.useRealTimers();
  });

  const VALID_EDGE_NONCE = [
    'bqc1',
    Buffer.from(
      JSON.stringify({
        userId: 'user-1',
        eventId: '11111111-1111-4111-8111-111111111111',
      })
    ).toString('base64url'),
    'abcdef0123456789_-ABCDEF0123456789_-abcdef0',
  ].join('.');

  it('fetches a signed bqc1 edge challenge then mints a fresh token and returns both headers', async () => {
    const mockFetch = global.fetch as jest.Mock;
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        expiresAt: '2026-12-01T18:05:00.000Z',
        nonce: VALID_EDGE_NONCE,
      }),
    });
    const provider = jest.fn().mockResolvedValue('edge-appcheck-tok');

    const headers = await getEdgeQuizAttestationHeaders(
      'https://quiz-edge.ogabassey.com/',
      'supa-jwt',
      '11111111-1111-4111-8111-111111111111',
      provider
    );

    expect(headers).toEqual({
      [QUIZ_APP_CHECK_HEADER]: 'edge-appcheck-tok',
      [QUIZ_ATTESTATION_NONCE_HEADER]: VALID_EDGE_NONCE,
    });
    expect(mockFetch).toHaveBeenCalledWith(
      'https://quiz-edge.ogabassey.com/api/quiz/attestation/challenge',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer supa-jwt',
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({
          eventId: '11111111-1111-4111-8111-111111111111',
        }),
      })
    );
    expect(mockFetch.mock.invocationCallOrder[0]).toBeLessThan(
      provider.mock.invocationCallOrder[0]
    );
  });

  it('skips network when no default token provider is registered', async () => {
    const res = await getEdgeQuizAttestationHeaders(
      'https://quiz-edge.ogabassey.com',
      'supa-jwt',
      '11111111-1111-4111-8111-111111111111'
    );
    expect(res).toBeNull();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('returns null without calling provider when edge challenge returns non-OK', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({ error: 'unavailable' }),
    });
    const provider = jest.fn();

    const res = await getEdgeQuizAttestationHeaders(
      'https://quiz-edge.ogabassey.com',
      'supa-jwt',
      '11111111-1111-4111-8111-111111111111',
      provider
    );

    expect(res).toBeNull();
    expect(provider).not.toHaveBeenCalled();
  });

  it('returns null without calling provider on malformed challenge JSON', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => ({ unexpected: true }),
    });
    const provider = jest.fn();

    const res = await getEdgeQuizAttestationHeaders(
      'https://quiz-edge.ogabassey.com',
      'supa-jwt',
      '11111111-1111-4111-8111-111111111111',
      provider
    );

    expect(res).toBeNull();
    expect(provider).not.toHaveBeenCalled();
  });

  it('aborts and returns null when edge challenge fetch times out', async () => {
    let observedSignal: AbortSignal | undefined;
    (global.fetch as jest.Mock).mockImplementation(
      (_url: string, init?: { signal?: AbortSignal }) => {
        observedSignal = init?.signal;
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new Error('Aborted'));
          });
        });
      }
    );
    const provider = jest.fn();

    const res = await getEdgeQuizAttestationHeaders(
      'https://quiz-edge.ogabassey.com',
      'supa-jwt',
      '11111111-1111-4111-8111-111111111111',
      provider,
      20
    );

    expect(res).toBeNull();
    expect(observedSignal?.aborted).toBe(true);
    expect(provider).not.toHaveBeenCalled();
  });

  it('returns null when tokenProvider exceeds the remaining shared deadline', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => ({
        expiresAt: '2026-12-01T18:05:00.000Z',
        nonce: VALID_NONCE,
      }),
    });
    const neverSettlingProvider = () => new Promise<string | null>(() => {});

    const res = await getEdgeQuizAttestationHeaders(
      'https://quiz-edge.ogabassey.com',
      'supa-jwt',
      '11111111-1111-4111-8111-111111111111',
      neverSettlingProvider,
      25
    );

    expect(res).toBeNull();
  });

  it('returns null when tokenProvider resolves to null', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => ({
        expiresAt: '2026-12-01T18:05:00.000Z',
        nonce: VALID_NONCE,
      }),
    });

    const res = await getEdgeQuizAttestationHeaders(
      'https://quiz-edge.ogabassey.com',
      'supa-jwt',
      '11111111-1111-4111-8111-111111111111',
      async () => null
    );

    expect(res).toBeNull();
  });
});
