import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/dynamic', () => ({
  default: () => {
    return function DynamicSlot() {
      return <section aria-label="dynamic slot" />;
    };
  },
}));

const mockUsePathname = vi.fn(() => '/ogabassey');
const mockCartState = { isCartOpen: false };
let deferredShellActive = false;
vi.mock('next/navigation', () => ({
  usePathname: () => mockUsePathname(),
}));

vi.mock('@/hooks/cart', () => ({
  useCartSafe: () => mockCartState,
}));

vi.mock('./layout/navbar', () => ({
  OgabasseyNavbar: ({ storeSlug }: { storeSlug: string }) => (
    <nav aria-label="OgaBassey storefront">{storeSlug}</nav>
  ),
}));

vi.mock('./components/AdUnit', () => ({
  AdUnit: ({ placementKey }: { placementKey: string }) => (
    <aside aria-label={placementKey}>{placementKey}</aside>
  ),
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
    timeoutMs?: number;
  }) => (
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
  ),
}));

vi.mock('./components/GoogleAdManager', () => ({
  GoogleAdManager: () => (
    <aside aria-label="Google Ad Manager" />
  ),
}));

vi.mock('./components/Footer', () => {
  throw new Error('Full Footer must stay out of storefront-layout-chrome');
});

vi.mock('./components/chat/DeferredChatWidget', () => ({
  DeferredChatWidget: () => <aside aria-label="chat widget" />,
}));

vi.mock('./storefront-deferred-footer-chrome', () => ({
  StorefrontDeferredFooterChrome: ({
    basePath,
  }: {
    basePath: string;
  }) => (
    <section aria-label="deferred footer commerce">
      <footer aria-label="Full storefront footer">
        <a href={`${basePath}/about`}>About Us</a>
      </footer>
      <aside aria-label="FOOTER_BANNER">FOOTER_BANNER</aside>
      <section aria-label="dynamic slot" />
      <aside aria-label="cart sidebar" />
      <aside aria-label="chat widget" />
      <span>{basePath}</span>
    </section>
  ),
}));

vi.mock('./storefront-deferred-overlay-chrome', () => ({
  StorefrontDeferredOverlayChrome: () => (
    <section aria-label="deferred overlay chrome">
      <section aria-label="dynamic slot" />
      <section aria-label="dynamic slot" />
    </section>
  ),
}));

import { OgabasseyLayoutChrome } from './storefront-layout-chrome';

