import { act, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { facebookPixelReady } from '@/lib/analytics/facebook-pixel-client';
import { DEFAULT_PIXEL_IDLE_DELAY_MS } from '@/lib/analytics/schedule-marketing-pixel-load';
import { FacebookPixel } from './facebook-pixel';

const route = vi.hoisted(() => ({ path: '/products/one' }));
vi.mock('next/navigation', () => ({ usePathname: () => route.path }));
vi.mock('next/script', () => ({
  default: ({ src, strategy }: { src: string; strategy?: string }) => (
    <span data-strategy={strategy} data-testid="meta-script">
      {src}
    </span>
  ),
}));
function grantAnalyticsConsent() {
  localStorage.setItem(
    'baci-cookie-consent',
    JSON.stringify({
      necessary: true,
      analytics: true,
      marketing: false,
      functional: false,
    })
  );
}
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
  route.path = '/products/one';
  delete window.fbq;
});
it('does not render or activate a malicious pixel ID even with analytics consent', () => {
  grantAnalyticsConsent();
  window.fbq = vi.fn();
  facebookPixelReady();
  const view = render(<FacebookPixel pixelId="123');alert(1)//" />);
  expect(view.queryByTestId('meta-script')).toBeNull();
  expect(window.fbq).not.toHaveBeenCalled();
});

it('tracks each active merchant route once without broadcasting to an old pixel', () => {
  grantAnalyticsConsent();
  window.fbq = vi.fn();
  facebookPixelReady();
  const view = render(<FacebookPixel pixelId="111" />);
  expect(window.fbq).toHaveBeenCalledWith('trackSingle', '111', 'PageView', {});
  vi.mocked(window.fbq).mockClear();
  route.path = '/products/two';
  view.rerender(<FacebookPixel pixelId="111" />);
  expect(
    vi.mocked(window.fbq).mock.calls.filter((call) => call[0] === 'trackSingle')
  ).toEqual([['trackSingle', '111', 'PageView', {}]]);
  vi.mocked(window.fbq).mockClear();
  view.rerender(<FacebookPixel pixelId="222" />);
  expect(
    vi.mocked(window.fbq).mock.calls.filter((call) => call[0] === 'trackSingle')
  ).toEqual([['trackSingle', '222', 'PageView', {}]]);
  vi.mocked(window.fbq).mockClear();
  view.rerender(<FacebookPixel pixelId="222" />);
  expect(window.fbq).not.toHaveBeenCalled();
});

it('defers fbevents.js script injection on blog and home routes until interaction or post-load idle', () => {
  vi.useFakeTimers();
  vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
  grantAnalyticsConsent();
  route.path = '/blog/iphone-17-review';

  const view = render(<FacebookPixel pixelId="111" />);
  expect(view.queryByTestId('meta-script')).toBeNull();
  expect(typeof window.fbq).toBe('function');

  act(() => {
    window.dispatchEvent(new Event('load'));
    vi.advanceTimersByTime(DEFAULT_PIXEL_IDLE_DELAY_MS - 1);
  });
  expect(view.queryByTestId('meta-script')).toBeNull();

  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(view.getByTestId('meta-script')).toHaveTextContent(
    'https://connect.facebook.net/en_US/fbevents.js'
  );
  expect(view.getByTestId('meta-script')).toHaveAttribute(
    'data-strategy',
    'afterInteractive'
  );
});

it.each([
  '/checkout',
  '/order-success',
])('injects fbevents.js immediately on conversion route %s', (pathname) => {
  grantAnalyticsConsent();
  route.path = pathname;

  const view = render(<FacebookPixel pixelId="111" />);
  expect(view.getByTestId('meta-script')).toHaveTextContent(
    'https://connect.facebook.net/en_US/fbevents.js'
  );
});
