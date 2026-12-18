import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import {
  requestQuizEdgeAttestationNonce,
  runWithEdgeAttestationRetry,
} from './quiz-edge-events';

jest.mock('expo/fetch', () => ({
  fetch: (...args: Parameters<typeof fetch>) => global.fetch(...args),
}));

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: jest.fn(async () => ({
        data: {
          session: { access_token: 'supabase-jwt-123', user: { id: 'user-1' } },
        },
      })),
    },
  },
}));

const EVENT_ID = '22222222-2222-4222-8222-222222222222';

describe('quiz-edge-events attestation challenge', () => {
  const originalFetch = global.fetch;
  const originalWorker = process.env.EXPO_PUBLIC_QUIZ_EDGE_URL;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.EXPO_PUBLIC_QUIZ_EDGE_URL =
      'https://quiz-edge.example.workers.dev';
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalWorker === undefined)
      delete process.env.EXPO_PUBLIC_QUIZ_EDGE_URL;
    else process.env.EXPO_PUBLIC_QUIZ_EDGE_URL = originalWorker;
  });

  it('requests an attestation nonce and retries once on QUIZ_ATTESTATION_REQUIRED 401', async () => {
    global.fetch = jest.fn<typeof fetch>().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ nonce: 'bqc1.payload.sig', expiresAtMs: 999999 }),
    } as unknown as Response);

    const nonce = await requestQuizEdgeAttestationNonce(
      'https://quiz-edge.example.workers.dev',
      EVENT_ID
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
      EVENT_ID,
      run
    );
    expect(result).toBe('started-ok');
    expect(run).toHaveBeenNthCalledWith(1);
    expect(run).toHaveBeenNthCalledWith(2, {
      'X-Baci-Quiz-Attestation-Nonce': 'bqc1.payload.sig',
    });
  });

  it('does not send a bearer token without a matching independent Worker pin', async () => {
    const request = jest.fn<typeof fetch>();
    global.fetch = request;
    await expect(
      requestQuizEdgeAttestationNonce('https://untrusted.example', EVENT_ID)
    ).resolves.toBeNull();
    delete process.env.EXPO_PUBLIC_QUIZ_EDGE_URL;
    await expect(
      requestQuizEdgeAttestationNonce(
        'https://quiz-edge.example.workers.dev',
        EVENT_ID
      )
    ).resolves.toBeNull();
    expect(request).not.toHaveBeenCalled();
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
        EVENT_ID,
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
        EVENT_ID,
        runOther
      )
    ).rejects.toBe(otherErr);
    expect(runOther).toHaveBeenCalledTimes(1);
  });
});
