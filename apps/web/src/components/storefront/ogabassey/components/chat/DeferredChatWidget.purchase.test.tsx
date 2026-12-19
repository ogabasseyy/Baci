import './DeferredChatWidget.test-support';
import { render, screen } from '@testing-library/react';
import { usePathname } from 'next/navigation';
import { afterEach, expect, it, vi } from 'vitest';
import { DeferredChatWidget } from './DeferredChatWidget';

afterEach(() => {
  vi.useRealTimers();
  vi.mocked(usePathname).mockReset();
});

it.each(['/cart', '/ogabassey/cart/', '/ogabassey.com/cart', '/checkout/payment'])(
  'removes the Santa launcher and campaign link on %s and restores them on return',
  (path) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-18T08:00:00Z'));
    const widget = () => <DeferredChatWidget holidayCampaignHref="/black-friday#wishes" />;
    vi.mocked(usePathname).mockReturnValue('/products/cart-organizer');
    const view = render(widget());
    const santa = () => view.container.querySelector('.ogabassey-chat-button--santa');
    expect(santa()).toBeVisible();
    vi.mocked(usePathname).mockReturnValue(path);
    view.rerender(widget());
    expect(santa()).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link', { name: 'About the campaign' })).toBeNull();
    vi.mocked(usePathname).mockReturnValue('/ogabassey');
    view.rerender(widget());
    expect(santa()).toBeVisible();
  }
);
