import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useWebOnboardingChat } from './use-web-onboarding-chat';
import { clearStoredOnboardingEntry } from './web-onboarding-entry';

const mockGetUser = vi.fn();
const mockMaybeSingle = vi.fn();

vi.mock('@/lib/supabase/client', () => ({
  createClient: vi.fn(() => ({
    auth: {
      getUser: mockGetUser,
      signInWithOAuth: vi.fn(),
      signUp: vi.fn(),
    },
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: mockMaybeSingle,
        })),
      })),
    })),
  })),
}));

vi.mock('@/app/(platform)/onboarding/actions', () => ({
  sendMagicLink: vi.fn(),
  submitOnboarding: vi.fn(),
}));

vi.mock('@/components/analytics/platform-analytics-provider', () => ({
  trackMerchantSignupStarted: vi.fn(),
  trackMerchantSignupCompleted: vi.fn(),
}));

describe('useWebOnboardingChat entry prefill and restart', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearStoredOnboardingEntry();
    mockMaybeSingle.mockResolvedValue({ data: null, error: null });
  });

  it('clears prefilled entry defaults and asks for category and store name again after summary:restart', async () => {
    mockGetUser.mockResolvedValueOnce({
      data: {
        user: {
          id: 'user-restart',
          email: 'ada@example.com',
          user_metadata: { first_name: 'Ada', last_name: 'Okafor' },
        },
      },
    });
    const originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        ...originalLocation,
        search: '?source=blog&category=fashion&name=Lagos%20Threads',
      },
    });
    try {
      const { result } = renderHook(() => useWebOnboardingChat());
      await waitFor(() => {
        expect(result.current.step).toBe('country');
      });
      expect(result.current.data.businessName).toBe('Lagos Threads');
      expect(result.current.data.businessType).toBe('fashion');

      act(() => result.current.handleSelectCountry('NG', 'Nigeria'));
      act(() =>
        result.current.handleQuickReply({ id: 'phone:skip', label: 'Skip' })
      );
      expect(result.current.step).toBe('logo');

      act(() =>
        result.current.handleQuickReply({ id: 'logo:skip', label: 'Skip' })
      );
      act(() =>
        result.current.handleQuickReply({
          id: 'slug:confirm',
          label: 'Looks good',
        })
      );
      expect(result.current.step).toBe('summary');

      act(() =>
        result.current.handleQuickReply({
          id: 'summary:restart',
          label: 'Start over',
        })
      );
      expect(result.current.step).toBe('country');
      expect(result.current.data.businessName).toBe('');
      expect(result.current.data.businessType).toBe('');
      expect(result.current.data.slug).toBe('');
      expect(window.sessionStorage.getItem('baci_onboarding_entry')).toBeNull();
      expect(window.localStorage.getItem('baci_onboarding_entry')).toBeNull();

      act(() => result.current.handleSelectCountry('NG', 'Nigeria'));
      act(() =>
        result.current.handleQuickReply({ id: 'phone:skip', label: 'Skip' })
      );
      expect(result.current.step).toBe('business_type');

      act(() =>
        result.current.handleQuickReply({
          id: 'type:electronics',
          label: 'Electronics',
        })
      );
      expect(result.current.step).toBe('business_name');
    } finally {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: originalLocation,
      });
    }
  });
});
