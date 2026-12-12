import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
  default: ({ children, href }: ComponentProps<'a'>) => (
    <a href={href}>{children}</a>
  ),
}));

describe('Ogabassey Santa wish information', () => {
  afterEach(() => {
    vi.useRealTimers();
    mockChatwootAvailable.mockReset().mockReturnValue(true);
    mockLauncherSuppressed.mockReset().mockReturnValue(true);
    mockRequestChatwootOpen.mockReset();
  });

  it.each([
    '#wishes',
    '#black-friday-offers',
    '',
  ])('only brings the wish panel into view for a late-mounted campaign target (%s)', (hash) => {
    const previousUrl = window.location.href;
    const original = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'scrollIntoView'
    );
    const scrollIntoView = vi.fn();
    try {
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
        configurable: true,
        value: scrollIntoView,
      });
      window.history.replaceState(null, '', `/black-friday${hash}`);
      render(<OgabasseySantaWishInfo pathPrefix="" />);
      if (hash !== '#wishes') {
        expect(scrollIntoView).not.toHaveBeenCalled();
        return;
      }
      const panel = screen.getByRole('region', { name: 'About the campaign' });
      expect(scrollIntoView.mock.contexts).toContain(panel);
    } finally {
      window.history.replaceState(null, '', previousUrl);
      if (original) {
        Object.defineProperty(
          HTMLElement.prototype,
          'scrollIntoView',
          original
        );
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
      }
    }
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
});
