import { act, render } from '@testing-library/react-native';
import AuthCallback from '@/app/auth/callback';
import { resetOAuthCodeExchangeForTest } from '@/lib/auth/oauth-code-exchange';

const mockReplace = jest.fn();
const mockGetSession = jest.fn();
const mockExchangeCodeForSession = jest.fn();
const mockSyncAuthenticatedState = jest.fn();
let mockParams: Record<string, string | string[] | undefined> = {};

jest.mock('expo-router', () => ({
  router: { replace: (...args: unknown[]) => mockReplace(...args) },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      exchangeCodeForSession: (...args: unknown[]) =>
        mockExchangeCodeForSession(...args),
      getSession: () => mockGetSession(),
    },
  },
}));
jest.mock('@/stores/auth-store', () => ({
  useAuthStore: {
    getState: () => ({ merchantId: 'merchant-1' }),
    setState: jest.fn(),
  },
}));
jest.mock('@/stores/auth-store-sync', () => ({
  syncAuthenticatedState: (...args: unknown[]) =>
    mockSyncAuthenticatedState(...args),
}));
jest.mock('@/components/storefront/StorefrontScreenShell', () => ({
  StorefrontScreenShell: ({ children }: { children: React.ReactNode }) =>
    children,
}));
jest.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({ colors: { background: '#fff' } }),
}));

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  resetOAuthCodeExchangeForTest();
  mockParams = {};
  mockGetSession.mockResolvedValue({ data: { session: {} } });
  mockSyncAuthenticatedState.mockResolvedValue(undefined);
});
afterEach(() => jest.useRealTimers());

it.each([
  { returnTo: '/(tabs)/account', target: '/(tabs)/account' },
  { returnTo: '/account', target: '/(tabs)/account' },
  { returnTo: '/wallet', target: '/(tabs)/wallet' },
  { returnTo: encodeURIComponent('/(tabs)/wallet'), target: '/(tabs)/wallet' },
  { returnTo: '/auth/login', target: '/' },
  { returnTo: '/account%', target: '/' },
  { returnTo: ['/account', '/wallet'], target: '/' },
])('routes an authenticated callback to $target', async ({
  returnTo,
  target,
}) => {
  mockParams = { returnTo };
  render(<AuthCallback />);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(500);
  });
  expect(mockReplace).toHaveBeenCalledWith(target);
});

it('exchanges a cold-start PKCE code and syncs auth state before routing', async () => {
  const session = {
    access_token: 'tok',
    user: { id: 'user-cold-1', email: 'tecno@example.com' },
  };
  mockExchangeCodeForSession.mockResolvedValueOnce({
    data: { session, user: session.user },
    error: null,
  });
  mockParams = { code: 'cold-pkce-code', returnTo: '/account' };

  render(<AuthCallback />);
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(mockExchangeCodeForSession).toHaveBeenCalledWith('cold-pkce-code');
  expect(mockSyncAuthenticatedState).toHaveBeenCalledWith(
    expect.objectContaining({
      merchantId: 'merchant-1',
      session,
      user: session.user,
    })
  );
  expect(mockReplace).toHaveBeenCalledWith('/(tabs)/account');
});

it('redirects immediately to login when the callback includes a provider error', async () => {
  mockParams = { error: 'access_denied', returnTo: '/account' };

  render(<AuthCallback />);
  await act(async () => {
    await Promise.resolve();
  });

  expect(mockExchangeCodeForSession).not.toHaveBeenCalled();
  expect(mockReplace).toHaveBeenCalledWith('/auth/login');
});
