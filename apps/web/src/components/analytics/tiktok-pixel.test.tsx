import { act, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PIXEL_IDLE_DELAY_MS } from '@/lib/analytics/schedule-marketing-pixel-load';
import { TikTokPixel } from './tiktok-pixel';

const mocks = vi.hoisted(() => ({
  pathname: '/products/phone',
  getStoredConsent: vi.fn(
    () => ({ marketing: true }) as { marketing: boolean }
  ),
}));

vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }));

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
  mocks.pathname = '/products/phone';
  mocks.getStoredConsent.mockReturnValue({ marketing: true });
});

describe('TikTokPixel', () => {
  it('defers script injection on browsing routes until interaction or post-load idle', async () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    mocks.pathname = '/blog/iphone-17-review';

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
    await act(vi.dynamicImportSettled);
    const script = screen.getByTestId('tiktok-pixel-CT123456');
    expect(script).toHaveAttribute('data-strategy', 'afterInteractive');
    expect(script.textContent).toContain(
      'https://analytics.tiktok.com/i18n/pixel/events.js'
    );
  });

  it('injects immediately on user interaction', async () => {
    render(<TikTokPixel pixelId="CT123456" />);
    expect(
      screen.queryByTestId('tiktok-pixel-CT123456')
    ).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event('scroll'));
    });

    await act(vi.dynamicImportSettled);
    expect(screen.getByTestId('tiktok-pixel-CT123456')).toBeInTheDocument();
  });

  it.each([
    '/checkout',
    '/order-success',
    '/ogabassey/checkout',
    '/ogabassey/order-success',
  ])('injects immediately on conversion route %s and stays mounted across SPA navigation', async (pathname) => {
    mocks.pathname = pathname;
    const { rerender } = render(<TikTokPixel pixelId="CT123456" />);

    await act(vi.dynamicImportSettled);
    const script = screen.getByTestId('tiktok-pixel-CT123456');
    expect(script).toHaveAttribute('data-strategy', 'afterInteractive');

    await act(async () => {});
    mocks.pathname = '/';
    rerender(<TikTokPixel pixelId="CT123456" />);
    await act(vi.dynamicImportSettled);
    expect(screen.getByTestId('tiktok-pixel-CT123456')).toBeInTheDocument();
  });

  it('loads immediately on SPA navigation to checkout without interaction', async () => {
    mocks.pathname = '/blog/review';
    const { rerender } = render(<TikTokPixel pixelId="CT123456" />);
    expect(
      screen.queryByTestId('tiktok-pixel-CT123456')
    ).not.toBeInTheDocument();

    mocks.pathname = '/checkout';
    rerender(<TikTokPixel pixelId="CT123456" />);
    await act(vi.dynamicImportSettled);
    expect(screen.getByTestId('tiktok-pixel-CT123456')).toBeInTheDocument();
  });

  it('renders nothing when marketing consent is not granted or pixel id is invalid', () => {
    mocks.pathname = '/checkout';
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
