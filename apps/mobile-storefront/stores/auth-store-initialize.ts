import { createLogger } from '../lib/logger';
import { getStoredPushToken } from '../lib/push-token-storage';
import { clearQueryCachePreservingObservers } from '../lib/query-cache-observer-safety';
import { queryClient } from '../lib/query-client';
import { supabase } from '../lib/supabase';
import type { AuthStoreGet, AuthStoreSet } from './auth-store.types';
import { clearLocalAndDeactivatePushToken } from './auth-store-push';
import {
  resolveStartupMerchantId,
  resolveStartupSession,
} from './auth-store-startup-resolvers';
import { syncAuthenticatedState } from './auth-store-sync';
import { useCartStore } from './cart-store';
import { clearDeviceCartForAccountTeardown } from './clear-device-cart';
import { useComparisonStore } from './comparison-store';
import { useQuizStore } from './quiz-store';
import { useSavedStore } from './saved-store';

const log = createLogger('AuthStore');

function deferAuthStateChange(work: () => Promise<void>) {
  setTimeout(() => {
    void work().catch((authListenerError: unknown) => {
      log.error('Error in auth state change handler:', authListenerError);
    });
  }, 0);
}

export function createInitializeAction({
  configuredMerchantId,
  get,
  merchantSlug,
  set,
}: {
  configuredMerchantId?: string;
  get: AuthStoreGet;
  merchantSlug: string;
  set: AuthStoreSet;
}) {
  return async () => {
    const state = get();
    if (state._initializationInProgress || state.isInitialized) {
      log.debug('Initialize already in progress or completed, skipping');
      return;
    }

    const initGen = Math.max(Date.now(), state._initGen + 1);
    set({ _initializationInProgress: true, _initGen: initGen });

    try {
      set({ isLoading: true, error: null });
      if (!get()._authSubscription) {
        const { data: authListener } = supabase.auth.onAuthStateChange(
          (event, session) => {
            if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') {
              set({ _initGen: Math.max(Date.now(), get()._initGen + 1) });
            }
            const { merchantId, user: previousUser } = get();
            deferAuthStateChange(async () => {
              const retireDeviceCartSafely = async () => {
                try {
                  await clearDeviceCartForAccountTeardown();
                } catch {
                  log.error(
                    'Failed to retire cart device during auth transition'
                  );
                  if (typeof useCartStore.setState === 'function') {
                    useCartStore.setState({
                      items: [],
                      lineSequence: 0,
                      cartWideNegotiationActive: false,
                    });
                  }
                }
              };
              if (event === 'SIGNED_IN' && session?.user) {
                if (previousUser?.id && previousUser.id !== session.user.id) {
                  // The Supabase JWT has already switched: fence the old
                  // identity synchronously so no screen or store can act
                  // as the previous account while retirement (a network
                  // revocation) is awaited, then hydrate the new one.
                  set({
                    customer: null,
                    isLoading: true,
                    session: null,
                    user: null,
                  });
                  await retireDeviceCartSafely();
                }
                // Only wipe quiz state on an actual account SWITCH. SIGNED_IN also
                // fires on same-user session re-establishment / token refresh —
                // resetting then would kick a shopper out of an in-progress quiz.
                if (previousUser?.id !== session.user.id) {
                  useQuizStore.getState().reset();
                }
                if (get()._initializationInProgress) {
                  set({
                    isLoading: false,
                    isInitialized: true,
                    _initializationInProgress: false,
                  });
                }
                await syncAuthenticatedState({
                  merchantId: get().merchantId ?? merchantId,
                  session,
                  set,
                  user: session.user,
                });
                const guestCartItems = useCartStore.getState().items;
                if (guestCartItems.length > 0) {
                  log.info(
                    `Cart sync: ${guestCartItems.length} items preserved after login`
                  );
                }
              } else if (event === 'SIGNED_OUT') {
                // Teardown invalidates callbacks synchronously; offline retirement stays in secure storage.
                await retireDeviceCartSafely();
                const storedToken = await getStoredPushToken();
                await clearLocalAndDeactivatePushToken(storedToken);
                useSavedStore.getState().clearSaved();
                useComparisonStore.getState().clearComparison();
                useQuizStore.getState().reset();
                set({
                  user: null,
                  session: null,
                  customer: null,
                  isLoading: false,
                  isInitialized: true,
                  _initializationInProgress: false,
                });
                clearQueryCachePreservingObservers(queryClient);
              } else if (event === 'TOKEN_REFRESHED' && session) {
                set({ session });
              }
            });
          }
        );
        set({ _authSubscription: authListener });
      }
      const merchantPromise = resolveStartupMerchantId(
        configuredMerchantId,
        merchantSlug
      ).then((merchantId) => {
        const current = get();
        if (
          current._authSubscription !== null &&
          (current._initGen === initGen ||
            (merchantId !== null && !current.merchantId))
        ) {
          set({ merchantId });
          if (
            merchantId !== null &&
            current._initGen !== initGen &&
            current.user &&
            current.session &&
            !current.customer
          ) {
            const activeGen = current._initGen;
            void syncAuthenticatedState({
              getInitGen: () => get()._initGen,
              initGen: activeGen,
              merchantId,
              session: current.session,
              set,
              skipImmediateState: true,
              user: current.user,
            });
          }
        }
        return merchantId;
      });
      const [merchantOutcome, sessionOutcome] = await Promise.allSettled([
        merchantPromise,
        resolveStartupSession(get, initGen),
      ]);
      if (get()._initGen !== initGen) return;

      if (merchantOutcome.status === 'rejected') {
        throw merchantOutcome.reason;
      }
      if (sessionOutcome.status === 'rejected') {
        throw sessionOutcome.reason;
      }

      const resolvedMerchantId = merchantOutcome.value;
      const session = sessionOutcome.value;

      if (session?.user) {
        set({
          user: session.user,
          session,
          customer: null,
          isLoading: false,
          isInitialized: true,
        });
        if (resolvedMerchantId) {
          void syncAuthenticatedState({
            getInitGen: () => get()._initGen,
            initGen,
            merchantId: resolvedMerchantId,
            session,
            set,
            skipImmediateState: true,
            user: session.user,
          });
        }
      } else {
        set({
          user: null,
          session: null,
          customer: null,
          isLoading: false,
          isInitialized: true,
        });
      }

      set({
        _initializationInProgress: false,
      });
    } catch (error) {
      if (get()._initGen !== initGen) return;
      log.error('Auth initialization error:', error);
      set({
        error: error instanceof Error ? error.message : 'Failed to initialize',
        isLoading: false,
        isInitialized: true,
        _initializationInProgress: false,
      });
    }
  };
}

export function createCleanupAction(set: AuthStoreSet, get: AuthStoreGet) {
  return () => {
    set({ _initGen: Date.now(), _initializationInProgress: false });
    const state = get();
    if (state._authSubscription?.subscription) {
      log.debug('Cleaning up auth subscription');
      state._authSubscription.subscription.unsubscribe();
      set({ _authSubscription: null });
    }
  };
}
