import { act, render } from '@testing-library/react-native';
import AuthCallback from '@/app/auth/callback';
import { resetOAuthCodeExchangeForTest } from '@/lib/auth/oauth-code-exchange';

const mockReplace = jest.fn();
const mockGetSession = jest.fn();
const mockExchangeCodeForSession = jest.fn();
const mockSyncAuthenticatedState = jest.fn();
const mockTrackEvent = jest.fn();
const mockRecordCrashBreadcrumb = jest.fn();
let mockParams: Record<string, string | string[] | undefined> = {};

jest.mock('@/services/analytics-core', () => ({
  trackEvent: (...args: unknown[]) => mockTrackEvent(...args),
}));
jest.mock('@/lib/crash-diagnostics', () => ({
  recordCrashBreadcrumb: (...args: unknown[]) =>
    mockRecordCrashBreadcrumb(...args),
}));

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

it('emits auth_oauth_cancelled and redirects immediately when callback receives access_denied', async () => {
  mockParams = { error: 'access_denied', returnTo: '/account' };

  render(<AuthCallback />);
  await act(async () => {
    await Promise.resolve();
  });

  expect(mockExchangeCodeForSession).not.toHaveBeenCalled();
  expect(mockTrackEvent).toHaveBeenCalledWith('auth_oauth_cancelled', {
    cancel_stage: 'provider_cancelled',
    cold_start: true,
    error_code: 'access_denied',
    provider: 'google',
  });
  expect(mockTrackEvent).not.toHaveBeenCalledWith(
    'auth_oauth_failed',
    expect.anything()
  );
  expect(mockReplace).toHaveBeenCalledWith('/auth/login');
});

it('emits auth_oauth_failed when callback receives a genuine provider error', async () => {
  mockParams = { error: 'server_error', returnTo: '/account' };

  render(<AuthCallback />);
  await act(async () => {
    await Promise.resolve();
  });

  expect(mockExchangeCodeForSession).not.toHaveBeenCalled();
  expect(mockTrackEvent).toHaveBeenCalledWith('auth_oauth_failed', {
    cold_start: true,
    error_code: 'server_error',
    failure_stage: 'provider_error',
    provider: 'google',
  });
  expect(mockTrackEvent).not.toHaveBeenCalledWith(
    'auth_oauth_cancelled',
    expect.anything()
  );
  expect(mockReplace).toHaveBeenCalledWith('/auth/login');
});

it('emits auth_oauth_failed when callback code exchange fails', async () => {
  mockExchangeCodeForSession.mockResolvedValueOnce({
    data: { session: null, user: null },
    error: { code: 'invalid_grant', message: 'Invalid grant' },
  });
  mockParams = { code: 'bad-code', returnTo: '/account' };

  render(<AuthCallback />);
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(mockTrackEvent).toHaveBeenCalledWith('auth_oauth_failed', {
    cold_start: true,
    error_code: 'invalid_grant',
    failure_stage: 'code_exchange',
    provider: 'google',
  });
  expect(mockTrackEvent).not.toHaveBeenCalledWith(
    'auth_oauth_cancelled',
    expect.anything()
  );
  expect(mockReplace).toHaveBeenCalledWith('/auth/login');
});
