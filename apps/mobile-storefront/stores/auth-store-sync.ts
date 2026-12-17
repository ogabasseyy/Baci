import type { Session, User } from '@supabase/supabase-js';
import { createLogger } from '../lib/logger';
import { hydrateCustomer } from './auth-customer-hydration';
import type { AuthStoreSet } from './auth-store.types';

const log = createLogger('AuthStore');

// Supabase notifies SIGNED_IN with the same session it returns to the caller.
// Share only overlapping reads. Never cache a profile or key by a credential.
const pending = new WeakMap<
  Session,
  {
    merchantId: string;
    userId: string;
    set: AuthStoreSet;
    request: ReturnType<typeof hydrateCustomer>;
  }
>();

function loadCustomer(
  session: Session | null,
  set: AuthStoreSet,
  options: Parameters<typeof hydrateCustomer>[0]
) {
  if (
    !session ||
    options.initGen !== undefined ||
    options.getInitGen ||
    session.user?.id !== options.user.id
  )
    return hydrateCustomer(options);
  const current = pending.get(session);
  if (
    current &&
    current.set === set &&
    current.merchantId === options.merchantId &&
    current.userId === options.user.id
  )
    return current.request;
  const request = hydrateCustomer(options).finally(() => {
    if (pending.get(session)?.request === request) pending.delete(session);
  });
  pending.set(session, {
    merchantId: options.merchantId,
    userId: options.user.id,
    set,
    request,
  });
  return request;
}

export async function syncAuthenticatedState({
  getInitGen,
  initGen,
  merchantId,
  session,
  set,
  skipImmediateState = false,
  user,
}: {
  getInitGen?: () => number;
  initGen?: number;
  merchantId: string | null;
  session: Session | null;
  set: AuthStoreSet;
  skipImmediateState?: boolean;
  user: User;
}): Promise<void> {
  const isStale =
    initGen !== undefined &&
    getInitGen !== undefined &&
    getInitGen() !== initGen;

  if (isStale) return;
  if (!skipImmediateState) {
    set({ error: null, isInitialized: true, session, user });
  }

  if (!merchantId) {
    set({ customer: null });
    return;
  }

  try {
    const customer = await loadCustomer(session, set, {
      getInitGen,
      initGen,
      merchantId,
      user,
      useTimeout: false,
    });

    if (
      initGen !== undefined &&
      getInitGen !== undefined &&
      getInitGen() !== initGen
    ) {
      return;
    }

    set({ customer });
  } catch (error) {
    if (
      initGen !== undefined &&
      getInitGen !== undefined &&
      getInitGen() !== initGen
    ) {
      return;
    }

    log.warn('Post-auth customer hydration failed:', error);
    set({ customer: null });
  }
}
