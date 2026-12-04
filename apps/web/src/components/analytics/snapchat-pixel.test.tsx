import { act, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PIXEL_IDLE_DELAY_MS } from '@/lib/analytics/schedule-marketing-pixel-load';
import { SnapchatPixel } from './snapchat-pixel';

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

describe('SnapchatPixel', () => {
  it('defers pixel script injection on browsing routes until interaction or post-load idle', async () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    mocks.pathname = '/blog/iphone-17-review';

    render(<SnapchatPixel pixelId="11111111-1111-4111-8111-111111111111" />);

    expect(
      screen.queryByTestId(
        'snapchat-pixel-11111111-1111-4111-8111-111111111111'
      )
    ).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event('load'));
      vi.advanceTimersByTime(DEFAULT_PIXEL_IDLE_DELAY_MS - 1);
    });
    expect(
      screen.queryByTestId(
        'snapchat-pixel-11111111-1111-4111-8111-111111111111'
      )
    ).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });

    await act(vi.dynamicImportSettled);
    const script = screen.getByTestId(
      'snapchat-pixel-11111111-1111-4111-8111-111111111111'
    );
    expect(script).toHaveAttribute('data-strategy', 'afterInteractive');
    expect(script.textContent).toContain(
      "snaptr('init', '11111111-1111-4111-8111-111111111111'"
    );
    expect(script.textContent).not.toContain('__INSERT_USER_EMAIL__');
    expect(script.textContent).not.toContain('user_email');
  });

  it('loads the pixel immediately on user interaction', async () => {
    render(<SnapchatPixel pixelId="11111111-1111-4111-8111-111111111111" />);
    expect(
      screen.queryByTestId(
        'snapchat-pixel-11111111-1111-4111-8111-111111111111'
      )
    ).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event('pointerdown'));
    });

    await act(vi.dynamicImportSettled);
    expect(
      screen.getByTestId('snapchat-pixel-11111111-1111-4111-8111-111111111111')
    ).toHaveAttribute('data-strategy', 'afterInteractive');
  });

  it.each([
    '/checkout',
    '/order-success',
  ])('loads immediately on conversion route %s and stays mounted across SPA navigation', async (pathname) => {
    mocks.pathname = pathname;
    const { rerender } = render(
      <SnapchatPixel pixelId="11111111-1111-4111-8111-111111111111" />
    );

    await act(vi.dynamicImportSettled);
    const script = screen.getByTestId(
      'snapchat-pixel-11111111-1111-4111-8111-111111111111'
    );
    expect(script).toHaveAttribute('data-strategy', 'afterInteractive');
    expect(script.textContent).toContain(
      "snaptr('init', '11111111-1111-4111-8111-111111111111'"
    );

    await act(async () => {});
    mocks.pathname = '/';
    rerender(<SnapchatPixel pixelId="11111111-1111-4111-8111-111111111111" />);
    await act(vi.dynamicImportSettled);
    expect(
      screen.getByTestId('snapchat-pixel-11111111-1111-4111-8111-111111111111')
    ).toBeInTheDocument();
  });

  it('renders nothing when marketing consent is not granted', () => {
    mocks.pathname = '/checkout';
    mocks.getStoredConsent.mockReturnValue({ marketing: false });

    render(<SnapchatPixel pixelId="11111111-1111-4111-8111-111111111111" />);

    expect(
      screen.queryByTestId(
        'snapchat-pixel-11111111-1111-4111-8111-111111111111'
      )
    ).not.toBeInTheDocument();
  });

  it('renders nothing when the pixel id is empty', () => {
    mocks.pathname = '/checkout';
    render(<SnapchatPixel pixelId="" />);

    expect(
      screen.queryByTestId(
        'snapchat-pixel-11111111-1111-4111-8111-111111111111'
      )
    ).not.toBeInTheDocument();
  });
});
