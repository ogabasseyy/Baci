import { act, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PIXEL_IDLE_DELAY_MS } from '@/lib/analytics/schedule-marketing-pixel-load';
import { TwitterPixel } from './twitter-pixel';

const mocks = vi.hoisted(() => ({
  onReady: undefined as (() => void) | undefined,
  pathname: '/product',
  getStoredConsent: vi.fn(
    () => ({ marketing: true }) as { marketing: boolean }
  ),
}));

vi.mock('@/lib/marketing-consent', () => ({
  isMarketingAllowed: () => mocks.getStoredConsent().marketing,
}));
vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }));

vi.mock('next/script', () => ({
  default: ({
    id,
    strategy,
    children,
    src,
    onReady,
  }: {
    id?: string;
    strategy?: string;
    children?: ReactNode;
    src?: string;
    onReady?: () => void;
  }) => {
    mocks.onReady = onReady;
    return (
      <script data-testid={id} data-strategy={strategy} src={src}>
        {children}
      </script>
    );
  },
}));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  mocks.onReady = undefined;
  delete window.twq;
  mocks.pathname = '/product';
  mocks.getStoredConsent.mockReturnValue({ marketing: true });
});

function triggerInteraction() {
  act(() => {
    window.dispatchEvent(new Event('pointerdown'));
  });
}

describe('TwitterPixel', () => {
  it('defers uwt.js script injection on browsing routes until interaction or post-load idle', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');

    render(<TwitterPixel pixelId="abc" />);

    expect(screen.queryByTestId('twitter-pixel')).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event('load'));
      vi.advanceTimersByTime(DEFAULT_PIXEL_IDLE_DELAY_MS - 1);
    });
    expect(screen.queryByTestId('twitter-pixel')).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });

    const script = screen.getByTestId('twitter-pixel');
    expect(script).toHaveAttribute('data-strategy', 'afterInteractive');
    expect(script).toHaveAttribute(
      'src',
      'https://static.ads-twitter.com/uwt.js'
    );
    expect(script.textContent).not.toContain("twq('track'");
  });

  it('loads uwt.js immediately on conversion routes without waiting', () => {
    mocks.pathname = '/checkout';
    render(<TwitterPixel pixelId="abc" />);

    const script = screen.getByTestId('twitter-pixel');
    expect(script).toHaveAttribute('data-strategy', 'afterInteractive');
    expect(script).toHaveAttribute(
      'src',
      'https://static.ads-twitter.com/uwt.js'
    );
  });

  it('renders nothing when marketing consent is not granted', () => {
    mocks.pathname = '/checkout';
    mocks.getStoredConsent.mockReturnValue({ marketing: false });

    render(<TwitterPixel pixelId="abc" />);

    expect(screen.queryByTestId('twitter-pixel')).not.toBeInTheDocument();
  });

  it('renders nothing when the pixel id is empty', () => {
    mocks.pathname = '/checkout';
    render(<TwitterPixel pixelId="" />);

    expect(screen.queryByTestId('twitter-pixel')).not.toBeInTheDocument();
  });
});

it('does not duplicate page views for equal maps, and supports cached-ready navigation', () => {
  const sdk = vi.fn();
  window.twq = sdk;
  const { rerender } = render(
    <TwitterPixel pixelId="abc" eventIds={{ pageView: 'tw-abc-page' }} />
  );
  expect(sdk).not.toHaveBeenCalled();
  triggerInteraction();
  act(() => mocks.onReady?.());
  expect(sdk.mock.calls.filter(([action]) => action === 'event')).toHaveLength(
    1
  );
  rerender(
    <TwitterPixel pixelId="abc" eventIds={{ pageView: 'tw-abc-page' }} />
  );
  expect(sdk.mock.calls.filter(([action]) => action === 'event')).toHaveLength(
    1
  );
  mocks.pathname = '/cart';
  rerender(
    <TwitterPixel pixelId="abc" eventIds={{ pageView: 'tw-abc-page' }} />
  );
  expect(sdk.mock.calls.filter(([action]) => action === 'event')).toHaveLength(
    2
  );
  act(() => mocks.onReady?.());
  expect(sdk.mock.calls.filter(([action]) => action === 'event')).toHaveLength(
    2
  );
});
it('drops A page observations on tenant switch before readiness', () => {
  const sdk = vi.fn();
  window.twq = sdk;
  const { rerender } = render(
    <TwitterPixel pixelId="abc" eventIds={{ pageView: 'tw-abc-page' }} />
  );
  rerender(
    <TwitterPixel pixelId="new" eventIds={{ pageView: 'tw-new-page' }} />
  );
  triggerInteraction();
  act(() => mocks.onReady?.());
  expect(sdk).not.toHaveBeenCalledWith(
    'event',
    'tw-abc-page',
    expect.anything()
  );
  expect(sdk).toHaveBeenCalledWith(
    'event',
    'tw-new-page',
    expect.objectContaining({ conversion_id: expect.any(String) })
  );
});
it('drops pending observations after revocation before readiness', () => {
  const sdk = vi.fn();
  window.twq = sdk;
  render(<TwitterPixel pixelId="abc" eventIds={{ pageView: 'tw-abc-page' }} />);
  triggerInteraction();
  const oldReady = mocks.onReady;
  act(() => {
    mocks.getStoredConsent.mockReturnValue({ marketing: false });
    window.dispatchEvent(new Event('cookie-consent-updated'));
  });
  act(() => oldReady?.());
  expect(sdk).not.toHaveBeenCalled();
});

it('dispatches one page view on a fresh mount with an already cached SDK', () => {
  const sdk = vi.fn();
  window.twq = sdk;
  const first = render(
    <TwitterPixel pixelId="abc" eventIds={{ pageView: 'tw-abc-page' }} />
  );
  triggerInteraction();
  act(() => mocks.onReady?.());
  first.unmount();
  sdk.mockClear();
  render(<TwitterPixel pixelId="abc" eventIds={{ pageView: 'tw-abc-page' }} />);
  expect(sdk).not.toHaveBeenCalled();
  triggerInteraction();
  act(() => mocks.onReady?.());
  act(() => mocks.onReady?.());
  expect(sdk.mock.calls.filter(([action]) => action === 'event')).toHaveLength(
    1
  );
});
