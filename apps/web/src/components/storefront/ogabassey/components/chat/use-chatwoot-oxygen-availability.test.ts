import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useChatwootOxygenAvailability } from './use-chatwoot-oxygen-availability';

const mocks = vi.hoisted(() => ({
  checkAvailability: vi.fn(async () => false),
  stagingEnabled: vi.fn(() => false),
  authListener: null as ((event: string) => void) | null,
  identityListener: null as (() => void) | null,
}));

vi.mock(
  '@/components/storefront/ogabassey/pages/checkout/check-oxygen-storefront-availability',
  () => ({
    checkOxygenStorefrontAvailability: mocks.checkAvailability,
  })
);
vi.mock('@/config/oxygen-storefront-staging', () => ({
  isOxygenStorefrontStagingEnabled: mocks.stagingEnabled,
}));
vi.mock('@/contexts/customer-live-identity', () => ({
  subscribeCustomerIdentityChange: (cb: () => void) => {
    mocks.identityListener = cb;
    return () => {
      mocks.identityListener = null;
    };
  },
}));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: {
      onAuthStateChange: (cb: (event: string) => void) => {
        mocks.authListener = cb;
        return {
          data: {
            subscription: {
              unsubscribe: () => {
                mocks.authListener = null;
              },
            },
          },
        };
      },
    },
  }),
}));

describe('useChatwootOxygenAvailability', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.stagingEnabled.mockReturnValue(false);
    mocks.checkAvailability.mockResolvedValue(false);
  });

  afterEach(() => {
    mocks.authListener = null;
    mocks.identityListener = null;
  });

  it('re-checks availability on customer identity updates and keeps handoff admission active until sign-out', async () => {
    let resolveInitial!: (available: boolean) => void;
    mocks.checkAvailability
      .mockReturnValueOnce(
        new Promise<boolean>((resolve) => {
          resolveInitial = resolve;
        })
      )
      .mockResolvedValueOnce(false);

    const { result } = renderHook(() =>
      useChatwootOxygenAvailability({
        checkoutEnabled: true,
        merchantId: 'merchant-1',
        activeSlug: 'ogabassey',
        storeSlug: 'ogabassey',
        merchantOxygenSetting: true,
      })
    );

    expect(result.current.canOpenOxygen).toBe(true);
    expect(result.current.oxygenEnabled).toBe(false);

    act(() => result.current.admitHandoff());
    expect(result.current.oxygenEnabled).toBe(true);

    await act(async () => {
      resolveInitial(false);
      await Promise.resolve();
    });
    expect(result.current.oxygenEnabled).toBe(true);

    await act(async () => {
      mocks.authListener?.('SIGNED_OUT');
      await Promise.resolve();
    });
    expect(result.current.oxygenEnabled).toBe(false);

    mocks.checkAvailability.mockResolvedValueOnce(true);
    await act(async () => {
      mocks.identityListener?.();
    });
    await waitFor(() => expect(result.current.oxygenEnabled).toBe(true));
  });
});
