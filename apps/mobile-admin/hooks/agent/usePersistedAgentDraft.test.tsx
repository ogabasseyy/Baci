import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { apiClientMock, uuidCounter } = vi.hoisted(() => ({
  apiClientMock: vi.fn(),
  uuidCounter: { value: 0 },
}));

vi.mock('@/lib/api-client', () => {
  class NetworkError extends Error {
    statusCode?: number;
    data?: unknown;
    constructor(
      message: string,
      opts?: { statusCode?: number; data?: unknown }
    ) {
      super(message);
      this.statusCode = opts?.statusCode;
      this.data = opts?.data;
    }
  }
  return { apiClient: apiClientMock, NetworkError };
});

vi.mock('expo-crypto', () => ({
  randomUUID: () => {
    uuidCounter.value += 1;
    return `00000000-0000-4000-8000-00000000000${uuidCounter.value}`;
  },
}));

import { clearPersistedAgentDrafts } from '@/lib/agent-draft-storage';
import { usePersistedAgentDraft } from './usePersistedAgentDraft';

describe('usePersistedAgentDraft', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    uuidCounter.value = 0;
    clearPersistedAgentDrafts();
  });

  it('replays frozen payload and idempotencyKey across ambiguous failures and remounts', async () => {
    apiClientMock
      .mockRejectedValueOnce(new Error('Network timeout'))
      .mockResolvedValueOnce({ id: 'ord-1' });

    const first = renderHook(() =>
      usePersistedAgentDraft<{ id: string }>({
        merchantId: 'm-1',
        draftKey: 'tool-1',
        endpoint: '/api/test',
      })
    );

    await act(async () => {
      await first.result.current.submit(
        (key) => ({ idempotencyKey: key, name: 'Original' }),
        'Failed'
      );
    });
    expect(first.result.current.phase).toBe('error');
    first.unmount();

    const second = renderHook(() =>
      usePersistedAgentDraft<{ id: string }>({
        merchantId: 'm-1',
        draftKey: 'tool-1',
        endpoint: '/api/test',
      })
    );

    await act(async () => {
      await second.result.current.submit(
        (key) => ({ idempotencyKey: key, name: 'ShouldNotReplace' }),
        'Failed'
      );
    });

    expect(second.result.current.phase).toBe('created');
    expect(apiClientMock.mock.calls[1]?.[1]?.body).toBe(
      apiClientMock.mock.calls[0]?.[1]?.body
    );
  });

  it('resets frozen payload and rotates idempotencyKey after a definitive 400 validation error', async () => {
    const { NetworkError } = await import('@/lib/api-client');
    apiClientMock
      .mockRejectedValueOnce(
        new NetworkError('Name too long', { statusCode: 400 })
      )
      .mockResolvedValueOnce({ id: 'prod-1' });

    const { result } = renderHook(() =>
      usePersistedAgentDraft<{ id: string }>({
        merchantId: 'm-1',
        draftKey: 'tool-2',
        endpoint: '/api/test',
      })
    );

    await act(async () => {
      await result.current.submit(
        (key) => ({ idempotencyKey: key, name: 'TooLongName' }),
        'Failed'
      );
    });
    expect(result.current.phase).toBe('error');

    await act(async () => {
      await result.current.submit(
        (key) => ({ idempotencyKey: key, name: 'ValidName' }),
        'Failed'
      );
    });

    const firstPayload = JSON.parse(
      apiClientMock.mock.calls[0]?.[1]?.body as string
    );
    const secondPayload = JSON.parse(
      apiClientMock.mock.calls[1]?.[1]?.body as string
    );
    expect(firstPayload.name).toBe('TooLongName');
    expect(secondPayload.name).toBe('ValidName');
    expect(secondPayload.idempotencyKey).not.toBe(firstPayload.idempotencyKey);
    expect(result.current.phase).toBe('created');
  });

  it('unfreezes and rotates idempotencyKey after a confirmed 23505 uniqueness 409 but stays frozen on idempotency conflicts', async () => {
    const { NetworkError } = await import('@/lib/api-client');
    apiClientMock
      .mockRejectedValueOnce(
        new NetworkError('Duplicate SKU', {
          statusCode: 409,
          data: { code: '23505' },
        })
      )
      .mockRejectedValueOnce(
        new NetworkError('Idempotency key conflict', {
          statusCode: 409,
          data: { code: 'IDEMPOTENCY_KEY_CONFLICT' },
        })
      );

    const { result } = renderHook(() =>
      usePersistedAgentDraft<{ id: string }>({
        merchantId: 'm-1',
        draftKey: 'tool-3',
        endpoint: '/api/test',
      })
    );

    await act(async () => {
      await result.current.submit(
        (key) => ({ idempotencyKey: key, sku: 'DUP-1' }),
        'Failed'
      );
    });
    expect(result.current.hasFrozenSubmission).toBe(false);

    await act(async () => {
      await result.current.submit(
        (key) => ({ idempotencyKey: key, sku: 'UNIQUE-2' }),
        'Failed'
      );
    });
    expect(result.current.hasFrozenSubmission).toBe(true);
  });

  it('preserves frozen payload and idempotencyKey when a retry receives 401 or 403', async () => {
    const { NetworkError } = await import('@/lib/api-client');
    apiClientMock
      .mockRejectedValueOnce(new Error('Response lost'))
      .mockRejectedValueOnce(
        new NetworkError('Session expired', { statusCode: 401 })
      )
      .mockRejectedValueOnce(new NetworkError('Forbidden', { statusCode: 403 }))
      .mockResolvedValueOnce({ id: 'ord-recovered' });

    const { result } = renderHook(() =>
      usePersistedAgentDraft<{ id: string }>({
        merchantId: 'm-1',
        draftKey: 'tool-4',
        endpoint: '/api/test',
      })
    );

    await act(async () => {
      await result.current.submit(
        (key) => ({ idempotencyKey: key, customer: 'Ada' }),
        'Failed'
      );
    });
    expect(result.current.hasFrozenSubmission).toBe(true);

    await act(async () => {
      await result.current.submit(
        (key) => ({ idempotencyKey: key, customer: 'Different' }),
        'Failed'
      );
    });
    expect(result.current.hasFrozenSubmission).toBe(true);

    await act(async () => {
      await result.current.submit(
        (key) => ({ idempotencyKey: key, customer: 'Different2' }),
        'Failed'
      );
    });
    expect(result.current.hasFrozenSubmission).toBe(true);

    await act(async () => {
      await result.current.submit(
        (key) => ({ idempotencyKey: key, customer: 'Different3' }),
        'Failed'
      );
    });
    expect(result.current.phase).toBe('created');
    expect(apiClientMock.mock.calls[3]?.[1]?.body).toBe(
      apiClientMock.mock.calls[0]?.[1]?.body
    );
  });
});
