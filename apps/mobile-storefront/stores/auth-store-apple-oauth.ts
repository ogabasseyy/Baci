import { createLogger } from '../lib/logger';
import { supabase } from '../lib/supabase';
import type { AuthStoreGet, AuthStoreSet } from './auth-store.types';
import { syncAuthenticatedState } from './auth-store-sync';

const log = createLogger('AuthStore');
const CANCELLED_SIGN_IN_MESSAGE = 'Sign in was cancelled';

/**
 * Creates the Apple OAuth sign-in action for the storefront auth store.
 */
export function createAppleOAuthAction(set: AuthStoreSet, get: AuthStoreGet) {
  return async () => {
    try {
      set({ isLoading: true, error: null });
      const AppleAuthentication = await import('expo-apple-authentication');
      const isAvailable = await AppleAuthentication.isAvailableAsync();
      if (!isAvailable) {
        throw new Error('Apple Authentication is not available on this device');
      }

      const credential = await AppleAuthentication.signInAsync({
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
      });
      if (!credential.identityToken) {
        throw new Error('Apple Sign-In failed: No identity token received');
      }

      const fullName = credential.fullName
        ? `${credential.fullName.givenName || ''} ${credential.fullName.familyName || ''}`.trim()
        : null;
      const { data, error } = await supabase.auth.signInWithIdToken({
        provider: 'apple',
        token: credential.identityToken,
      });
      if (error) {
        set({ error: error.message, isLoading: false });
        return { success: false, error: error.message };
      }

      const authenticatedSession = data.session ?? null;
      const authenticatedUser = authenticatedSession?.user ?? data.user ?? null;
      if (!authenticatedUser) {
        set({ isLoading: false });
        return {
          success: false,
          error: 'Unable to complete sign-in. Please try again.',
        };
      }

      await syncAuthenticatedState({
        merchantId: get().merchantId,
        session: authenticatedSession,
        set,
        user: authenticatedUser,
      });
      if (fullName && data.user && !data.user.user_metadata?.full_name) {
        await supabase.auth.updateUser({ data: { full_name: fullName } });
        const { merchantId } = get();
        if (merchantId && data.user.email) {
          const { error: rpcError } = await supabase.rpc(
            'upsert_customer_on_auth',
            {
              p_merchant_id: merchantId,
              p_user_id: data.user.id,
              p_email: data.user.email,
              p_full_name: fullName,
              p_phone: null,
            }
          );
          if (rpcError) {
            log.warn('Failed to upsert customer after Apple auth:', {
              merchantId,
              userId: data.user.id,
              error: rpcError.message,
            });
          }
        }
      }

      set({ isLoading: false });
      return { success: true };
    } catch (error) {
      if (
        error instanceof Error &&
        'code' in error &&
        (error as Error & { code: string }).code === 'ERR_REQUEST_CANCELED'
      ) {
        set({ isLoading: false });
        return { success: false, error: CANCELLED_SIGN_IN_MESSAGE };
      }
      const message =
        error instanceof Error ? error.message : 'Failed to sign in with Apple';
      log.error('Apple sign-in error:', error);
      set({ error: message, isLoading: false });
      return { success: false, error: message };
    }
  };
}
