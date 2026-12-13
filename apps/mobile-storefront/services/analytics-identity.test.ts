import { initAnalytics, trackEvent, trackScreen } from './analytics-core';
import { captureSantaLink } from './capture-santa-link';
import { storefrontMeasurement } from './storefront-measurement';

let mockDistinct = 'old';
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
      mockDistinct = 'anon';
    },
    identify: (id: string) => {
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
  const store = {
    getState: () => ({ session: { user }, user }),
    subscribe: (listener: (state: unknown) => void) => {
      void Promise.resolve().then(() =>
        listener({ session: null, user: null })
      );
      return jest.fn();
    },
  } as unknown as Parameters<typeof storefrontMeasurement.start>[0];
  captureSantaLink(params);
  const initialized = initAnalytics((release) =>
    storefrontMeasurement.start(store, release)
  );
  trackScreen('Santa');
  trackEvent('santa_letter_opened');
  expect(seen).toEqual([]);
  expect(mockScreen).not.toHaveBeenCalled();
  ready();
  await initialized;
  expect(seen).toEqual(['current', 'current', 'current']);
  expect(mockCapture.mock.calls.map((call) => call[0])).toEqual([
    'santa_campaign_opened',
    'santa_letter_opened',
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
