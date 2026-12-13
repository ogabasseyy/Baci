import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockCartState = { isCartOpen: false };
let deferredShellActive = false;
let lastOnInteractionActivate: (() => void) | undefined;
let holdFooterChunk = false;

vi.mock('next/navigation', () => ({
  usePathname: () => '/ogabassey',
}));

vi.mock('@/hooks/cart', () => ({
  useCartOpen: () => mockCartState.isCartOpen,
}));

vi.mock('./layout/navbar', () => ({
  OgabasseyNavbar: () => null,
}));

vi.mock('./components/GoogleAdManager', () => ({
  GoogleAdManager: () => null,
}));

vi.mock('./components/OfflineNotice', () => ({
  OfflineNotice: () => <output aria-label="Offline notice" />,
}));

vi.mock('./components/deferred-shell-feature', () => ({
  DeferredShellFeature: ({
    children,
    fallback = null,
    activateImmediately,
    activateOnIdle,
    activateOnInteraction,
    activateOnScroll,
    deferInteractionActivationUntilNextPaint,
    deferTimeoutUntilLcp,
    onInteractionActivate,
    timeoutMs,
  }: {
    children: ReactNode;
    fallback?: ReactNode;
    activateImmediately?: boolean;
    activateOnIdle?: boolean;
    activateOnInteraction?: boolean;
    activateOnScroll?: boolean;
    deferInteractionActivationUntilNextPaint?: boolean;
    deferTimeoutUntilLcp?: boolean;
    onInteractionActivate?: () => void;
    timeoutMs?: number;
  }) => {
    lastOnInteractionActivate = onInteractionActivate;
    return (
      <section
        data-activate-immediately={String(Boolean(activateImmediately))}
        data-activate-on-idle={String(activateOnIdle ?? true)}
        data-activate-on-interaction={String(activateOnInteraction ?? true)}
        data-activate-on-scroll={String(Boolean(activateOnScroll))}
        data-defer-interaction-until-next-paint={String(
          Boolean(deferInteractionActivationUntilNextPaint)
        )}
        data-defer-timeout-until-lcp={String(Boolean(deferTimeoutUntilLcp))}
        data-timeout-ms={String(timeoutMs ?? '')}
        aria-label="deferred shell"
      >
        {deferredShellActive || activateImmediately ? children : fallback}
      </section>
    );
  },
}));

vi.mock('./storefront-deferred-footer-chrome', () => ({
  StorefrontDeferredFooterChrome: () => {
    if (holdFooterChunk) {
      throw new Promise(() => undefined);
    }
    return <section aria-label="deferred footer commerce" />;
  },
}));

vi.mock('./storefront-deferred-overlay-chrome', () => ({
  StorefrontDeferredOverlayChrome: ({
    initialEngaged,
  }: {
    initialEngaged?: boolean;
  }) => (
    <section
      aria-label="deferred overlay chrome"
      data-initial-engaged={String(Boolean(initialEngaged))}
    />
  ),
}));

import { OgabasseyLayoutChrome } from './storefront-layout-chrome';

describe('OgabasseyLayoutChrome deferred activation', () => {
  beforeEach(() => {
    mockCartState.isCartOpen = false;
    deferredShellActive = false;
    lastOnInteractionActivate = undefined;
    holdFooterChunk = false;
  });

  it('defers footer chrome past LCP without idle auto-activation and activates immediately when cart opens', async () => {
    const { rerender } = render(
      <OgabasseyLayoutChrome basePath="/ogabassey" section="footer" />
    );

    const shell = screen.getByRole('region', { name: /deferred shell/i });
    expect(shell).toHaveAttribute('data-activate-on-idle', 'false');
    expect(shell).toHaveAttribute('data-activate-on-interaction', 'true');
    expect(shell).toHaveAttribute('data-activate-on-scroll', 'true');
    expect(shell).toHaveAttribute('data-defer-timeout-until-lcp', 'true');
    expect(shell).toHaveAttribute('data-timeout-ms', '8000');
    expect(shell).toHaveAttribute('data-activate-immediately', 'false');

    mockCartState.isCartOpen = true;
    rerender(<OgabasseyLayoutChrome basePath="/ogabassey" section="footer" />);

    expect(
      await screen.findByRole('region', {
        name: /deferred footer commerce/i,
      })
    ).toBeInTheDocument();
  });

  it('shows a cart loading drawer shell while the deferred footer chunk is still pending', () => {
    holdFooterChunk = true;
    mockCartState.isCartOpen = true;

    render(<OgabasseyLayoutChrome basePath="/ogabassey" section="footer" />);

    expect(
      screen.getByRole('status', { name: /loading cart/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('contentinfo', { name: /semantic storefront footer/i })
    ).toBeInTheDocument();
  });

  it('mounts OfflineNotice immediately while deferring promotional overlay chrome', () => {
    render(
      <OgabasseyLayoutChrome
        basePath="/ogabassey"
        hideNavigation
        section="overlay"
      />
    );

    expect(
      screen.getByRole('status', { name: /offline notice/i })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: /deferred overlay chrome/i })
    ).not.toBeInTheDocument();

    const shell = screen.getByRole('region', { name: /deferred shell/i });
    expect(shell).toHaveAttribute('data-activate-on-idle', 'false');
    expect(shell).toHaveAttribute('data-activate-on-interaction', 'true');
    expect(shell).toHaveAttribute('data-activate-on-scroll', 'true');
    expect(shell).toHaveAttribute('data-defer-timeout-until-lcp', 'true');
    expect(shell).toHaveAttribute('data-timeout-ms', '6000');
  });

  it('forwards user engagement to the overlay chrome when activated by interaction', async () => {
    const { rerender } = render(
      <OgabasseyLayoutChrome basePath="/ogabassey" section="overlay" />
    );

    deferredShellActive = true;
    fireEvent.pointerDown(window);
    act(() => {
      lastOnInteractionActivate?.();
    });
    rerender(<OgabasseyLayoutChrome basePath="/ogabassey" section="overlay" />);

    expect(
      await screen.findByRole('region', { name: /deferred overlay chrome/i })
    ).toHaveAttribute('data-initial-engaged', 'true');
  });
});
