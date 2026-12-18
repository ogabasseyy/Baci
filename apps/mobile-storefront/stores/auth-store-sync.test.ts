import type { Session, User } from '@supabase/supabase-js';
import { hydrateCustomer } from './auth-customer-hydration';
import { syncAuthenticatedState } from './auth-store-sync';

jest.mock('./auth-customer-hydration', () => ({ hydrateCustomer: jest.fn() }));
const hydrate = jest.mocked(hydrateCustomer);
const user: User = {
  id: 'shopper',
  aud: 'authenticated',
  created_at: '2026-01-01T00:00:00Z',
  app_metadata: {},
  user_metadata: {},
};
const session: Session = {
  user,
  access_token: 'test-access',
  refresh_token: 'test-refresh',
  token_type: 'bearer',
  expires_in: 3600,
};
const input = { user, session, merchantId: 'store', set: jest.fn() };
beforeEach(() => {
  hydrate.mockReset().mockResolvedValue(null);
});
it('shares the in-flight customer read between session handoff and auth listener, then releases it', async () => {
  await Promise.all([
    syncAuthenticatedState(input),
    syncAuthenticatedState(input),
  ]);
  expect(hydrate).toHaveBeenCalledTimes(1);
  await syncAuthenticatedState(input);
  expect(hydrate).toHaveBeenCalledTimes(2);
});
it('keeps other sessions, users, merchants and startup generations independent', async () => {
  await Promise.all(
    [
      input,
      { ...input, session: { ...session } },
      { ...input, user: { ...user, id: 'other' } },
      { ...input, merchantId: 'other' },
      { ...input, initGen: 1, getInitGen: () => 1 },
    ].map(syncAuthenticatedState)
  );
  expect(hydrate).toHaveBeenCalledTimes(5);
});
