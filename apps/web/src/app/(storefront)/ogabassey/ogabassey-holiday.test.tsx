import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OgabasseyHolidayHomeBanners } from './ogabassey-holiday-home-banners';
import { OgabasseySantaSavingsDetails } from './ogabassey-santa-savings-details';
import { OgabasseySantaWishInfo } from './ogabassey-santa-wish-info';

const {
  mockChatwootAvailable,
  mockLauncherSuppressed,
  mockRequestChatwootOpen,
} = vi.hoisted(() => ({
  mockChatwootAvailable: vi.fn(() => true),
  mockLauncherSuppressed: vi.fn(() => true),
  mockRequestChatwootOpen: vi.fn(),
}));

vi.mock('@/components/storefront/chatwoot-widget', () => ({
  useChatwootOpenAvailable: mockChatwootAvailable,
  useChatwootLauncherSuppressed: mockLauncherSuppressed,
}));

vi.mock('@/components/storefront/request-chatwoot-open', () => ({
  requestChatwootOpen: mockRequestChatwootOpen,
}));

vi.mock('@/components/storefront/santa-chat/santa-chat-dialog', () => ({
  SantaChatDialog: () => <textarea aria-label="Your wish" />,
}));

vi.mock('next/link', () => ({
  default: ({ children, ...props }: ComponentProps<'a'>) => (
    <a {...props}>{children}</a>
  ),
}));

describe('Ogabassey holiday storefront', () => {
  afterEach(() => {
    vi.useRealTimers();
    mockChatwootAvailable.mockReset().mockReturnValue(true);
    mockLauncherSuppressed.mockReset().mockReturnValue(true);
    mockRequestChatwootOpen.mockReset();
  });

  it('uses the December wish phase in the server HTML before hydration', () => {
    const html = renderToString(
      <OgabasseySantaWishInfo
        initialState={{ phase: 'coming', showSavingsBanner: true }}
        pathPrefix="/ogabassey"
      />
    );

    expect(html).toContain('Santa starts taking wishes on December 25.');
    expect(html).not.toContain('Santa is taking a break.');
  });

  it('shows different home destinations for the two campaigns', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T09:00:00Z'));

    render(<OgabasseyHolidayHomeBanners pathPrefix="/ogabassey" />);

    expect(
      screen.getByRole('link', { name: /about the campaign/i })
    ).toHaveAttribute('href', '/ogabassey/black-friday#wishes');
    expect(
      screen.getByRole('link', { name: /explore the challenge/i })
    ).toHaveAttribute('href', '/ogabassey/santa-savings');
    expect(
      screen.getByText('Santa starts taking wishes on December 25.')
    ).toBeVisible();
  });

  it('updates at Lagos midnight and retires the savings banner when December 25 ends', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-24T22:59:59Z'));

    render(<OgabasseyHolidayHomeBanners pathPrefix="" />);

    expect(
      screen.queryByRole('link', { name: /send your wish to santa/i })
    ).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(
      screen.getByRole('link', { name: /send your wish to santa/i })
    ).toHaveAttribute('href', '/black-friday#wishes');
    expect(
      screen.getByRole('link', { name: /explore the challenge/i })
    ).toHaveAttribute('href', '/santa-savings');
    act(() => {
      vi.setSystemTime(new Date('2026-12-25T23:00:00Z'));
      fireEvent.focus(window);
    });
    expect(
      screen.queryByRole('link', { name: /explore the challenge/i })
    ).not.toBeInTheDocument();
  });

  it('lets guests ask a question before opening and keeps the composer gated', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-24T22:59:59Z'));

    render(<OgabasseySantaWishInfo pathPrefix="/ogabassey" />);

    expect(
      screen.getByText('Santa starts taking wishes on December 25.')
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Send your wish to Santa' })
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ask a question' }));
    expect(mockRequestChatwootOpen).toHaveBeenCalledOnce();
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(
      screen.getByRole('button', { name: 'Send your wish to Santa' })
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Ask a question' })
    ).toBeVisible();
  });

  it.each([
    false,
    true,
  ])('offers a working contact page when Chatwoot is unavailable and launcher suppression is %s', (suppressed) => {
    mockChatwootAvailable.mockReturnValue(false);
    mockLauncherSuppressed.mockReturnValue(suppressed);

    render(<OgabasseySantaWishInfo pathPrefix="/ogabassey" />);

    expect(
      screen.getByRole('link', { name: 'Ask a question' })
    ).toHaveAttribute('href', '/ogabassey/contact');
    expect(mockRequestChatwootOpen).not.toHaveBeenCalled();
  });

  it('keeps the public enquiry open after the Lagos wish season ends', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T22:59:59Z'));
    render(<OgabasseySantaWishInfo pathPrefix="" />);
    act(() => {
      vi.advanceTimersByTime(1_000);
    });

    expect(screen.getByText('Santa is taking a break.')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Send your wish to Santa' })
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ask a question' }));
    expect(mockRequestChatwootOpen).toHaveBeenCalledOnce();
  });

  it('opens the separate wish composer on December 25', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-24T23:00:00Z'));
    render(<OgabasseySantaWishInfo pathPrefix="" />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Send your wish to Santa' })
    );
    expect(
      await screen.findByRole('textbox', { name: 'Your wish' })
    ).toBeVisible();
    expect(mockRequestChatwootOpen).not.toHaveBeenCalled();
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
    expect(
      screen.getByRole('link', { name: 'Open challenge in the app' })
    ).toHaveAttribute('href', 'ogabassey://wallet/savings/santa');
    expect(screen.getByRole('link', { name: 'App Store' })).toHaveAttribute(
      'href',
      'https://apps.apple.com/app/id6472735367'
    );
    expect(screen.getByRole('link', { name: 'Google Play' })).toHaveAttribute(
      'href',
      'https://play.google.com/store/apps/details?id=com.ogabassey.store'
    );
  });

  it('shows enrollment as open at midnight Lagos on December 7', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T23:00:00Z'));
    render(<OgabasseySantaSavingsDetails pathPrefix="/ogabassey" />);

    expect(screen.getByRole('heading', { name: 'How to join' })).toBeVisible();
    expect(screen.getByText(/^New shoppers can join\./)).toBeVisible();
    expect(
      screen.queryByText(/Enrollment opens at midnight/)
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Santa campaign enquiries' })
    ).toHaveAttribute('href', '/ogabassey/black-friday#wishes');
  });

  it('keeps existing plans accessible from the public Savings page after closure', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T23:00:00Z'));
    render(<OgabasseySantaSavingsDetails pathPrefix="" />);

    expect(screen.getByText(/challenge has ended/i)).toBeVisible();
    expect(
      screen.queryByRole('heading', { name: 'How to join' })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Open challenge in the app' })
    ).toHaveAttribute('href', 'ogabassey://wallet/savings/santa');
  });
});
