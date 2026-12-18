import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const route = vi.hoisted(() => ({ pathname: '/ogabassey' }));
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }));

vi.mock('./components/PopupSystem', () => ({
  PopupSystem: ({ initialEngaged }: { initialEngaged?: boolean }) => (
    <section
      aria-label="Popup system"
      data-initial-engaged={String(Boolean(initialEngaged))}
    />
  ),
}));

vi.mock('./components/SnowEffect', () => ({
  SnowEffect: () => <section aria-label="Snow effect" />,
}));

import { StorefrontDeferredOverlayChrome } from './storefront-deferred-overlay-chrome';

describe('StorefrontDeferredOverlayChrome', () => {
  beforeEach(() => {
    route.pathname = '/ogabassey';
  });

  it.each([
    '/cart',
    '/ogabassey/cart/',
    '/ogabassey.com/cart',
    '/account/login',
    '/ogabassey/account/login',
    '/ogabassey/checkout',
    '/auth/callback',
  ])('keeps promotional popups off %s', (pathname) => {
    route.pathname = pathname;
    render(<StorefrontDeferredOverlayChrome />);
    expect(
      screen.queryByRole('region', { name: /popup system/i })
    ).not.toBeInTheDocument();
  });

  it('removes an already mounted popup after navigating to sign-in', () => {
    const view = render(<StorefrontDeferredOverlayChrome />);
    expect(
      screen.getByRole('region', { name: /popup system/i })
    ).toBeInTheDocument();
    route.pathname = '/ogabassey/account/login';
    view.rerender(<StorefrontDeferredOverlayChrome />);
    expect(
      screen.queryByRole('region', { name: /popup system/i })
    ).not.toBeInTheDocument();
  });

  it('forwards initialEngaged to PopupSystem', async () => {
    render(<StorefrontDeferredOverlayChrome initialEngaged />);

    expect(
      await screen.findByRole('region', { name: /popup system/i })
    ).toHaveAttribute('data-initial-engaged', 'true');
  });

  it('mounts the seasonal snow on shopping pages', () => {
    render(<StorefrontDeferredOverlayChrome />);
    expect(
      screen.getByRole('region', { name: /snow effect/i })
    ).toBeInTheDocument();
  });

  it.each([
    '/cart',
    '/ogabassey/cart/',
    '/ogabassey.com/cart',
    '/ogabassey/checkout',
    '/ogabassey/account/login',
    '/ogabassey/track-order',
    '/auth/callback',
  ])('keeps snow off %s', (pathname) => {
    route.pathname = pathname;
    render(<StorefrontDeferredOverlayChrome />);
    expect(
      screen.queryByRole('region', { name: /snow effect/i })
    ).not.toBeInTheDocument();
  });
});
