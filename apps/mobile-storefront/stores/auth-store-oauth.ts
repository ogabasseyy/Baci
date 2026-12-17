import { Alert } from 'react-native';
import { exchangeOAuthCodeSingleFlight } from '../lib/auth/oauth-code-exchange';
import { getOAuthQueryParams } from '../lib/auth/oauth-query-params';
import {
  extractSafeOAuthErrorCode,
  type OAuthLaunchMetadata,
  trackOAuthAttempt,
  trackOAuthBrowserResult,
  trackOAuthCancelled,
  trackOAuthFailed,
  trackOAuthSucceeded,
} from '../lib/auth/oauth-telemetry';
import {
  type OAuthBrowserModule,
  openOAuthSession,
} from '../lib/auth/open-oauth-session';
import { createLogger } from '../lib/logger';
import { supabase } from '../lib/supabase';
import type { AuthStoreGet, AuthStoreSet } from './auth-store.types';
import { createAppleOAuthAction } from './auth-store-apple-oauth';
import { syncAuthenticatedState } from './auth-store-sync';

const log = createLogger('AuthStore');
const CANCELLED_SIGN_IN_MESSAGE = 'Sign in was cancelled';

function normalizeWebBrowserModule(
  module: typeof import('expo-web-browser')
): OAuthBrowserModule {
  if (typeof module.openAuthSessionAsync === 'function') return module;

  const defaultExport = (module as typeof module & { default?: unknown })
    .default;
  if (
    defaultExport &&
    typeof defaultExport === 'object' &&
    typeof (defaultExport as { openAuthSessionAsync?: unknown })
      .openAuthSessionAsync === 'function'
  ) {
    return defaultExport as OAuthBrowserModule;
  }

  throw new Error('expo-web-browser does not expose openAuthSessionAsync');
}

export function createOAuthActions(set: AuthStoreSet, get: AuthStoreGet) {
  return {
    signInWithGoogle: async () => {
      const state = get();
      if (state.isLoading) {
        log.warn('Sign-in already in progress, skipping');
        return { success: false, error: 'Sign-in already in progress' };
      }

      let launchMeta: OAuthLaunchMetadata | undefined;
      try {
        set({ isLoading: true, error: null });
        trackOAuthAttempt({ entryPoint: 'store', provider: 'google' });
        const WebBrowser = normalizeWebBrowserModule(
          await import('expo-web-browser')
        );
        const { makeRedirectUri } = await import('expo-auth-session');
        const redirectUrl = makeRedirectUri({ path: 'auth/callback' });
        const { data, error } = await supabase.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo: redirectUrl,
            skipBrowserRedirect: true,
            queryParams: { access_type: 'offline', prompt: 'consent' },
          },
        });
        if (error || !data.url) {
          const message = error?.message || 'Failed to get OAuth URL';
          trackOAuthFailed({
            errorCode: extractSafeOAuthErrorCode(error),
            failureStage: 'oauth_url',
            provider: 'google',
          });
          set({ error: message, isLoading: false });
          return { success: false, error: message };
        }

        const result = await openOAuthSession({
          onLaunchMetadata: (metadata) => {
            launchMeta = metadata;
          },
          redirectUrl,
          url: data.url,
          webBrowser: WebBrowser,
        });
        trackOAuthBrowserResult({
          launch: launchMeta,
          provider: 'google',
          resultType: result.type,
        });
        if (result.type !== 'success' || !result.url) {
          set({ isLoading: false });
          const isCancelled =
            result.type === 'cancel' || result.type === 'dismiss';
          if (isCancelled) {
            trackOAuthCancelled({
              cancelStage: 'browser_cancelled',
              errorCode: result.type,
              launch: launchMeta,
              provider: 'google',
              resultType: result.type,
            });
            return { success: false, error: CANCELLED_SIGN_IN_MESSAGE };
          }
          trackOAuthFailed({
            errorCode: result.type,
            failureStage: 'browser_result',
            launch: launchMeta,
            provider: 'google',
            resultType: result.type,
          });
          return { success: false, error: `Login failed: ${result.type}` };
        }

        const { params, errorCode } = getOAuthQueryParams(result.url);
        if (errorCode) {
          set({ isLoading: false });
          if (errorCode === 'access_denied') {
            trackOAuthCancelled({
              cancelStage: 'provider_cancelled',
              errorCode,
              launch: launchMeta,
              provider: 'google',
              resultType: result.type,
            });
            return { success: false, error: CANCELLED_SIGN_IN_MESSAGE };
          }
          trackOAuthFailed({
            errorCode,
            failureStage: 'provider_error',
            launch: launchMeta,
            provider: 'google',
            resultType: result.type,
          });
          return {
            success: false,
            error: params.error_description || errorCode,
          };
        }
        const code = params.code;
        if (!code) {
          set({ isLoading: false });
          trackOAuthFailed({
            failureStage: 'missing_code',
            launch: launchMeta,
            provider: 'google',
            resultType: result.type,
          });
          return {
            success: false,
            error: 'No authorization code received from Google',
          };
        }

        const { data: sessionData, error: sessionError } =
          await exchangeOAuthCodeSingleFlight(code);
        if (sessionError) {
          set({ isLoading: false });
          trackOAuthFailed({
            errorCode: sessionError.code,
            failureStage: 'code_exchange',
            launch: launchMeta,
            provider: 'google',
            resultType: result.type,
          });
          Alert.alert('Sign-In Error', sessionError.message);
          return { success: false, error: sessionError.message };
        }

        const establishedSession = sessionData.session ?? null;
        const authenticatedUser =
          establishedSession?.user ?? sessionData.user ?? null;
        if (!authenticatedUser) {
          set({ isLoading: false });
          trackOAuthFailed({
            failureStage: 'missing_user',
            launch: launchMeta,
            provider: 'google',
            resultType: result.type,
          });
          return {
            success: false,
            error: 'Unable to complete sign-in. Please try again.',
          };
        }

        await syncAuthenticatedState({
          merchantId: get().merchantId,
          session: establishedSession,
          set,
          user: authenticatedUser,
        });
        trackOAuthSucceeded({
          coldStart: false,
          launch: launchMeta,
          provider: 'google',
        });
        set({ isLoading: false });
        return { success: true };
      } catch (error) {
        log.error('Google sign-in error:', error);
        trackOAuthFailed({
          errorCode: extractSafeOAuthErrorCode(error),
          failureStage: 'unexpected',
          launch: launchMeta,
          provider: 'google',
        });
        set({ isLoading: false });
        return {
          success: false,
          error:
            error instanceof Error ? error.message : 'Google sign-in failed',
        };
      }
    },
    signInWithApple: createAppleOAuthAction(set, get),
  };
}
