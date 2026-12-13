import type { AuthState } from '@/stores/auth-store.types';
import {
  getPostHog,
  identifyUser,
  resetUser,
  trackEvent,
} from './analytics-core';
import { clearPendingAnalyticsEvents } from './pending-analytics-events';

function syncAccount(previous: string | null, current: string | null) {
  if (previous === current) return;
  if (previous) resetUser();
  if (current) identifyUser(current);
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
  unsubscribe?.();
  unsubscribe = undefined;
  // Auth controls which completions may be counted, even while the SDK loads.
  account = { id: authenticatedAccount(store.getState()) };
  const client = getPostHog();
  if (!client) return Promise.resolve(false);
  let hydrated = false;
  unsubscribe = store.subscribe((state) => {
    if (attempt !== generation || getPostHog() !== client) return;
    try {
      const next = authenticatedAccount(state);
      if (next === account.id) return;
      const previous = account.id;
      account = { id: next };
      if (hydrated) syncAccount(previous, next);
      else clearPendingAnalyticsEvents();
    } catch {
      // Telemetry must never interrupt authentication.
    }
  });
  return client
    .ready()
    .then(() => {
      if (attempt !== generation || getPostHog() !== client) return false;
      const persisted = client.getDistinctId();
      syncAccount(
        persisted === client.getAnonymousId() ? null : persisted,
        account.id
      );
      if (client.getDistinctId() !== (account.id ?? client.getAnonymousId()))
        return false;
      hydrated = true;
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
