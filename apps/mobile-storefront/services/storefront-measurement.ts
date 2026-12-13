import type { AuthState } from '@/stores/auth-store.types';
import {
  getPostHog,
  identifyUser,
  resetUser,
  trackEvent,
} from './analytics-core';
import { clearPendingAnalyticsEvents } from './pending-analytics-events';

function syncAccount(
  client: NonNullable<ReturnType<typeof getPostHog>>,
  current: string | null
) {
  try {
    const persisted = client.getDistinctId();
    if (persisted !== current && persisted !== client.getAnonymousId()) {
      resetUser();
      // A failed reset must never link two signed-in users.
      if (client.getDistinctId() !== client.getAnonymousId()) return false;
    }
    if (current && client.getDistinctId() !== current) identifyUser(current);
    return client.getDistinctId() === (current ?? client.getAnonymousId());
  } catch {
    return false;
  }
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
function startAccountMeasurement(
  store: AccountStore,
  setDelivery?: (allowed: boolean) => void
) {
  const attempt = ++generation;
  unsubscribe?.();
  unsubscribe = undefined;
  // Auth controls which completions may be counted, even while the SDK loads.
  account = { id: authenticatedAccount(store.getState()) };
  const client = getPostHog();
  if (!client) return Promise.resolve(false);
  let hydrated = false;
  let bound = false;
  unsubscribe = store.subscribe((state) => {
    if (attempt !== generation || getPostHog() !== client) return;
    try {
      const next = authenticatedAccount(state);
      if (next !== account.id) {
        account = { id: next };
        bound = false;
        if (!hydrated) clearPendingAnalyticsEvents();
      }
      if (hydrated && !bound) {
        bound = syncAccount(client, next);
        setDelivery?.(bound);
      }
    } catch {
      // Telemetry must never interrupt authentication.
    }
  });
  return client
    .ready()
    .then(() => {
      if (attempt !== generation || getPostHog() !== client) return false;
      hydrated = true;
      bound = syncAccount(client, account.id);
      if (!bound) return false;
      trackEvent('storefront_session_started');
      // Drain in the same turn as identification, before any queued sign-out.
      setDelivery?.(true);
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
