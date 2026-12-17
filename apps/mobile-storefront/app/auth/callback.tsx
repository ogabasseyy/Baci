import { type Href, router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, StyleSheet } from 'react-native';
import { StorefrontScreenShell } from '@/components/storefront/StorefrontScreenShell';
import { BRAND } from '@/constants/Colors';
import { useTheme } from '@/hooks/useTheme';
import { exchangeOAuthCodeSingleFlight } from '@/lib/auth/oauth-code-exchange';
import {
  extractSafeOAuthErrorCode,
  trackOAuthAttempt,
  trackOAuthCancelled,
  trackOAuthFailed,
  trackOAuthSucceeded,
} from '@/lib/auth/oauth-telemetry';
import { createLogger } from '@/lib/logger';
import { supabase } from '@/lib/supabase';

const log = createLogger('AuthCallback');
const callbackDestinations = new Map<string, Href>([
  ['/account', '/(tabs)/account'],
  ['/(tabs)/account', '/(tabs)/account'],
  ['/wallet', '/(tabs)/wallet'],
  ['/(tabs)/wallet', '/(tabs)/wallet'],
]);

function getSingleParam(value: string | string[] | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function getCallbackDestination(value: string | string[] | undefined): Href {
  if (typeof value !== 'string') return '/';

  try {
    const path = decodeURIComponent(value);
    return callbackDestinations.get(path) ?? '/';
  } catch {
    return '/';
  }
}

/**
 * OAuth PKCE Callback Route (`ogabassey://auth/callback`)
 *
 * Coordinates with `signInWithGoogle` via `exchangeOAuthCodeSingleFlight` so:
 * - Warm redirects share the in-flight code exchange instead of racing a timer
 *   or double-exchanging a single-use PKCE authorization code.
 * - Cold-start redirects (after Android/HiOS kills the backgrounded app during
 *   browser login) exchange the `?code=...` directly using the persisted PKCE
 *   verifier in SecureStore and hydrate the auth store before routing.
 */
export default function AuthCallback() {
  const { code, error, error_code, error_description, errorCode, returnTo } =
    useLocalSearchParams<{
      code?: string | string[];
      error?: string | string[];
      error_code?: string | string[];
      error_description?: string | string[];
      errorCode?: string | string[];
      returnTo?: string | string[];
    }>();
  const { colors } = useTheme();

  useEffect(() => {
    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    async function completeCallbackAndRedirect() {
      const resolvedErrorCode =
        getSingleParam(errorCode) ??
        getSingleParam(error) ??
        getSingleParam(error_code);
      const providerError =
        resolvedErrorCode ?? getSingleParam(error_description);

      if (providerError) {
        if (resolvedErrorCode === 'access_denied') {
          trackOAuthCancelled({
            cancelStage: 'provider_cancelled',
            coldStart: true,
            errorCode: resolvedErrorCode,
            provider: 'google',
          });
        } else {
          trackOAuthFailed({
            coldStart: true,
            errorCode: providerError,
            failureStage: 'provider_error',
            provider: 'google',
          });
        }
        router.replace('/auth/login');
        return;
      }

      const authCode = getSingleParam(code);
      if (authCode) {
        trackOAuthAttempt({ entryPoint: 'callback', provider: 'google' });
        try {
          const {
            data,
            error: exchangeError,
            joinedExisting,
          } = await exchangeOAuthCodeSingleFlight(authCode);

          if (cancelled) return;

          const authenticatedUser = data.session?.user ?? data.user ?? null;
          if (!exchangeError && authenticatedUser) {
            if (!joinedExisting) {
              const [{ useAuthStore }, { syncAuthenticatedState }] =
                await Promise.all([
                  import('@/stores/auth-store'),
                  import('@/stores/auth-store-sync'),
                ]);
              if (cancelled) return;
              await syncAuthenticatedState({
                merchantId: useAuthStore.getState().merchantId,
                session: data.session,
                set: useAuthStore.setState,
                user: authenticatedUser,
              });
              trackOAuthSucceeded({ coldStart: true, provider: 'google' });
            }
            if (!cancelled) {
              router.replace(getCallbackDestination(returnTo));
            }
            return;
          }

          if (!joinedExisting) {
            trackOAuthFailed({
              coldStart: true,
              errorCode: exchangeError?.code,
              failureStage: exchangeError ? 'code_exchange' : 'missing_user',
              provider: 'google',
            });
          }
          log.warn('OAuth callback code exchange failed, returning to login');
          router.replace('/auth/login');
          return;
        } catch (err) {
          if (cancelled) return;
          trackOAuthFailed({
            coldStart: true,
            errorCode: extractSafeOAuthErrorCode(err),
            failureStage: 'unexpected',
            provider: 'google',
          });
          log.warn(
            'OAuth callback threw unexpectedly, returning to login',
            err
          );
          router.replace('/auth/login');
          return;
        }
      }

      // Fallback when navigated here without a code param: give any active
      // auth flow a brief window to commit the session before checking.
      await new Promise<void>((resolve) => {
        timeoutId = setTimeout(resolve, 500);
      });

      if (cancelled) return;

      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (cancelled) return;

      if (session) {
        router.replace(getCallbackDestination(returnTo));
      } else {
        log.warn('No session found on callback route, returning to login');
        router.replace('/auth/login');
      }
    }

    void completeCallbackAndRedirect();

    return () => {
      cancelled = true;
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    };
  }, [code, error, error_code, error_description, errorCode, returnTo]);

  return (
    <StorefrontScreenShell
      style={[styles.container, { backgroundColor: colors.background }]}
    >
      <ActivityIndicator size="large" color={BRAND.primary} />
    </StorefrontScreenShell>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
