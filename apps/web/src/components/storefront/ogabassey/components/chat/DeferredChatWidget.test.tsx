// @vitest-environment-options {"url":"https://shop.example.com"}
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { useState } from 'react';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/app/(storefront)/storefront-chat-style-loader', () => ({
  StorefrontChatStyleLoader: ({ children }: ComponentProps<'div'>) => children,
}));

vi.mock('next/navigation', () => ({
  usePathname: vi.fn(() => '/ogabassey'),
}));

vi.mock('next/link', () => ({
  default: ({ children, ...props }: ComponentProps<'a'>) => (
    <a {...props}>{children}</a>
  ),
}));

vi.mock('@/hooks/cart', () => ({
  useCart: vi.fn(() => ({
    isCartOpen: false,
  })),
  useCartSafe: vi.fn(() => null),
}));

vi.mock('../../providers/v2-theme-context', () => ({
  useV2Theme: vi.fn(() => ({
    theme: 'standard',
  })),
}));

import { OgabasseySantaWishInfo } from '@/app/(storefront)/ogabassey/ogabassey-santa-wish-info';
import { ChatwootWidget } from '@/components/storefront/chatwoot-widget';
import {
  config as chatwootConfig,
  resetChatwootGlobals,
} from '@/components/storefront/chatwoot-widget.test-support';
import { useCart } from '@/hooks/cart';
import { useV2Theme } from '../../providers/v2-theme-context';
import { DeferredChatWidget } from './DeferredChatWidget';

