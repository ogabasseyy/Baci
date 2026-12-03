import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isStagingEnabled: vi.fn(),
  getUser: vi.fn(),
}));

vi.mock('@/config/oxygen-storefront-staging', () => ({
  isOxygenStorefrontStagingEnabled: mocks.isStagingEnabled,
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { getUser: mocks.getUser } }),
}));

import {
  forwardChatwootOxygenPlaceOutcome,
  postChatwootOxygenHandoff,
  verifyChatwootOxygenCheckoutSession,
} from './chatwoot-checkout-oxygen';
import { CHATWOOT_CHECKOUT_PLACE_PREFIX } from './chatwoot-checkout-result';

describe('chatwoot-checkout-oxygen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isStagingEnabled.mockReturnValue(true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('verifies staging flag, production availability, and case-insensitive customer email match', async () => {
    mocks.getUser.mockResolvedValueOnce({
      data: { user: { email: 'Ada@Example.com' } },
      error: null,
    });
    await expect(
      verifyChatwootOxygenCheckoutSession('  ada@example.com ')
    ).resolves.toEqual({ ok: true });

    mocks.isStagingEnabled.mockReturnValueOnce(false);
    await expect(
      verifyChatwootOxygenCheckoutSession('ada@example.com')
    ).resolves.toEqual({ ok: false, code: 'payment_unavailable' });

    mocks.isStagingEnabled.mockReturnValueOnce(false);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ available: true }),
      })
    );
    mocks.getUser.mockResolvedValueOnce({
      data: { user: { email: 'ada@example.com' } },
      error: null,
    });
    await expect(
      verifyChatwootOxygenCheckoutSession('ada@example.com', 'merchant-1')
    ).resolves.toEqual({ ok: true });

    mocks.getUser.mockResolvedValueOnce({
      data: { user: null },
      error: null,
    });
    await expect(
      verifyChatwootOxygenCheckoutSession('ada@example.com')
    ).resolves.toEqual({ ok: false, code: 'auth_required' });
  });

  it('posts secure_handoff only for valid UUID order IDs', () => {
    const postResult = vi.fn();
    const fail = vi.fn();

    postChatwootOxygenHandoff({
      orderId: 'not-a-uuid',
      requestId: 'req-1',
      canPost: () => true,
      postResult,
      fail,
    });
    expect(fail).toHaveBeenCalledWith('order_failed');
    expect(postResult).not.toHaveBeenCalled();

    const validOrderId = '550e8400-e29b-41d4-a716-446655440000';
    postChatwootOxygenHandoff({
      orderId: validOrderId,
      requestId: 'req-2',
      canPost: () => true,
      postResult,
      fail,
    });
    expect(postResult).toHaveBeenCalledWith({
      requestId: 'req-2',
      status: 'secure_handoff',
      href: `/payments/oxygen/${validOrderId}`,
    });
  });

  it('narrows place outcomes before dispatching secure_handoff or auth_required', () => {
    const openApp = vi.fn();
    const onAuthRequired = vi.fn();
    const validOrderId = '550e8400-e29b-41d4-a716-446655440000';

    forwardChatwootOxygenPlaceOutcome({
      prefix: CHATWOOT_CHECKOUT_PLACE_PREFIX,
      value: { requestId: 'req-1', status: 'payment_ready' },
      requestId: 'req-1',
      openSecureApplication: openApp,
      onAuthRequired,
    });
    expect(openApp).not.toHaveBeenCalled();
    expect(onAuthRequired).not.toHaveBeenCalled();

    forwardChatwootOxygenPlaceOutcome({
      prefix: CHATWOOT_CHECKOUT_PLACE_PREFIX,
      value: {
        requestId: 'req-1',
        status: 'secure_handoff',
        href: `/payments/oxygen/${validOrderId}`,
      },
      requestId: 'req-1',
      openSecureApplication: openApp,
      onAuthRequired,
    });
    expect(openApp).toHaveBeenCalledWith(`/payments/oxygen/${validOrderId}`);

    forwardChatwootOxygenPlaceOutcome({
      prefix: CHATWOOT_CHECKOUT_PLACE_PREFIX,
      value: { requestId: 'req-2', status: 'failed', code: 'auth_required' },
      requestId: 'req-2',
      openSecureApplication: openApp,
      onAuthRequired,
    });
    expect(onAuthRequired).toHaveBeenCalledTimes(1);
  });
});
