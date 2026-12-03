import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  alert: vi.fn(),
  getSession: vi.fn(),
}));

vi.mock('react-native', () => ({
  Alert: { alert: mocks.alert },
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: mocks.getSession,
    },
  },
}));

import { fetchRefreshedVerificationRecords } from './domain-connect-api';

describe('fetchRefreshedVerificationRecords', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
    mocks.getSession.mockResolvedValue({
      data: { session: { access_token: 'tok-123' } },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('returns refreshed CNAME and TXT verification records with bearer auth', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({
        verificationRecords: [
          {
            type: 'CNAME',
            name: 'shop.example.com',
            value: 'customers.usebaci.com',
          },
          {
            type: 'TXT',
            name: '_cf-custom-hostname.shop.example.com',
            value: 'cf-token-1',
          },
        ],
      }),
    });

    const records = await fetchRefreshedVerificationRecords('shop.example.com');

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/domains/shop.example.com/verification'),
      expect.objectContaining({
        method: 'GET',
        headers: { Authorization: 'Bearer tok-123' },
      })
    );
    expect(records).toEqual([
      {
        type: 'CNAME',
        name: 'shop.example.com',
        value: 'customers.usebaci.com',
      },
      {
        type: 'TXT',
        name: '_cf-custom-hostname.shop.example.com',
        value: 'cf-token-1',
      },
    ]);
  });

  it('rejects when there is no authenticated session or the API returns 401', async () => {
    mocks.getSession.mockResolvedValueOnce({ data: { session: null } });
    await expect(
      fetchRefreshedVerificationRecords('shop.example.com')
    ).rejects.toThrow('Not authenticated');
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 401,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ error: 'Unauthorized' }),
      text: async () => '',
    });
    await expect(
      fetchRefreshedVerificationRecords('shop.example.com')
    ).rejects.toThrow('Unauthorized');
  });

  it('rejects when the response contains malformed or empty verification records', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({
        verificationRecords: [{ type: 'TXT', name: 'missing-value' }],
      }),
    });

    await expect(
      fetchRefreshedVerificationRecords('shop.example.com')
    ).rejects.toThrow('No DNS verification records returned yet.');
  });

  it('aborts the request on timeout and clears the timer on settlement', async () => {
    vi.useFakeTimers();
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    let capturedSignal: AbortSignal | undefined;

    fetchMock.mockImplementationOnce(
      (_url: string, init?: { signal?: AbortSignal }) => {
        capturedSignal = init?.signal;
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      }
    );

    const pending = fetchRefreshedVerificationRecords('shop.example.com');
    const assertion = expect(pending).rejects.toThrow('Aborted');
    await vi.advanceTimersByTimeAsync(30_000);
    await assertion;

    expect(capturedSignal?.aborted).toBe(true);
    expect(clearTimeoutSpy).toHaveBeenCalled();
  });
});
