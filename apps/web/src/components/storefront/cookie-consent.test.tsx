import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CookieConsent, useCookieConsent } from './cookie-consent';

const mocks = vi.hoisted(() => ({
  waitForLcpWindowEnd: vi.fn(async () => undefined),
}));

vi.mock('@/lib/posthog/wait-for-lcp', () => ({
  waitForLcpWindowEnd: mocks.waitForLcpWindowEnd,
}));

// Mock dependencies required by module imports for export tests
vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: () => ({ basePath: '' }),
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    prefetch,
    ...rest
  }: {
    children: React.ReactNode;
    href: string;
    prefetch?: boolean;
  }) => (
    <a
      href={href}
      data-prefetch={prefetch === undefined ? undefined : String(prefetch)}
      {...rest}
    >
      {children}
    </a>
  ),
}));

async function showConsentBanner() {
  await act(async () => {
    await Promise.resolve();
  });
  act(() => {
    vi.advanceTimersByTime(6000);
  });
}

describe('CookieConsent', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    mocks.waitForLcpWindowEnd.mockReset();
    mocks.waitForLcpWindowEnd.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('exports CookieConsent component', () => {
    expect(CookieConsent).toBeDefined();
    expect(typeof CookieConsent).toBe('function');
  });

  it('exports useCookieConsent hook', () => {
    expect(useCookieConsent).toBeDefined();
    expect(typeof useCookieConsent).toBe('function');
  });

  it('moves focus into preferences and restores it when Escape closes them', async () => {
    render(<CookieConsent />);
    await showConsentBanner();

    const customize = screen.getByRole('button', { name: 'Customize' });
    customize.focus();
    fireEvent.click(customize);
    expect(screen.getByRole('dialog')).toHaveAttribute('data-consent-editing');

    const close = screen.getByRole('button', { name: 'Close details' });
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Customize' })).toHaveFocus();
  });

  it('links the banner policy CTA to the canonical privacy route with a >= 24px touch target', async () => {
    render(<CookieConsent />);
    await showConsentBanner();

    const policyLink = screen.getByRole('link', { name: /read our policy/i });
    expect(policyLink).toHaveAttribute('href', '/privacy');
    expect(policyLink).toHaveAttribute('data-prefetch', 'false');
    expect(policyLink).toHaveClass('inline-flex', 'min-h-6', 'items-center');
  });

  it('mounts outside document flow before deferred utility styles arrive', async () => {
    render(<CookieConsent />);
    await showConsentBanner();

    expect(screen.getByRole('dialog', { name: 'Cookie consent' })).toHaveStyle({
      position: 'fixed',
      bottom: '1rem',
      translate: '0 calc(1rem - var(--storefront-consent-bottom, 1rem))',
      width: 'auto',
      zIndex: 50,
    });
  });

  it('uses composited transitions and splits banner copy into smaller text blocks to avoid LCP hijacking', async () => {
    render(<CookieConsent />);
    await showConsentBanner();

    const dialog = screen.getByRole('dialog', { name: 'Cookie consent' });
    const card = dialog.firstElementChild;
    expect(card).toHaveClass('transition-[opacity,transform]');
    expect(card).not.toHaveClass('transition-all');
    expect(
      screen.getByText('We use cookies to improve your experience.')
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Optional cookies are up to you/i)
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Customize' })).toHaveClass(
      'min-h-11'
    );
    expect(screen.getByRole('button', { name: 'Necessary Only' })).toHaveClass(
      'min-h-11'
    );
    expect(screen.getByRole('button', { name: 'Accept All' })).toHaveClass(
      'min-h-11'
    );
  });

  it('widens the desktop horizontal bar to 52rem, keeps actions nowrap, and resets bottom offset at 1200px including cart routes', async () => {
    render(<CookieConsent />);
    await showConsentBanner();

    const dialog = screen.getByRole('dialog', { name: 'Cookie consent' });
    const card = dialog.firstElementChild;
    expect(card).toHaveClass('px-4', 'py-3');

    const css = readFileSync(
      resolve(import.meta.dirname, 'cookie-consent.module.css'),
      'utf8'
    );
    expect(css).toMatch(
      /@media\s*\(min-width:\s*768px\)\s*\{[\s\S]*?\.banner\s*\{[\s\S]*?max-width:\s*52rem;[\s\S]*?\.actions\s*\{[\s\S]*?flex-wrap:\s*nowrap;/
    );
    expect(css).toMatch(
      /@media\s*\(min-width:\s*1200px\)\s*\{[\s\S]*?\[data-mobile-offset="cart"\][\s\S]*?--storefront-consent-bottom:\s*calc\(env\(safe-area-inset-bottom,\s*0px\)\s*\+\s*1rem\);/
    );
  });
});
