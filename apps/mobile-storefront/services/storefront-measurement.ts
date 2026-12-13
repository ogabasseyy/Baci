import { santaEmailAttribution } from '@baci/shared/lib/santa-holiday';
import type { AuthState } from '@/stores/auth-store.types';
import {
  getPostHog,
  identifyUser,
  resetUser,
  trackEvent,
} from './analytics-core';

export function syncAccount(previous: string | null, current: string | null) {
  if (previous === current) return current;
  if (previous) resetUser();
  if (current) identifyUser(current);
  return current;
}

// Use only the authenticated UUID. Never identify from a deep link, email,
// stale customer profile, or a session belonging to a different user.
export function authenticatedAccount({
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
let generation = 0;
let unsubscribe: (() => void) | undefined;
export function startAccountMeasurement(store: AccountStore) {
  const attempt = ++generation;
  unsubscribe?.();
  unsubscribe = undefined;
  const client = getPostHog();
  if (!client) return;
  void client
    .ready()
    .then(() => {
      if (attempt !== generation || getPostHog() !== client) return;
      const persisted = client.getDistinctId();
      let previous = persisted === client.getAnonymousId() ? null : persisted;
      const sync = (state: AuthState) => {
        try {
          previous = syncAccount(previous, authenticatedAccount(state));
        } catch {
          // Telemetry must never interrupt authentication.
        }
      };
      sync(store.getState());
      unsubscribe = store.subscribe(sync);
      trackEvent('storefront_session_started');
    })
    .catch(() => undefined);
}
type SantaEvent =
  | 'santa_chat_opened'
  | 'santa_letter_opened'
  | 'santa_letter_draft_saved'
  | 'santa_letter_submitted'
  | 'santa_savings_enrolled';
export function recordSanta(
  event: SantaEvent,
  surface: 'chat' | 'savings' = 'chat'
) {
  try {
    trackEvent(event, { surface }, { flush: true });
  } catch {
    // A completed save, submission or enrolment must stay successful offline.
  }
}
export function captureSantaLink(params: Record<string, unknown>) {
  const source = santaEmailAttribution(params);
  if (!source) return;
  try {
    trackEvent('santa_campaign_opened', source, { flush: true });
  } catch {
    /* A link must work even if analytics cannot initialize. */
  }
}
