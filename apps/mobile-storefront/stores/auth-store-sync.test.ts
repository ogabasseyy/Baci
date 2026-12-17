import type { Session, User } from '@supabase/supabase-js';
import { hydrateCustomer } from './auth-customer-hydration';
import { syncAuthenticatedState } from './auth-store-sync';

jest.mock('./auth-customer-hydration', () => ({ hydrateCustomer: jest.fn() }));
const hydrate = jest.mocked(hydrateCustomer);
const user = { id: 'shopper' } as User;
const session = { user } as Session;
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
