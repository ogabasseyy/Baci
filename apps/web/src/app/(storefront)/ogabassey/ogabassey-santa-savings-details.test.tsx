import { act, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OgabasseySantaSavingsDetails } from './ogabassey-santa-savings-details';

vi.mock('next/link', () => ({
  default: ({ children, href }: ComponentProps<'a'>) => (
    <a href={href}>{children}</a>
  ),
}));

describe('Ogabassey Santa Savings details', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('puts the app handoff and installation help ahead of the long guide', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-18T19:30:00Z'));
    render(<OgabasseySantaSavingsDetails pathPrefix="" />);
    const guide = screen.getByRole('heading', { name: 'How to join' });
    for (const name of [
      'Open challenge in the app',
      'Google Play',
      'App Store',
    ]) {
      const link = screen.getByRole('link', { name });
      expect(
        link.compareDocumentPosition(guide) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    }
    expect(
      screen.getByRole('link', { name: 'Open challenge in the app' })
    ).toHaveClass('bg-store-primary', 'text-store-on-primary');
    expect(screen.getByText(/return to this page/i)).toBeVisible();
    expect(screen.getByText(/verify your wallet/i)).toBeVisible();
  });

  it('provides the public Savings details and direct Wallet handoff', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T09:00:00Z'));
    render(<OgabasseySantaSavingsDetails pathPrefix="" />);

    expect(
      screen.getByRole('heading', { name: 'Santa Savings Challenge' })
    ).toBeVisible();
    expect(screen.getByText(/December 7–25, 2026/)).toBeVisible();
    expect(
      screen.getByText(
        'Enrollment opens at midnight on December 7, Lagos time.'
      )
    ).toBeVisible();
    expect(
      screen.queryByText(/^New shoppers can join\./)
    ).not.toBeInTheDocument();
    const walletLink = screen.getByRole('link', {
      name: 'Open challenge in the app',
    });
    expect(walletLink).toHaveAttribute(
      'href',
      'ogabassey://wallet/savings/santa'
    );
    expect(walletLink).toHaveAccessibleDescription(/If the app doesn’t open/i);
    expect(screen.getByText(/If the app doesn’t open/i)).toBeVisible();
    expect(screen.getByRole('link', { name: 'App Store' })).toHaveAttribute(
      'href',
      'https://apps.apple.com/app/id6472735367'
    );
    expect(screen.getByRole('link', { name: 'Google Play' })).toHaveAttribute(
      'href',
      'https://play.google.com/store/apps/details?id=com.ogabassey.store'
    );
  });

  it('distinguishes guest letters from Wallet targets through the Lagos letter window', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-24T22:59:59Z'));
    render(<OgabasseySantaSavingsDetails pathPrefix="" />);
    expect(screen.getByText(/70% to 100%/i)).toBeTruthy();
    expect(screen.getByText(/95% of the device price/i)).toBeTruthy();
    expect(screen.getByText(/good deed/i)).toBeTruthy();
    expect(screen.getByText(/bank account/i)).toBeTruthy();
    expect(screen.getByText(/saving a little each day/i)).toBeVisible();
    expect(screen.getByText(/without signing in or joining/i)).toBeVisible();
    expect(screen.getByText(/floating Santa head/i)).toBeVisible();
    expect(screen.getByText(/Save draft/)).toBeVisible();
    expect(screen.queryByText(/Once you meet your target/)).toBeNull();
    act(() => vi.advanceTimersByTime(1_000));
    expect(screen.queryByText(/Save draft/)).toBeNull();
    expect(screen.getByText(/Send to Santa/)).toBeVisible();
    act(() => vi.advanceTimersByTime(24 * 60 * 60 * 1_000));
    expect(screen.getByText(/challenge has ended/i)).toBeVisible();
    expect(screen.getByText(/Send to Santa/)).toBeVisible();
    act(() => vi.advanceTimersByTime(6 * 24 * 60 * 60 * 1_000));
    expect(screen.queryByText(/floating Santa head/i)).toBeNull();
  });

  it('server-renders the current enrollment phase before hydration', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T09:00:00Z'));

    const html = renderToString(<OgabasseySantaSavingsDetails pathPrefix="" />);

    expect(html).toContain(
      'Enrollment opens at midnight on December 7, Lagos time.'
    );
    expect(html).toContain('How to join when enrollment opens');
  });

  it('updates the mounted page when enrollment opens at midnight Lagos on December 7', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T22:59:59Z'));
    render(<OgabasseySantaSavingsDetails pathPrefix="/ogabassey" />);

    expect(
      screen.getByRole('heading', { name: 'How to join when enrollment opens' })
    ).toBeVisible();
    act(() => vi.advanceTimersByTime(1_000));

    expect(screen.getByRole('heading', { name: 'How to join' })).toBeVisible();
    expect(screen.getByText(/^New shoppers can join\./)).toBeVisible();
    expect(
      screen.queryByText(/Enrollment opens at midnight/)
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Santa campaign enquiries' })
    ).toHaveAttribute('href', '/ogabassey/black-friday#wishes');
  });

  it('updates the mounted page at closure and keeps existing plans accessible', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T22:59:59Z'));
    render(<OgabasseySantaSavingsDetails pathPrefix="" />);

    expect(screen.getByRole('heading', { name: 'How to join' })).toBeVisible();
    act(() => vi.advanceTimersByTime(1_000));

    expect(screen.getByText(/challenge has ended/i)).toBeVisible();
    expect(
      screen.queryByRole('heading', { name: 'How to join' })
    ).not.toBeInTheDocument();
    const walletLink = screen.getByRole('link', {
      name: 'Open challenge in the app',
    });
    expect(walletLink).toHaveAttribute(
      'href',
      'ogabassey://wallet/savings/santa'
    );
    expect(walletLink).toHaveAccessibleDescription(/If the app doesn’t open/i);
    expect(screen.getByRole('link', { name: 'App Store' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Google Play' })).toBeVisible();
  });
});
