const mockRecordCrashBreadcrumb = jest.fn();
const mockTrackEvent = jest.fn();

jest.mock('@/lib/crash-diagnostics', () => ({
  recordCrashBreadcrumb: (...args: unknown[]) =>
    mockRecordCrashBreadcrumb(...args),
}));

jest.mock('@/services/analytics-core', () => ({
  trackEvent: (...args: unknown[]) => mockTrackEvent(...args),
}));

import {
  extractSafeOAuthErrorCode,
  trackOAuthAttempt,
  trackOAuthBrowserResult,
  trackOAuthCancelled,
  trackOAuthFailed,
  trackOAuthSucceeded,
} from './oauth-telemetry';

describe('oauth-telemetry', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('emits sanitized PostHog events and Sentry breadcrumbs for OAuth lifecycle', () => {
    trackOAuthAttempt({ entryPoint: 'store', provider: 'google' });
    trackOAuthBrowserResult({
      launch: {
        browserPackage: 'com.android.chrome',
        candidateCount: 2,
        launchMode: 'custom_tabs',
      },
      provider: 'google',
      resultType: 'success',
    });
    trackOAuthSucceeded({
      coldStart: false,
      launch: {
        browserPackage: 'com.android.chrome',
        launchMode: 'custom_tabs',
      },
      provider: 'google',
    });

    expect(mockTrackEvent).toHaveBeenNthCalledWith(1, 'auth_oauth_attempt', {
      entry_point: 'store',
      provider: 'google',
    });
    expect(mockTrackEvent).toHaveBeenNthCalledWith(
      2,
      'auth_oauth_browser_result',
      {
        browser_package: 'com.android.chrome',
        candidate_count: 2,
        launch_mode: 'custom_tabs',
        provider: 'google',
        result_type: 'success',
      }
    );
    expect(mockTrackEvent).toHaveBeenNthCalledWith(3, 'auth_oauth_succeeded', {
      browser_package: 'com.android.chrome',
      cold_start: false,
      launch_mode: 'custom_tabs',
      provider: 'google',
    });
    expect(mockRecordCrashBreadcrumb).toHaveBeenCalledTimes(3);
  });

  it('drops unsafe values containing URLs, emails, or spaces before emitting', () => {
    trackOAuthFailed({
      coldStart: true,
      errorCode: 'user@example.com?code=secret',
      failureStage: 'provider_error',
      launch: {
        browserPackage: 'https://evil.example/cb?code=123',
        launchMode: 'external_linking',
      },
      provider: 'google',
    });

    expect(mockTrackEvent).toHaveBeenCalledWith('auth_oauth_failed', {
      cold_start: true,
      failure_stage: 'provider_error',
      launch_mode: 'external_linking',
      provider: 'google',
    });
  });

  it('extracts safe error codes and ignores freeform messages', () => {
    expect(
      extractSafeOAuthErrorCode(
        Object.assign(new Error('sensitive token=abc'), {
          code: 'pkce_code_verifier_not_found',
        })
      )
    ).toBe('pkce_code_verifier_not_found');
    expect(extractSafeOAuthErrorCode(new TypeError('bad url'))).toBe(
      'TypeError'
    );
    expect(extractSafeOAuthErrorCode('raw string')).toBeUndefined();
  });

  it('emits non-error cancellation events and breadcrumbs without emitting failure events', () => {
    trackOAuthCancelled({
      cancelStage: 'browser_cancelled',
      errorCode: 'dismiss',
      launch: {
        browserPackage: 'com.android.chrome',
        launchMode: 'custom_tabs',
      },
      provider: 'google',
      resultType: 'dismiss',
    });
    trackOAuthCancelled({
      cancelStage: 'provider_cancelled',
      coldStart: true,
      errorCode: 'access_denied',
      provider: 'google',
    });

    expect(mockTrackEvent).toHaveBeenNthCalledWith(1, 'auth_oauth_cancelled', {
      browser_package: 'com.android.chrome',
      cancel_stage: 'browser_cancelled',
      error_code: 'dismiss',
      launch_mode: 'custom_tabs',
      provider: 'google',
      result_type: 'dismiss',
    });
    expect(mockTrackEvent).toHaveBeenNthCalledWith(2, 'auth_oauth_cancelled', {
      cancel_stage: 'provider_cancelled',
      cold_start: true,
      error_code: 'access_denied',
      provider: 'google',
    });
    expect(mockRecordCrashBreadcrumb).toHaveBeenNthCalledWith(
      1,
      'auth_oauth:cancelled',
      expect.objectContaining({ cancel_stage: 'browser_cancelled' })
    );
    expect(mockTrackEvent).not.toHaveBeenCalledWith(
      'auth_oauth_failed',
      expect.anything()
    );
  });

  it('swallows telemetry transport failures without throwing', () => {
    mockTrackEvent.mockImplementationOnce(() => {
      throw new Error('posthog down');
    });
    mockRecordCrashBreadcrumb.mockImplementationOnce(() => {
      throw new Error('sentry down');
    });

    expect(() =>
      trackOAuthAttempt({ entryPoint: 'callback', provider: 'google' })
    ).not.toThrow();
  });
});
