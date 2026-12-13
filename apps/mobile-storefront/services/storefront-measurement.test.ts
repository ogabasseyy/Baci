import {
  getPostHog,
  identifyUser,
  resetUser,
  trackEvent,
} from './analytics-core';
import {
  captureSantaLink,
  recordSanta,
  startAccountMeasurement,
  syncAccount,
} from './storefront-measurement';

jest.mock('./analytics-core', () => ({
  identifyUser: jest.fn(),
  resetUser: jest.fn(),
  getPostHog: jest.fn(),
  trackEvent: jest.fn(),
}));
beforeEach(() => jest.clearAllMocks());
it('identifies once, resets on account switch or sign out and leaves guests anonymous', () => {
  let previous = syncAccount(null, 'one');
  previous = syncAccount(previous, 'one');
  expect(identifyUser).toHaveBeenCalledTimes(1);
  expect(identifyUser).toHaveBeenCalledWith('one');
  previous = syncAccount(previous, 'two');
  expect(resetUser).toHaveBeenCalledTimes(1);
  expect(syncAccount(previous, null)).toBeNull();
  expect(resetUser).toHaveBeenCalledTimes(2);
  syncAccount(null, null);
  expect(identifyUser).toHaveBeenCalledTimes(2);
});
it('recognizes campaign batches and drops arbitrary search parameters', () => {
  const params = {
    utm_source: 'ogabassey',
    utm_medium: 'email',
    utm_campaign: 'santa_2026',
    utm_content: '1a_02c0b105',
    token: 'private',
  };
  captureSantaLink(params);
  captureSantaLink({ ...params, utm_content: 'private' });
  captureSantaLink({ ...params, utm_source: 'other' });
  expect(trackEvent).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(jest.mocked(trackEvent).mock.calls)).not.toContain(
    'private'
  );
  expect(trackEvent).toHaveBeenCalledWith(
    'santa_campaign_opened',
    expect.objectContaining({ utm_content: params.utm_content }),
    { flush: true }
  );
});
it('records no letter content and never fails a customer action', () => {
  recordSanta('santa_letter_submitted', 'chat');
  expect(trackEvent).toHaveBeenCalledWith(
    'santa_letter_submitted',
    { surface: 'chat' },
    { flush: true }
  );
  jest.mocked(trackEvent).mockImplementationOnce(() => {
    throw new Error('offline');
  });
  expect(() => recordSanta('santa_letter_draft_saved')).not.toThrow();
});
it('binds just once after hydration, clearing a stale identity before the session event', async () => {
  const client = {
    ready: async () => undefined,
    getDistinctId: () => 'old',
    getAnonymousId: () => 'anon',
  };
  jest
    .mocked(getPostHog)
    .mockReturnValue(client as unknown as ReturnType<typeof getPostHog>);
  const subscribe = jest.fn(() => jest.fn());
  const user = { id: 'new' };
  const store = {
    getState: () => ({ user, session: { user }, isInitialized: true }),
    subscribe,
  } as unknown as Parameters<typeof startAccountMeasurement>[0];
  startAccountMeasurement(store);
  startAccountMeasurement(store);
  await Promise.resolve();
  expect(subscribe).toHaveBeenCalledTimes(1);
  expect(resetUser).toHaveBeenCalledTimes(1);
  expect(identifyUser).toHaveBeenCalledWith('new');
  expect(trackEvent).toHaveBeenCalledWith('storefront_session_started');
});
