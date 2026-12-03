import { act, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PIXEL_IDLE_DELAY_MS } from '@/lib/analytics/schedule-marketing-pixel-load';
import { GoogleAnalyticsScripts } from './google-analytics-scripts';

const mocks = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }));
vi.mock('next/script', () => ({
  default: ({
    id,
    src,
    children,
  }: {
    id?: string;
    src?: string;
    children?: ReactNode;
  }) => (
    <script id={id} data-src={src} type="text/plain">
      {children}
    </script>
  ),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  mocks.pathname = '/';
  window.history.replaceState(null, '', '/');
  Reflect.deleteProperty(window, 'dataLayer');
  vi.restoreAllMocks();
});

describe('GoogleAnalyticsScripts', () => {
  it('defers script rendering on browsing routes until post-load idle fallback', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');

    const { container } = render(
      <GoogleAnalyticsScripts measurementId="G-TEST123" />
    );
    expect(container.querySelector('script#google-analytics')).toBeNull();

    act(() => {
      window.dispatchEvent(new Event('load'));
      vi.advanceTimersByTime(DEFAULT_PIXEL_IDLE_DELAY_MS - 1);
    });
    expect(container.querySelector('script#google-analytics')).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(container.querySelector('script#google-analytics')).not.toBeNull();
    expect(
      container.querySelector('script[data-src]')?.getAttribute('data-src')
    ).toBe('https://www.googletagmanager.com/gtag/js?id=G-TEST123');
  });

  it('loads immediately on conversion routes and stays mounted on SPA return to browsing', () => {
    mocks.pathname = '/checkout';
    const { container, rerender } = render(
      <GoogleAnalyticsScripts measurementId="G-TEST123" />
    );
    expect(container.querySelector('script#google-analytics')).not.toBeNull();

    mocks.pathname = '/blog/review';
    rerender(<GoogleAnalyticsScripts measurementId="G-TEST123" />);
    expect(container.querySelector('script#google-analytics')).not.toBeNull();
  });

  it('loads immediately when navigating from browsing to checkout without interaction', () => {
    mocks.pathname = '/blog/review';
    const { container, rerender } = render(
      <GoogleAnalyticsScripts measurementId="G-TEST123" />
    );
    expect(container.querySelector('script#google-analytics')).toBeNull();

    mocks.pathname = '/ogabassey/checkout';
    rerender(<GoogleAnalyticsScripts measurementId="G-TEST123" />);
    expect(container.querySelector('script#google-analytics')).not.toBeNull();
  });
});
