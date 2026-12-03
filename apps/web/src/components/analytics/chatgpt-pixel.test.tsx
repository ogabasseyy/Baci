import { act, render, screen } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PIXEL_IDLE_DELAY_MS } from '@/lib/analytics/schedule-marketing-pixel-load';

const routing = vi.hoisted(() => ({ pathname: '/one' }));
vi.mock('next/navigation', () => ({ usePathname: () => routing.pathname }));
vi.mock('next/script', () => ({
  default: ({
    id,
    src,
    strategy,
  }: {
    id?: string;
    src?: string;
    strategy?: string;
  }) => <span data-src={src} data-strategy={strategy} data-testid={id} />,
}));

import { ChatgptPixel } from './chatgpt-pixel';

type PixelWindow = Window & { oaiq?: { q?: unknown[][] } };
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (window as PixelWindow).oaiq;
  localStorage.clear();
  routing.pathname = '/one';
});
describe('ChatGPT Pixel navigation and consent', () => {
  it('preserves the saved measurement choice when leaving a page that mounted the Pixel', () => {
    localStorage.setItem(
      'baci-cookie-consent',
      JSON.stringify({
        necessary: true,
        analytics: true,
        marketing: false,
        functional: false,
      })
    );
    const { unmount } = render(<ChatgptPixel pixelId="pixel-a" />);
    const queue = (window as PixelWindow).oaiq?.q;
    const before = queue?.length ?? 0;
    unmount();
    expect(queue?.slice(before)).not.toContainEqual(['consent', false]);
  });
  it('never withdraws saved consent while hydrating a server snapshot', async () => {
    localStorage.setItem(
      'baci-cookie-consent',
      JSON.stringify({
        necessary: true,
        analytics: true,
        marketing: false,
        functional: false,
      })
    );
    const container = document.createElement('div');
    container.innerHTML = renderToString(<ChatgptPixel pixelId="pixel-a" />);
    document.body.append(container);
    const root = hydrateRoot(container, <ChatgptPixel pixelId="pixel-a" />);
    try {
      await act(async () => {});
      expect((window as PixelWindow).oaiq?.q).toBeDefined();
      expect((window as PixelWindow).oaiq?.q).not.toContainEqual([
        'consent',
        false,
      ]);
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });
  it('measures a navigation without withdrawing consent or reinitializing the SDK', () => {
    localStorage.setItem(
      'baci-cookie-consent',
      JSON.stringify({
        necessary: true,
        analytics: true,
        marketing: false,
        functional: false,
      })
    );
    const { rerender } = render(<ChatgptPixel pixelId="pixel-a" />);
    const queue = (window as PixelWindow).oaiq?.q;
    const before = queue?.length ?? 0;
    routing.pathname = '/two';
    rerender(<ChatgptPixel pixelId="pixel-a" />);
    expect(queue?.slice(before)).toEqual([
      ['measureSingle', 'pixel-a', 'page_viewed', { type: 'contents' }],
    ]);
  });
  it('withdraws SDK consent when the user revokes measurement', () => {
    localStorage.setItem(
      'baci-cookie-consent',
      JSON.stringify({
        necessary: true,
        analytics: true,
        marketing: false,
        functional: false,
      })
    );
    render(<ChatgptPixel pixelId="pixel-a" />);
    act(() => {
      localStorage.setItem(
        'baci-cookie-consent',
        JSON.stringify({ analytics: false })
      );
      window.dispatchEvent(new Event('cookie-consent-updated'));
    });
    expect((window as PixelWindow).oaiq?.q?.at(-1)).toEqual(['consent', false]);
  });

  it('defers oaiq.min.js script injection on browsing routes until interaction or post-load idle', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    localStorage.setItem(
      'baci-cookie-consent',
      JSON.stringify({
        necessary: true,
        analytics: true,
        marketing: false,
        functional: false,
      })
    );
    routing.pathname = '/blog/pixel-review';

    render(<ChatgptPixel pixelId="pixel-a" />);
    expect(
      screen.queryByTestId('chatgpt-measurement-sdk')
    ).not.toBeInTheDocument();
    expect((window as PixelWindow).oaiq?.q).toContainEqual([
      'measureSingle',
      'pixel-a',
      'page_viewed',
      { type: 'contents' },
    ]);

    act(() => {
      window.dispatchEvent(new Event('load'));
      vi.advanceTimersByTime(DEFAULT_PIXEL_IDLE_DELAY_MS - 1);
    });
    expect(
      screen.queryByTestId('chatgpt-measurement-sdk')
    ).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByTestId('chatgpt-measurement-sdk')).toHaveAttribute(
      'data-src',
      'https://bzrcdn.openai.com/sdk/oaiq.min.js'
    );
  });

  it.each([
    '/checkout',
    '/order-success',
  ])('injects oaiq.min.js immediately on conversion route %s', (pathname) => {
    localStorage.setItem(
      'baci-cookie-consent',
      JSON.stringify({
        necessary: true,
        analytics: true,
        marketing: false,
        functional: false,
      })
    );
    routing.pathname = pathname;

    render(<ChatgptPixel pixelId="pixel-a" />);
    expect(screen.getByTestId('chatgpt-measurement-sdk')).toHaveAttribute(
      'data-src',
      'https://bzrcdn.openai.com/sdk/oaiq.min.js'
    );
  });

  it.each([
    '',
    'bad id!',
    '</script><script>alert(1)</script>',
  ])('does not initialize or inject oaiq.min.js for invalid pixel id %j', (invalidId) => {
    localStorage.setItem(
      'baci-cookie-consent',
      JSON.stringify({
        necessary: true,
        analytics: true,
        marketing: false,
        functional: false,
      })
    );
    routing.pathname = '/checkout';

    render(<ChatgptPixel pixelId={invalidId} />);
    expect(
      screen.queryByTestId('chatgpt-measurement-sdk')
    ).not.toBeInTheDocument();
    expect((window as PixelWindow).oaiq).toBeUndefined();
  });
});
