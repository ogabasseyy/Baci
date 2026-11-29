// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mocks.toast }),
}));

import { useDomainOnboarding } from './use-domain-onboarding';

describe('useDomainOnboarding', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sets onboardingState with normalized records on HTTP 202 and refreshes router', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 202,
      json: async () => ({
        domain: { domain: 'shop.example.com' },
        lifecycleState: 'provisioning',
        verificationRecords: [],
      }),
    });

    const { result } = renderHook(() => useDomainOnboarding());
    let succeeded = false;
    await act(async () => {
      succeeded = await result.current.submitDomain('shop.example.com');
    });

    expect(succeeded).toBe(true);
    expect(result.current.onboardingState).toEqual({
      domain: 'shop.example.com',
      lifecycleState: 'provisioning',
      verificationRecords: [
        {
          name: 'shop.example.com',
          purpose: 'routing',
          status: 'pending',
          type: 'CNAME',
          value: 'customers.usebaci.com',
        },
      ],
    });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it('returns false and shows a destructive toast when submitDomain fails or throws', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ error: 'Domain already registered' }),
    });

    const { result } = renderHook(() => useDomainOnboarding());
    let succeeded = true;
    await act(async () => {
      succeeded = await result.current.submitDomain('shop.example.com');
    });

    expect(succeeded).toBe(false);
    expect(result.current.onboardingState).toBeNull();
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({
        description: 'Domain already registered',
        variant: 'destructive',
      })
    );

    fetchMock.mockRejectedValueOnce(new Error('network down'));
    await act(async () => {
      succeeded = await result.current.submitDomain('shop.example.com');
    });
    expect(succeeded).toBe(false);
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Error', variant: 'destructive' })
    );
  });

  it('preserves existing instructions and resets isRefreshingRecords when refresh fails or throws', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 201,
      json: async () => ({
        domain: { domain: 'shop.example.com' },
        lifecycleState: 'pending_verification',
        verificationRecords: [
          {
            name: 'shop.example.com',
            purpose: 'routing',
            status: 'pending',
            type: 'CNAME',
            value: 'customers.usebaci.com',
          },
        ],
      }),
    });

    const { result } = renderHook(() => useDomainOnboarding());
    await act(async () => {
      await result.current.submitDomain('shop.example.com');
    });
    const initialState = result.current.onboardingState;

    fetchMock.mockResolvedValueOnce({ ok: false, status: 503 });
    await act(async () => {
      await result.current.refreshVerificationRecords('shop.example.com');
    });
    expect(result.current.isRefreshingRecords).toBe(false);
    expect(result.current.onboardingState).toEqual(initialState);
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Refresh failed',
        variant: 'destructive',
      })
    );

    fetchMock.mockRejectedValueOnce(new Error('timeout'));
    await act(async () => {
      await result.current.refreshVerificationRecords('shop.example.com');
    });
    expect(result.current.isRefreshingRecords).toBe(false);
    expect(result.current.onboardingState).toEqual(initialState);
  });
});