describe('DeferredChatWidget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetChatwootGlobals();
    vi.mocked(useCart).mockReturnValue({
      isCartOpen: false,
    } as ReturnType<typeof useCart>);
  });

  it('renders the launcher immediately without loading the chat runtime', () => {
    const loadChatWidget = vi.fn().mockResolvedValue({
      ChatWidget: () => <div>Loaded chat runtime</div>,
    });

    render(<DeferredChatWidget loadChatWidget={loadChatWidget} />);

    expect(
      screen.getByRole('button', { name: 'Open AI chat assistant' })
    ).toBeInTheDocument();
    expect(loadChatWidget).not.toHaveBeenCalled();
    expect(screen.queryByText('Loaded chat runtime')).not.toBeInTheDocument();
  });

  it('keeps the unloaded seasonal launcher free of late images', () => {
    vi.mocked(useV2Theme).mockReturnValueOnce({
      ...useV2Theme(),
      theme: 'santa',
    });

    render(<DeferredChatWidget />);

    const launcher = screen.getByRole('button', { name: 'Open AI chat assistant' });
    expect(launcher.querySelector('img')).toBeNull();
    expect(launcher).toHaveTextContent('AI');
  });

  it('keeps pre-Christmas enquiries available when the configured Chatwoot SDK fails', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T08:00:00Z'));
    try {
      render(
        <ChatwootWidget config={chatwootConfig}>
          <DeferredChatWidget holidayCampaignHref="/black-friday#wishes" />
          <OgabasseySantaWishInfo pathPrefix="/ogabassey" />
        </ChatwootWidget>
      );
      expect(screen.getByRole('link', { name: 'About the campaign' }))
        .toHaveAttribute('href', '/black-friday#wishes');
      const info = within(
        screen.getByRole('region', { name: 'About the campaign' })
      );
      fireEvent.click(info.getByRole('button', { name: 'Ask a question' }));
      const script = document.getElementById('baci-chatwoot-sdk');
      expect(script).toBeInTheDocument();
      fireEvent.error(script as HTMLElement);
      expect(document.querySelector('[data-holiday-chatwoot-launcher]'))
        .not.toBeInTheDocument();
      expect(info.getByRole('link', { name: 'Ask a question' })).toHaveAttribute(
        'href',
        '/ogabassey/contact'
      );
      expect(
        info.getByText('Santa starts taking wishes on December 25.')
      ).toBeVisible();
      expect(
        info.queryByRole('button', { name: 'Send your wish to Santa' })
      ).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('withholds the festive launcher while Chatwoot configuration is pending', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T08:00:00Z'));
    try {
      render(
        <ChatwootWidget config={null} configPending>
          <DeferredChatWidget holidayCampaignHref="/black-friday#wishes" />
        </ChatwootWidget>
      );

      expect(screen.queryByRole('button', { name: 'Ask a question' }))
        .not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Open AI chat assistant' }))
        .not.toBeInTheDocument();
      expect(document.querySelector('[data-holiday-chatwoot-launcher]'))
        .not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('loads the chat runtime only after the launcher is clicked', async () => {
    const loadChatWidget = vi.fn().mockResolvedValue({
      ChatWidget: ({ openOnMount }: { openOnMount?: boolean }) => (
        <div>{openOnMount ? 'Loaded chat runtime open' : 'Loaded chat runtime'}</div>
      ),
    });

    const user = userEvent.setup();
    render(<DeferredChatWidget loadChatWidget={loadChatWidget} />);

    await user.click(
      screen.getByRole('button', { name: 'Open AI chat assistant' })
    );

    expect(loadChatWidget).toHaveBeenCalledOnce();
    expect(
      await screen.findByText('Loaded chat runtime open')
    ).toBeInTheDocument();
  });

  it('announces a failed runtime load and lets the shopper retry', async () => {
    const loadChatWidget = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({
        ChatWidget: () => <div>Loaded chat runtime</div>,
      });

    const user = userEvent.setup();
    render(<DeferredChatWidget loadChatWidget={loadChatWidget} />);
    const launcher = screen.getByRole('button', {
      name: 'Open AI chat assistant',
    });

    await user.click(launcher);
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Chat could not load. Try again.'
    );
    expect(launcher).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(await screen.findByText('Loaded chat runtime')).toBeInTheDocument();
  });

  it('keeps the launcher mounted but hidden while the cart is open', () => {
    vi.mocked(useCart).mockReturnValue({
      isCartOpen: true,
    } as ReturnType<typeof useCart>);

    const loadChatWidget = vi.fn().mockResolvedValue({
      ChatWidget: () => <div>Loaded chat runtime</div>,
    });

    const { container } = render(
      <DeferredChatWidget loadChatWidget={loadChatWidget} />
    );
    const anchor = container.querySelector('.ogabassey-chat-anchor');

    expect(anchor).toHaveClass('ogabassey-chat-anchor--hidden');
    expect(anchor).toHaveAttribute('data-mobile-offset', 'default');
    expect(anchor).toHaveAttribute('data-mobile-offset-cart', '6.75rem');
    expect(anchor).toHaveAttribute('data-mobile-offset-default', '1rem');
    expect(anchor).toHaveAttribute('data-mobile-offset-product', '1rem');
    expect(anchor).toHaveAttribute('data-mobile-offset-screen', '1rem');
    expect(
      screen.getByRole('button', { name: 'Open AI chat assistant' })
    ).toBeInTheDocument();
    expect(loadChatWidget).not.toHaveBeenCalled();
  });

  it('suppresses the AI launcher during SSR and while configured Chatwoot is loading, and falls back on SDK error', () => {
    const ssrHtml = renderToString(
      <ChatwootWidget config={chatwootConfig}>
        <DeferredChatWidget />
      </ChatwootWidget>
    );
    expect(ssrHtml).not.toContain('Open AI chat assistant');

    const { rerender } = render(
      <ChatwootWidget config={chatwootConfig}>
        <DeferredChatWidget />
      </ChatwootWidget>
    );

    expect(
      screen.queryByRole('button', { name: 'Open AI chat assistant' })
    ).not.toBeInTheDocument();
    expect(document.getElementById('baci-chatwoot-sdk')).toBeNull();
    fireEvent.pointerDown(window);
    const script = document.getElementById('baci-chatwoot-sdk');
    expect(script).not.toBeNull();

    // If sdk.js fails to load, the legacy Sparkles launcher appears as fallback.
    fireEvent.error(script as HTMLElement);
    expect(
      screen.getByRole('button', { name: 'Open AI chat assistant' })
    ).toBeInTheDocument();

    // Non-Chatwoot merchants (config=null) render the AI launcher directly.
    rerender(
      <ChatwootWidget config={null}>
        <DeferredChatWidget />
      </ChatwootWidget>
    );
    expect(
      screen.getByRole('button', { name: 'Open AI chat assistant' })
    ).toBeInTheDocument();
  });

  it('suppresses the AI launcher while storefront Chatwoot config is still pending', () => {
    const ssrPendingHtml = renderToString(
      <ChatwootWidget config={null} configPending>
        <DeferredChatWidget />
      </ChatwootWidget>
    );
    expect(ssrPendingHtml).not.toContain('Open AI chat assistant');

    const { rerender } = render(
      <ChatwootWidget config={null} configPending>
        <DeferredChatWidget />
      </ChatwootWidget>
    );
    expect(
      screen.queryByRole('button', { name: 'Open AI chat assistant' })
    ).not.toBeInTheDocument();

    rerender(
      <ChatwootWidget config={null} configPending={false}>
        <DeferredChatWidget />
      </ChatwootWidget>
    );
    expect(
      screen.getByRole('button', { name: 'Open AI chat assistant' })
    ).toBeInTheDocument();
  });

  it('preserves an activated AI chat runtime while Chatwoot is the visible chat', async () => {
    (window as Window & {
      chatwootSDK?: {
        run: (options: { websiteToken: string; baseUrl: string }) => void;
      };
    }).chatwootSDK = {
      run: vi.fn(({ websiteToken, baseUrl }) => {
        (window as Window & {
          $chatwoot?: { websiteToken: string; baseUrl: string };
        }).$chatwoot = { websiteToken, baseUrl };
      }),
    };
    const ChatRuntime = () => {
      const [count, setCount] = useState(0);
      return (
        <button onClick={() => setCount((value) => value + 1)}>
          AI {count}
        </button>
      );
    };
    const loadChatWidget = vi.fn().mockResolvedValue({
      ChatWidget: ChatRuntime,
    });
    const user = userEvent.setup();
    const view = render(
      <ChatwootWidget config={null}>
        <DeferredChatWidget loadChatWidget={loadChatWidget} />
      </ChatwootWidget>
    );

    await user.click(
      screen.getByRole('button', { name: 'Open AI chat assistant' })
    );
    await user.click(await screen.findByRole('button', { name: 'AI 0' }));

    view.rerender(
      <ChatwootWidget config={chatwootConfig}>
        <DeferredChatWidget loadChatWidget={loadChatWidget} />
      </ChatwootWidget>
    );

    fireEvent.pointerDown(window);
    fireEvent.load(document.getElementById('baci-chatwoot-sdk') as HTMLElement);
    fireEvent(window, new Event('chatwoot:ready'));

    expect(
      screen.getByRole('button', { name: 'AI 1', hidden: true })
    ).toBeInTheDocument();
    expect(
      screen
        .getByRole('button', { name: 'AI 1', hidden: true })
        .closest('[hidden]')
    ).toBeInTheDocument();

    view.rerender(
      <ChatwootWidget config={null}>
        <DeferredChatWidget loadChatWidget={loadChatWidget} />
      </ChatwootWidget>
    );

    expect(screen.getByRole('button', { name: 'AI 1' })).toBeInTheDocument();
  });
});
