import {
  getPostHog,
  identifyUser,
  resetUser,
  trackEvent,
} from './analytics-core';
import { santaEvents } from './santa-events';
import { storefrontMeasurement } from './storefront-measurement';

jest.mock('./analytics-core', () => ({
  identifyUser: jest.fn(),
  resetUser: jest.fn(),
  getPostHog: jest.fn(),
  trackEvent: jest.fn(),
}));
beforeEach(() => jest.clearAllMocks());
it('keeps one active listener through hydration, clearing a stale identity before the session event', async () => {
  let distinct = 'old';
  jest.mocked(resetUser).mockImplementation(() => {
    distinct = 'anon';
  });
  jest.mocked(identifyUser).mockImplementation((id) => {
    distinct = id;
  });
  const client = {
    ready: async () => undefined,
    getDistinctId: () => distinct,
    getAnonymousId: () => 'anon',
  };
  jest
    .mocked(getPostHog)
    .mockReturnValue(client as unknown as ReturnType<typeof getPostHog>);
  let switchAccount: ((s: unknown) => void) | undefined;
  const dispose = jest.fn();
  const subscribe = jest.fn((listener: (s: unknown) => void) => {
    switchAccount = listener;
    return dispose;
  });
  const user = { id: 'new' };
  const store = {
    getState: () => ({ user, session: { user }, isInitialized: true }),
    subscribe,
  } as unknown as Parameters<typeof storefrontMeasurement.start>[0];
  storefrontMeasurement.start(store);
  storefrontMeasurement.start(store);
  await Promise.resolve();
  expect(subscribe).toHaveBeenCalledTimes(2);
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(resetUser).toHaveBeenCalledTimes(1);
  expect(identifyUser).toHaveBeenCalledWith('new');
  expect(trackEvent).toHaveBeenCalledWith('storefront_session_started');
  const done = santaEvents.completion(
    'santa_letter_submitted',
    'savings',
    'new'
  );
  done();
  expect(trackEvent).toHaveBeenCalledWith(
    'santa_letter_submitted',
    { surface: 'savings' },
    { flush: true }
  );
  jest.mocked(trackEvent).mockClear();
  const late = santaEvents.completion(
    'santa_letter_submitted',
    'savings',
    'new'
  );
  const save = santaEvents.completion('santa_letter_draft_saved', 'chat');
  switchAccount?.({ session: null, user: null });
  expect(resetUser).toHaveBeenCalledTimes(2);
  switchAccount?.({ session: { user }, user });
  expect(identifyUser).toHaveBeenCalledTimes(2);
  late();
  save();
  expect(trackEvent).not.toHaveBeenCalled();
});
