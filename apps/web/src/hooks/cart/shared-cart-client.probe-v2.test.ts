import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CART_PROBE_STATE_HEADER } from '@/lib/cart/probe-protocol';
import { fetchSharedCartSnapshot } from './shared-cart-client';
import { resetPendingCartDeviceRevocationsForTests } from './shared-cart-session-revoke-client';

vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: vi.fn(),
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: vi.fn(),
}));

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

describe('shared-cart-client probe v2 backward compatibility', () => {
  beforeEach(() => {
    resetPendingCartDeviceRevocationsForTests();
    vi.clearAllMocks();
  });

  it('maps 204 with X-Baci-Cart-State: bootstrap to not_found for cross-tab recovery', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(null, {
        status: 204,
        headers: { [CART_PROBE_STATE_HEADER]: 'Bootstrap ' },
      })
    );

    const result = await fetchSharedCartSnapshot();

    expect(result).toEqual({
      ok: false,
      code: 'not_found',
      snapshot: null,
      retryable: false,
    });
  });

  it('maps 204 with unknown or missing probe state header to unauthorized', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(null, {
        status: 204,
        headers: { [CART_PROBE_STATE_HEADER]: 'unknown' },
      })
    );

    await expect(fetchSharedCartSnapshot()).resolves.toEqual({
      ok: false,
      code: 'unauthorized',
      snapshot: null,
      retryable: false,
    });
  });

  it('stays compatible with old servers returning JSON 404 not_found or 401 missing_proof', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 'not_found' }), { status: 404 })
    );
    await expect(fetchSharedCartSnapshot()).resolves.toEqual({
      ok: false,
      code: 'not_found',
      snapshot: null,
      retryable: false,
    });

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 'missing_proof' }), { status: 401 })
    );
    await expect(fetchSharedCartSnapshot()).resolves.toEqual({
      ok: false,
      code: 'unauthorized',
      snapshot: null,
      retryable: false,
    });
  });
});
