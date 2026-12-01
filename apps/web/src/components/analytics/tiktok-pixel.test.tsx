import { act, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PIXEL_IDLE_DELAY_MS } from '@/lib/analytics/schedule-marketing-pixel-load';
import { TikTokPixel } from './tiktok-pixel';

const mocks = vi.hoisted(() => ({
  getStoredConsent: vi.fn(
    () => ({ marketing: true }) as { marketing: boolean }
  ),
}));

vi.mock('@/lib/consent-mode', () => ({
  getStoredConsent: mocks.getStoredConsent,
}));

vi.mock('next/script', () => ({
  default: ({
    id,
    strategy,
    children,
  }: {
    id?: string;
    strategy?: string;
    children?: ReactNode;
  }) => (
    <script data-testid={id} data-strategy={strategy}>
      {children}
    </script>
  ),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
  mocks.getStoredConsent.mockReturnValue({ marketing: true });
});

describe('TikTokPixel', () => {
  it('defers script injection on browsing routes until interaction or post-load idle', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    window.history.replaceState(null, '', '/blog/iphone-17-review');

    render(<TikTokPixel pixelId="CT123456" />);

    expect(
      screen.queryByTestId('tiktok-pixel-CT123456')
    ).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event('load'));
      vi.advanceTimersByTime(DEFAULT_PIXEL_IDLE_DELAY_MS - 1);
    });
    expect(
      screen.queryByTestId('tiktok-pixel-CT123456')
    ).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    const script = screen.getByTestId('tiktok-pixel-CT123456');
    expect(script).toHaveAttribute('data-strategy', 'afterInteractive');
    expect(script.textContent).toContain(
      'https://analytics.tiktok.com/i18n/pixel/events.js'
    );
  });

  it('injects immediately on user interaction', () => {
    render(<TikTokPixel pixelId="CT123456" />);
    expect(
      screen.queryByTestId('tiktok-pixel-CT123456')
    ).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event('scroll'));
    });

    expect(screen.getByTestId('tiktok-pixel-CT123456')).toBeInTheDocument();
  });

  it.each([
    '/checkout',
    '/order-success',
    '/ogabassey/checkout',
    '/ogabassey/order-success',
  ])('injects immediately on conversion route %s', (pathname) => {
    window.history.replaceState(null, '', pathname);
    render(<TikTokPixel pixelId="CT123456" />);

    const script = screen.getByTestId('tiktok-pixel-CT123456');
    expect(script).toHaveAttribute('data-strategy', 'afterInteractive');
  });

  it('renders nothing when marketing consent is not granted or pixel id is invalid', () => {
    window.history.replaceState(null, '', '/checkout');
    mocks.getStoredConsent.mockReturnValue({ marketing: false });

    const { rerender } = render(<TikTokPixel pixelId="CT123456" />);
    expect(
      screen.queryByTestId('tiktok-pixel-CT123456')
    ).not.toBeInTheDocument();

    mocks.getStoredConsent.mockReturnValue({ marketing: true });
    rerender(<TikTokPixel pixelId="bad-id!" />);
    expect(screen.queryByTestId('tiktok-pixel-bad-id!')).toBeNull();
  });
});
