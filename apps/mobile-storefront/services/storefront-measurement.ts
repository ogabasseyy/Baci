import type { AuthState } from '@/stores/auth-store.types';
import {
  getPostHog,
  identifyUser,
  resetUser,
  trackEvent,
} from './analytics-core';

function syncAccount(previous: string | null, current: string | null) {
  if (previous === current) return current;
  if (previous) resetUser();
  if (current) identifyUser(current);
  return current;
}

// Use only the authenticated UUID. Never identify from a deep link, email,
// stale customer profile, or a session belonging to a different user.
function authenticatedAccount({
  session,
  user,
}: Pick<AuthState, 'session' | 'user'>) {
  return session && user && !user.is_anonymous && session.user.id === user.id
    ? user.id
    : null;
}
type AccountStore = {
  getState: () => AuthState;
  subscribe: (listener: (state: AuthState) => void) => () => void;
};
// Replace the identity snapshot even on an A -> guest -> A transition.
let account: { id: string | null } = { id: null };
let generation = 0;
let unsubscribe: (() => void) | undefined;
function startAccountMeasurement(store: AccountStore, release?: () => void) {
  const attempt = ++generation;
  account = { id: null };
  unsubscribe?.();
  unsubscribe = undefined;
  const client = getPostHog();
  if (!client) return Promise.resolve(false);
  return client
    .ready()
    .then(() => {
      if (attempt !== generation || getPostHog() !== client) return false;
      const persisted = client.getDistinctId();
      let previous = persisted === client.getAnonymousId() ? null : persisted;
      const sync = (state: AuthState) => {
        try {
          const next = authenticatedAccount(state);
          if (account.id !== next) account = { id: next };
          previous = syncAccount(previous, next);
        } catch {
          // Telemetry must never interrupt authentication.
        }
      };
      sync(store.getState());
      if (client.getDistinctId() !== (account.id ?? client.getAnonymousId()))
        return false;
      unsubscribe = store.subscribe(sync);
      trackEvent('storefront_session_started');
      // Drain in the same turn as identification, before any queued sign-out.
      release?.();
      return true;
    })
    .catch(() => false);
}

export const storefrontMeasurement = {
  start: startAccountMeasurement,
  get account(): Readonly<{ id: string | null }> {
    return account;
  },
};
