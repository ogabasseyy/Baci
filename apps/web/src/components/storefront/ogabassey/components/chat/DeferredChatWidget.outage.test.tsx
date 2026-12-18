// @vitest-environment-options {"url":"https://shop.example.com"}
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/app/(storefront)/storefront-chat-style-loader', () => ({
  StorefrontChatStyleLoader: ({ children }: ComponentProps<'div'>) => children,
}));

vi.mock('next/navigation', () => ({
  usePathname: vi.fn(() => '/ogabassey'),
}));

vi.mock('next/image', () => ({ default: () => null }));

vi.mock('next/link', () => ({
  default: ({ children, href }: ComponentProps<'a'>) => (
    <a href={href}>{children}</a>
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

import { ChatwootWidget } from '@/components/storefront/chatwoot-widget';
import {
  config as chatwootConfig,
  resetChatwootGlobals,
} from '@/components/storefront/chatwoot-widget.test-support';
import { useCart } from '@/hooks/cart';
import { DeferredChatWidget } from './DeferredChatWidget';

describe('DeferredChatWidget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetChatwootGlobals();
    vi.mocked(useCart).mockReturnValue({
      isCartOpen: false,
    } as ReturnType<typeof useCart>);
  });

  it.each([true, false])('falls back after a stalled SDK and respects open intent %s', async (clicked) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T08:00:00Z'));
    const loadChatWidget = vi.fn().mockResolvedValue({
      ChatWidget: () => <div>Local assistant</div>,
    });
    try {
      render(
        <ChatwootWidget config={chatwootConfig}>
          <DeferredChatWidget loadChatWidget={loadChatWidget} holidayCampaignHref="/black-friday#wishes" />
        </ChatwootWidget>
      );
      fireEvent.scroll(window);
      const launcher = screen.getByRole('button', { name: 'Ask a question' });
      if (clicked) fireEvent.click(launcher);
      await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
      expect(loadChatWidget).toHaveBeenCalledTimes(clicked ? 1 : 0);
      if (clicked) expect(screen.getByText('Local assistant')).toBeVisible();
      else expect(launcher).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });
});
