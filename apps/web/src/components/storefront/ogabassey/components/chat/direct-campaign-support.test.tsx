// @vitest-environment-options {"url":"https://shop.example.com"}
import { fireEvent, render, screen, within } from '@testing-library/react';

import './DeferredChatWidget.test-support';

import { beforeEach, expect, it, vi } from 'vitest';

import { OgabasseySantaWishInfo } from '@/app/(storefront)/ogabassey/ogabassey-santa-wish-info';
import { ChatwootWidget } from '@/components/storefront/chatwoot-widget';
import {
  config as chatwootConfig,
  resetChatwootGlobals,
} from '@/components/storefront/chatwoot-widget.test-support';
import { useCart } from '@/hooks/cart';

import { DeferredChatWidget } from './DeferredChatWidget';

beforeEach(() => {
  vi.clearAllMocks();
  resetChatwootGlobals();
  vi.mocked(useCart).mockReturnValue({
    isCartOpen: false,
  } as ReturnType<typeof useCart>);
});

it('keeps explicit campaign support separate from direct shopping', () => {
  vi.useFakeTimers();
  vi.stubEnv('NEXT_PUBLIC_OGABASSEY_DIRECT_CHAT', 'true');
  vi.setSystemTime(new Date('2026-12-01T08:00:00Z'));
  try {
    render(
      <ChatwootWidget config={{ ...chatwootConfig, storeSlug: 'ogabassey' }}>
        <DeferredChatWidget holidayCampaignHref="/black-friday#wishes" />
        <OgabasseySantaWishInfo pathPrefix="/ogabassey" />
      </ChatwootWidget>
    );
    expect(
      document.querySelector('[data-holiday-chatwoot-launcher]')
    ).toBeNull();
    expect(document.getElementById('baci-chatwoot-sdk')).toBeNull();
    const info = within(
      screen.getByRole('region', { name: 'About the campaign' })
    );
    fireEvent.click(info.getByRole('button', { name: 'Ask a question' }));
    expect(document.getElementById('baci-chatwoot-sdk')).toBeInTheDocument();
  } finally {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  }
});
