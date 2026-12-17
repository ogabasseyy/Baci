import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockSignInWithOAuth = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockOpenOAuthSession =
  jest.fn<
    (options: {
      onLaunchMetadata?: (meta: unknown) => void;
    }) => Promise<{ type: string; url?: string }>
  >();
const mockGetOAuthQueryParams =
  jest.fn<
    (url: string) => {
      errorCode: string | null;
      params: Record<string, string>;
    }
  >();
const mockExchangeOAuthCodeSingleFlight =
  jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSyncAuthenticatedState =
  jest.fn<(...args: unknown[]) => Promise<void>>();
const mockTrackEvent = jest.fn();
const mockRecordCrashBreadcrumb = jest.fn();

jest.mock('react-native', () => ({
  Alert: { alert: jest.fn() },
}));
jest.mock('expo-web-browser', () => ({
  openAuthSessionAsync: jest.fn(),
}));
jest.mock('expo-auth-session', () => ({
  makeRedirectUri: jest.fn(() => 'ogabassey://auth/callback'),
}));
jest.mock('../lib/supabase', () => ({
  supabase: {
    auth: {
      signInWithOAuth: (...args: unknown[]) => mockSignInWithOAuth(...args),
    },
  },
}));
jest.mock('../lib/auth/open-oauth-session', () => ({
  openOAuthSession: (options: { onLaunchMetadata?: (meta: unknown) => void }) =>
    mockOpenOAuthSession(options),
}));
jest.mock('../lib/auth/oauth-query-params', () => ({
  getOAuthQueryParams: (url: string) => mockGetOAuthQueryParams(url),
}));
jest.mock('../lib/auth/oauth-code-exchange', () => ({
  exchangeOAuthCodeSingleFlight: (...args: unknown[]) =>
    mockExchangeOAuthCodeSingleFlight(...args),
}));
jest.mock('./auth-store-sync', () => ({
  syncAuthenticatedState: (...args: unknown[]) =>
    mockSyncAuthenticatedState(...args),
}));
jest.mock('../lib/logger', () => ({
  createLogger: () => ({
    error: jest.fn(),
    warn: jest.fn(),
  }),
}));
jest.mock('@/services/analytics-core', () => ({
  trackEvent: (...args: unknown[]) => mockTrackEvent(...args),
}));
jest.mock('@/lib/crash-diagnostics', () => ({
  recordCrashBreadcrumb: (...args: unknown[]) =>
    mockRecordCrashBreadcrumb(...args),
}));

import type { AuthState } from './auth-store.types';
import { createOAuthActions } from './auth-store-oauth';

function buildStore() {
  let state = {
    error: null,
    isLoading: false,
    merchantId: 'merchant-1',
  } as AuthState;
  const set = (partial: Partial<AuthState>) => {
    state = { ...state, ...partial };
  };
  const get = () => state;
  return { actions: createOAuthActions(set, get), getState: get };
}

describe('createOAuthActions OAuth telemetry', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSignInWithOAuth.mockResolvedValue({
      data: { url: 'https://accounts.google.com/o/oauth2/v2/auth' },
      error: null,
    });
    mockOpenOAuthSession.mockImplementation(
      async ({
        onLaunchMetadata,
      }: {
        onLaunchMetadata?: (meta: unknown) => void;
      }) => {
        onLaunchMetadata?.({
          browserPackage: 'com.android.chrome',
          launchMode: 'custom_tabs',
        });
        return {
          type: 'success',
          url: 'ogabassey://auth/callback?code=oauth-code',
        };
      }
    );
  });

  it.each([
    'cancel',
    'dismiss',
  ] as const)('emits auth_oauth_cancelled instead of auth_oauth_failed for browser %s', async (resultType) => {
    mockOpenOAuthSession.mockResolvedValueOnce({ type: resultType });
    const { actions } = buildStore();

    const result = await actions.signInWithGoogle();

    expect(result).toEqual({
      success: false,
      error: 'Sign in was cancelled',
    });
    expect(mockTrackEvent).toHaveBeenCalledWith('auth_oauth_cancelled', {
      cancel_stage: 'browser_cancelled',
      error_code: resultType,
      provider: 'google',
      result_type: resultType,
    });
    expect(mockTrackEvent).not.toHaveBeenCalledWith(
      'auth_oauth_failed',
      expect.anything()
    );
  });

  it('emits auth_oauth_cancelled instead of auth_oauth_failed on access_denied', async () => {
    mockGetOAuthQueryParams.mockReturnValueOnce({
      errorCode: 'access_denied',
      params: { error: 'access_denied' },
    });
    const { actions } = buildStore();

    const result = await actions.signInWithGoogle();

    expect(result).toEqual({
      success: false,
      error: 'Sign in was cancelled',
    });
    expect(mockTrackEvent).toHaveBeenCalledWith('auth_oauth_cancelled', {
      browser_package: 'com.android.chrome',
      cancel_stage: 'provider_cancelled',
      error_code: 'access_denied',
      launch_mode: 'custom_tabs',
      provider: 'google',
      result_type: 'success',
    });
    expect(mockTrackEvent).not.toHaveBeenCalledWith(
      'auth_oauth_failed',
      expect.anything()
    );
  });

  it('emits auth_oauth_failed for genuine browser, provider, and code-exchange failures', async () => {
    mockOpenOAuthSession.mockResolvedValueOnce({ type: 'locked' });
    const { actions } = buildStore();

    await actions.signInWithGoogle();
    expect(mockTrackEvent).toHaveBeenCalledWith('auth_oauth_failed', {
      error_code: 'locked',
      failure_stage: 'browser_result',
      provider: 'google',
      result_type: 'locked',
    });

    jest.clearAllMocks();
    mockGetOAuthQueryParams.mockReturnValueOnce({
      errorCode: 'server_error',
      params: { error: 'server_error', error_description: 'Provider outage' },
    });
    await actions.signInWithGoogle();
    expect(mockTrackEvent).toHaveBeenCalledWith('auth_oauth_failed', {
      browser_package: 'com.android.chrome',
      error_code: 'server_error',
      failure_stage: 'provider_error',
      launch_mode: 'custom_tabs',
      provider: 'google',
      result_type: 'success',
    });

    jest.clearAllMocks();
    mockGetOAuthQueryParams.mockReturnValueOnce({
      errorCode: null,
      params: { code: 'oauth-code' },
    });
    mockExchangeOAuthCodeSingleFlight.mockResolvedValueOnce({
      data: { session: null, user: null },
      error: { code: 'network_error', message: 'Network request failed' },
    });
    await actions.signInWithGoogle();
    expect(mockTrackEvent).toHaveBeenCalledWith('auth_oauth_failed', {
      browser_package: 'com.android.chrome',
      error_code: 'network_error',
      failure_stage: 'code_exchange',
      launch_mode: 'custom_tabs',
      provider: 'google',
      result_type: 'success',
    });
    expect(mockTrackEvent).not.toHaveBeenCalledWith(
      'auth_oauth_cancelled',
      expect.anything()
    );
  });
});
