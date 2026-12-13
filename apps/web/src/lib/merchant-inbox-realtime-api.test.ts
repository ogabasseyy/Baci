import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/csrf', () => ({
  buildCsrfHeaders: (headers: Record<string, string>) => ({
    ...headers,
    'x-csrf-token': 'csrf-token',
  }),
}));

import {
  fetchMerchantInboxRealtimeToken,
  markMerchantInboxRead,
} from './merchant-inbox-realtime-api';

afterEach(() => vi.unstubAllGlobals());

describe('merchant-inbox-realtime-api', () => {
  it('returns parsed realtime ticket or null on error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ enabled: false }),
      }))
    );
    await expect(fetchMerchantInboxRealtimeToken()).resolves.toEqual({
      enabled: false,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 500 }))
    );
    await expect(fetchMerchantInboxRealtimeToken()).resolves.toBeNull();
  });

  it('posts markMerchantInboxRead with CSRF header and ownershipToken', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(markMerchantInboxRead(7, 'proof-1')).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/merchant/inbox/conversations/7/read',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'x-csrf-token': 'csrf-token' }),
        body: JSON.stringify({ ownershipToken: 'proof-1' }),
      })
    );
  });
});
