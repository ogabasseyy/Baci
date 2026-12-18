import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkProductFeedStatus } from './use-jumia-integrations';

vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: (url: string, options: RequestInit) => fetch(url, options),
}));

afterEach(() => vi.unstubAllGlobals());

describe('checkProductFeedStatus', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn());
  });

  it('returns unverified listing status even after a feed completes', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({ checked: 1, feeds: [{ status: 'COMPLETED' }] }),
    } as Response);

    await expect(checkProductFeedStatus('int-1')).resolves.toEqual({
      ok: true,
      message:
        '1 Jumia feed checked. Listing approval is unverified. Check Vendor Center for listing status.',
    });
    expect(fetch).toHaveBeenCalledWith(
      '/api/marketplace/jumia/products/feed-status?integrationId=int-1',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('does not pass raw server errors to the toast', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      json: () =>
        Promise.resolve({ error: 'private-provider-error-and-token' }),
    } as Response);

    await expect(checkProductFeedStatus('int-1')).resolves.toEqual({
      ok: false,
      error: 'Could not check Jumia feed status — please try again',
    });
  });
});
