import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { act, renderHook, waitFor } from '@testing-library/react-native';

jest.mock('@/components/quiz/is-quiz-mobile-ads-available', () => ({
  isQuizMobileAdsAvailable: jest.fn(() => true),
}));

jest.mock('@/services/initialize-quiz-mobile-ads', () => ({
  initializeQuizMobileAds: jest.fn(),
}));

jest.mock('./use-customer-age-verified', () => ({
  useCustomerAgeVerified: jest.fn(() => false),
}));

import { isQuizMobileAdsAvailable } from '@/components/quiz/is-quiz-mobile-ads-available';
import { attAuthorizationGate } from '@/lib/att-authorization-gate';
import { initializeQuizMobileAds } from '@/services/initialize-quiz-mobile-ads';
import { useCustomerAgeVerified } from './use-customer-age-verified';
import { useMobileAdsReadiness } from './use-mobile-ads-readiness';

const mockInitializeQuizMobileAds = jest.mocked(initializeQuizMobileAds);
const mockIsQuizMobileAdsAvailable = jest.mocked(isQuizMobileAdsAvailable);
const mockUseCustomerAgeVerified = jest.mocked(useCustomerAgeVerified);

describe('useMobileAdsReadiness', () => {
  beforeEach(() => {
    attAuthorizationGate.setPending(false);
    mockInitializeQuizMobileAds
      .mockReset()
      .mockResolvedValue({ canRequestAds: true });
    mockIsQuizMobileAdsAvailable.mockReset().mockReturnValue(true);
    mockUseCustomerAgeVerified.mockReset().mockReturnValue(false);
  });

  afterEach(() => {
    attAuthorizationGate.setPending(false);
  });

  it('does no ad work while the placement is disabled', () => {
    const { result } = renderHook(() =>
      useMobileAdsReadiness({ enabled: false })
    );

    expect(result.current).toEqual({
      canRequestAds: false,
      initialized: false,
    });
    expect(mockInitializeQuizMobileAds).not.toHaveBeenCalled();
  });

  it('does no ad work when the native module is unavailable', () => {
    mockIsQuizMobileAdsAvailable.mockReturnValue(false);
    const { result } = renderHook(() =>
      useMobileAdsReadiness({ enabled: true })
    );

    expect(result.current.canRequestAds).toBe(false);
    expect(mockInitializeQuizMobileAds).not.toHaveBeenCalled();
  });

  it('reports consent readiness once initialization settles', async () => {
    const { result } = renderHook(() =>
      useMobileAdsReadiness({ enabled: true })
    );

    await waitFor(() =>
      expect(result.current).toEqual({
        canRequestAds: true,
        initialized: true,
      })
    );
  });

  it('stays not-ready when consent is denied', async () => {
    mockInitializeQuizMobileAds.mockResolvedValue({ canRequestAds: false });
    const { result } = renderHook(() =>
      useMobileAdsReadiness({ enabled: true })
    );

    await waitFor(() => expect(result.current.initialized).toBe(true));
    expect(result.current.canRequestAds).toBe(false);
  });

  it('passes the verified-adult hint from customer profile when ageVerified is omitted', async () => {
    mockUseCustomerAgeVerified.mockReturnValue(true);
    const { result } = renderHook(() =>
      useMobileAdsReadiness({ enabled: true })
    );

    await waitFor(() => expect(result.current.initialized).toBe(true));
    expect(mockInitializeQuizMobileAds).toHaveBeenCalledWith(
      expect.any(AbortSignal),
      { ageVerified: true }
    );
  });

  it('waits for an active iOS ATT prompt to settle before requesting ads', async () => {
    attAuthorizationGate.setPending(true);
    const { result, unmount } = renderHook(() =>
      useMobileAdsReadiness({ enabled: true })
    );

    expect(result.current).toEqual({
      canRequestAds: false,
      initialized: false,
    });
    expect(mockInitializeQuizMobileAds).not.toHaveBeenCalled();

    act(() => {
      attAuthorizationGate.setPending(false);
    });

    await waitFor(() =>
      expect(result.current).toEqual({
        canRequestAds: true,
        initialized: true,
      })
    );
    expect(mockInitializeQuizMobileAds).toHaveBeenCalledTimes(1);

    act(() => {
      attAuthorizationGate.setPending(true);
    });
    expect(result.current).toEqual({
      canRequestAds: false,
      initialized: false,
    });
    unmount();
  });
});
