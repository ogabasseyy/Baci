import { initAnalytics, trackEvent, trackScreen } from './analytics-core';
import { captureSantaLink } from './capture-santa-link';
import { santaEvents } from './santa-events';
import { storefrontMeasurement } from './storefront-measurement';

let mockDistinct = 'old';
let mockFailure = '';
const mockCapture = jest.fn();
const mockScreen = jest.fn();
const mockReady = jest.fn();
jest.mock('expo-constants', () => ({
  expoConfig: { extra: { posthogApiKey: 'test' } },
}));
jest.mock('posthog-react-native', () =>
  jest.fn().mockImplementation(() => ({
    capture: mockCapture,
    screen: mockScreen,
    register: jest.fn(),
    ready: mockReady,
    flush: jest.fn(),
    reset: () => {
      if (mockFailure === 'reset') throw new Error('failed reset');
      mockDistinct = 'anon';
    },
    identify: (id: string) => {
      if (mockFailure === 'identify') throw new Error('failed identify');
      mockDistinct = id;
    },
    getDistinctId: () => mockDistinct,
    getAnonymousId: () => 'anon',
  }))
);
const params = {
  utm_source: 'ogabassey',
  utm_medium: 'email',
  utm_campaign: 'santa_2026',
  utm_content: '1a_02c0b105',
};
it('holds a cold link and events during hydration until the restored account replaces the previous one', async () => {
  let ready!: () => void;
  mockReady.mockReturnValue(
    new Promise<void>((resolve) => {
      ready = resolve;
    })
  );
  const seen: string[] = [];
  mockCapture.mockImplementation(() => seen.push(mockDistinct));
  const user = { id: 'current' };
  let signOut!: () => void;
  const store = {
    getState: () => ({ session: { user }, user }),
    subscribe: (listener: (state: unknown) => void) => {
      signOut = () => listener({ session: null, user: null });
      return jest.fn();
    },
  } as unknown as Parameters<typeof storefrontMeasurement.start>[0];
  captureSantaLink(params);
  const initialized = initAnalytics((release) =>
    storefrontMeasurement.start(store, release)
  );
  trackScreen('Santa');
  trackEvent('santa_letter_opened');
  santaEvents.completion('santa_savings_enrolled', 'savings', 'current')();
  expect(seen).toEqual([]);
  expect(mockScreen).not.toHaveBeenCalled();
  ready();
  void Promise.resolve().then(signOut);
  await initialized;
  expect(seen).toEqual(['current', 'current', 'current', 'current']);
  expect(mockCapture.mock.calls.map((call) => call[0])).toEqual([
    'santa_campaign_opened',
    'santa_letter_opened',
    'santa_savings_enrolled',
    'storefront_session_started',
  ]);
  expect(mockScreen).toHaveBeenCalledTimes(1);
});
it('fails closed when identity hydration fails and discards pending events', async () => {
  mockCapture.mockClear();
  const initialized = initAnalytics(async () => {
    throw new Error('offline');
  });
  captureSantaLink(params);
  await initialized;
  captureSantaLink(params);
  await initAnalytics();
  expect(mockCapture).not.toHaveBeenCalled();
});

it('discards the previous account’s pending completions if auth changes during hydration', async () => {
  mockCapture.mockClear();
  let change!: (state: unknown) => void;
  const auth = (id: string) => ({ user: { id }, session: { user: { id } } });
  const store = {
    getState: () => auth('a'),
    subscribe: (listener: (state: unknown) => void) => {
      change = listener;
      return jest.fn();
    },
  } as unknown as Parameters<typeof storefrontMeasurement.start>[0];
  mockReady.mockResolvedValue(undefined);
  const started = initAnalytics((release) =>
    storefrontMeasurement.start(store, release)
  );
  const late = santaEvents.completion('santa_letter_submitted', 'savings', 'a');
  santaEvents.completion('santa_savings_enrolled', 'savings', 'a')();
  change(auth('b'));
  const current = santaEvents.completion(
    'santa_letter_submitted',
    'savings',
    'b'
  );
  await started;
  late();
  current();
  expect(mockDistinct).toBe('b');
  expect(mockCapture.mock.calls.map((call) => call[0])).toEqual([
    'storefront_session_started',
    'santa_letter_submitted',
  ]);
});

it.each([
  'reset',
  'identify',
])('blocks events on failed %s and retries on the next auth notification', async (failure) => {
  let change!: (state: unknown) => void;
  const auth = (id: string) => ({ user: { id }, session: { user: { id } } });
  const store = {
    getState: () => auth('a'),
    subscribe: (listener: (state: unknown) => void) => {
      change = listener;
      return jest.fn();
    },
  } as unknown as Parameters<typeof storefrontMeasurement.start>[0];
  mockReady.mockResolvedValue(undefined);
  await initAnalytics((release) => storefrontMeasurement.start(store, release));
  mockCapture.mockClear();
  mockFailure = failure;
  change(auth('b'));
  captureSantaLink(params);
  mockFailure = '';
  expect(mockCapture).not.toHaveBeenCalled();
  change(auth('b'));
  expect(mockDistinct).toBe('b');
  captureSantaLink(params);
  expect(mockCapture).toHaveBeenCalledTimes(1);
});