describe('OgabasseyLayoutChrome', () => {
  beforeEach(() => {
    mockUsePathname.mockReset();
    mockUsePathname.mockReturnValue('/ogabassey');
    mockCartState.isCartOpen = false;
    deferredShellActive = false;
  });

  it('renders only header chrome for the header section', () => {
    render(<OgabasseyLayoutChrome basePath="/ogabassey" section="header" />);

    expect(
      screen.getByRole('complementary', { name: /google ad manager/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('navigation', { name: /ogabassey storefront/i })
    ).toHaveTextContent('/ogabassey');
    expect(
      screen.queryByRole('complementary', { name: 'FOOTER_BANNER' })
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('complementary', { name: /chat widget/i })
    ).not.toBeInTheDocument();
  });

  it('mounts deferred footer commerce chrome after activation', async () => {
    deferredShellActive = true;

    render(<OgabasseyLayoutChrome basePath="/ogabassey" section="footer" />);

    expect(
      await screen.findByRole('region', {
        name: /deferred footer commerce/i,
      })
    ).toHaveTextContent('/ogabassey');
    expect(
      screen.getByRole('contentinfo', { name: /full storefront footer/i })
    ).toContainElement(screen.getByRole('link', { name: /about us/i }));
    expect(
      screen.queryByRole('contentinfo', {
        name: /semantic storefront footer/i,
      })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('complementary', { name: 'FOOTER_BANNER' })
    ).toHaveTextContent('FOOTER_BANNER');
    expect(
      screen.getByRole('complementary', { name: /cart sidebar/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('complementary', { name: /chat widget/i })
    ).toBeInTheDocument();
    expect(screen.getAllByRole('region', { name: /dynamic slot/i })).toHaveLength(
      1
    );
  });

  it('hides navigation-dependent chrome when hideNavigation is true', () => {
    const { container } = render(
      <OgabasseyLayoutChrome
        basePath="/ogabassey"
        hideNavigation
        section="footer"
      />
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('renders overlay chrome independently from header and footer sections', async () => {
    deferredShellActive = true;

    render(
      <OgabasseyLayoutChrome
        basePath="/ogabassey"
        hideNavigation
        section="overlay"
      />
    );

    expect(
      await screen.findByRole('region', { name: /deferred overlay chrome/i })
    ).toBeInTheDocument();
    expect(screen.getAllByRole('region', { name: /dynamic slot/i })).toHaveLength(
      2
    );
    expect(
      screen.queryByRole('navigation', { name: /ogabassey storefront/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('complementary', { name: 'FOOTER_BANNER' })
    ).not.toBeInTheDocument();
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

  it('defers overlay chrome until activation', () => {
    render(
      <OgabasseyLayoutChrome
        basePath="/ogabassey"
        hideNavigation
        section="overlay"
      />
    );

    expect(
      screen.queryByRole('region', { name: /deferred overlay chrome/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: /dynamic slot/i })
    ).not.toBeInTheDocument();
    const shell = screen.getByRole('region', { name: /deferred shell/i });
    expect(shell).toHaveAttribute(
      'data-defer-interaction-until-next-paint',
      'true'
    );
    expect(shell).toHaveAttribute('data-activate-on-idle', 'false');
    expect(shell).toHaveAttribute('data-activate-on-interaction', 'true');
    expect(shell).toHaveAttribute('data-activate-on-scroll', 'true');
    expect(shell).toHaveAttribute('data-defer-timeout-until-lcp', 'true');
    expect(shell).toHaveAttribute('data-timeout-ms', '6000');
  });

  // Reactive hide-on-pathname coverage — this is the P1 regression fix.
  // The shell is persistent across client-side routing, so hide state must
  // derive from `usePathname()` and update without remounting the chrome.
  it('auto-hides the navbar when the current pathname is a checkout route', () => {
    mockUsePathname.mockReturnValue('/ogabassey/checkout');
    render(<OgabasseyLayoutChrome basePath="/ogabassey" section="header" />);

    expect(
      screen.queryByRole('navigation', { name: /ogabassey storefront/i })
    ).not.toBeInTheDocument();
    // GoogleAdManager is outside the hide gate — it still renders.
    expect(
      screen.getByRole('complementary', { name: /google ad manager/i })
    ).toBeInTheDocument();
  });

  it('auto-hides the footer chrome on nav-less routes', () => {
    mockUsePathname.mockReturnValue('/ogabassey/account/login');
    const { container } = render(
      <OgabasseyLayoutChrome basePath="/ogabassey" section="footer" />
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('keeps the navbar visible on a normal storefront route', () => {
    mockUsePathname.mockReturnValue('/ogabassey/products/some-item');
    render(<OgabasseyLayoutChrome basePath="/ogabassey" section="header" />);

    expect(
      screen.getByRole('navigation', { name: /ogabassey storefront/i })
    ).toBeInTheDocument();
  });

  it('keeps the header visible on the cart route', () => {
    mockUsePathname.mockReturnValue('/ogabassey/cart');
    render(<OgabasseyLayoutChrome basePath="/ogabassey" section="header" />);

    expect(
      screen.getByRole('navigation', { name: /ogabassey storefront/i })
    ).toBeInTheDocument();
  });

  it('hides the mobile footer on the cart route without dropping deferred footer chrome', async () => {
    deferredShellActive = true;
    mockUsePathname.mockReturnValue('/ogabassey/cart');

    render(<OgabasseyLayoutChrome basePath="/ogabassey" section="footer" />);

    expect(
      screen.queryByRole('navigation', { name: /mobile footer/i })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('contentinfo', { name: /full storefront footer/i })
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('region', {
        name: /deferred footer commerce/i,
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('complementary', { name: /cart sidebar/i })
    ).toBeInTheDocument();
  });

  it('still honours an explicit hideNavigation override on any route', () => {
    mockUsePathname.mockReturnValue('/ogabassey/products/some-item');
    render(
      <OgabasseyLayoutChrome
        basePath="/ogabassey"
        hideNavigation
        section="header"
      />
    );

    expect(
      screen.queryByRole('navigation', { name: /ogabassey storefront/i })
    ).not.toBeInTheDocument();
  });
});
