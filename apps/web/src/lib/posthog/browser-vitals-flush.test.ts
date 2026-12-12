// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { browserCapture } from './browser-capture';
import {
  markPostHogBrowserInitialized,
  resetPostHogBrowserInitializedForTests,
} from './browser-state';

const capture = vi.hoisted(() => vi.fn());
vi.mock('posthog-js', () => ({ default: { capture, __loaded: false } }));
afterEach(() => {
  vi.unstubAllGlobals();
  resetPostHogBrowserInitializedForTests();
  capture.mockClear();
});
const payload = {
  metric: 'LCP',
  value: 2400,
  rating: 'good',
  navigationType: 'navigate',
  pathname: '/ogabassey/products/macbook',
  debugTarget: 'main > img',
};
it.each([
  'pagehide',
  'hidden',
  'scheduled',
])('drains buffered metrics once on %s', async (reason) => {
  const turn = Promise.withResolvers<void>();
  vi.stubGlobal('scheduler', { yield: () => turn.promise });
  const { capturePostHogWebVitals } = browserCapture;
  capturePostHogWebVitals(payload);
  capturePostHogWebVitals({ ...payload, metric: 'FCP' });
  markPostHogBrowserInitialized();
  browserCapture.start();
  expect(capture).toHaveBeenCalledTimes(1);
  if (reason === 'hidden') {
    const visibility = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('hidden');
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      expect(capture).toHaveBeenCalledTimes(2);
    } finally {
      visibility.mockRestore();
    }
  }
  if (reason !== 'scheduled') {
    window.dispatchEvent(new Event('pagehide'));
    expect(capture).toHaveBeenCalledTimes(2);
  }
  turn.resolve();
  await turn.promise;
  // Let the yieldToScheduler continuation run before checking for duplicates.
  await Promise.resolve();
  expect(capture.mock.calls.map(([, data]) => data.metric)).toEqual([
    'LCP',
    'FCP',
  ]);
  expect(capture).toHaveBeenCalledTimes(2);
});
