import { expect, it, jest } from '@jest/globals';
import { renderHook } from '@testing-library/react-native';
import { useRequireAuth } from '@/hooks/use-auth-guard';
import { useAuthStore } from '@/stores/auth-store';
import { useWalletScreenCustomer } from './use-wallet-screen-customer';

jest.mock('@/hooks/use-auth-guard', () => ({ useRequireAuth: jest.fn() }));
jest.mock('@/stores/auth-store', () => ({ useAuthStore: jest.fn() }));
jest.mock('@/lib/config', () => ({
  CONFIG: { MERCHANT_ID: 'configured-store', MERCHANT_SLUG: ' ogabassey ' },
}));

it('uses the authenticated merchant and passes through the auth redirect', () => {
  jest.mocked(useRequireAuth).mockReturnValue({
    isAuthenticated: false,
    isLoading: false,
    redirectTo: '/login',
  } as ReturnType<typeof useRequireAuth>);
  jest.mocked(useAuthStore).mockReturnValue({
    merchantId: 'session-store',
    customer: null,
    user: null,
  });

  const { result } = renderHook(useWalletScreenCustomer);
  expect(result.current).toMatchObject({
    activeMerchantId: 'session-store',
    activeMerchantSlug: 'ogabassey',
    hasMerchantContext: true,
    redirectTo: '/login',
  });
});
