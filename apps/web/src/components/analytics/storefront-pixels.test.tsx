import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MerchantWithAnalytics } from './analytics-pixel-provider';
import { StorefrontPixels } from './storefront-pixels';

vi.mock('./chatgpt-pixel', () => ({
  ChatgptPixel: ({ pixelId }: { pixelId: string }) => (
    <div data-testid="chatgpt-pixel" data-pixel-id={pixelId} />
  ),
}));

vi.mock('./facebook-pixel', () => ({
  FacebookPixel: ({ pixelId }: { pixelId: string }) => (
    <div data-testid="facebook-pixel" data-pixel-id={pixelId} />
  ),
}));

vi.mock('./twitter-pixel', () => ({
  TwitterPixel: ({
    pixelId,
    eventIds,
  }: {
    pixelId: string;
    eventIds?: Record<string, string>;
  }) => (
    <div
      data-testid="twitter-pixel"
      data-pixel-id={pixelId}
      data-events={JSON.stringify(eventIds ?? {})}
    />
  ),
}));

vi.mock('./tiktok-pixel', () => ({
  TikTokPixel: ({ pixelId }: { pixelId: string }) => (
    <div data-testid="tiktok-pixel" data-pixel-id={pixelId} />
  ),
}));

vi.mock('./snapchat-pixel', () => ({
  SnapchatPixel: ({ pixelId }: { pixelId: string }) => (
    <div data-testid="snapchat-pixel" data-pixel-id={pixelId} />
  ),
}));

describe('StorefrontPixels', () => {
  it('renders nothing when settings is null or has no pixel IDs', () => {
    const { container, rerender } = render(
      <StorefrontPixels settings={null} />
    );
    expect(container).toBeEmptyDOMElement();

    rerender(<StorefrontPixels settings={{}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders only configured pixels with matching props', () => {
    const settings: MerchantWithAnalytics = {
      chatgpt_pixel_id: 'oaiq-1',
      facebook_pixel_id: 'fb-2',
      twitter_pixel_id: 'tw-3',
      twitter_event_ids: { purchase: 'tw-purchase-evt' },
      tiktok_pixel_id: 'tt-4',
      snapchat_pixel_id: 'sc-5',
    };

    render(<StorefrontPixels settings={settings} />);

    expect(screen.getByTestId('chatgpt-pixel')).toHaveAttribute(
      'data-pixel-id',
      'oaiq-1'
    );
    expect(screen.getByTestId('facebook-pixel')).toHaveAttribute(
      'data-pixel-id',
      'fb-2'
    );
    expect(screen.getByTestId('twitter-pixel')).toHaveAttribute(
      'data-pixel-id',
      'tw-3'
    );
    expect(screen.getByTestId('twitter-pixel')).toHaveAttribute(
      'data-events',
      '{"purchase":"tw-purchase-evt"}'
    );
    expect(screen.getByTestId('tiktok-pixel')).toHaveAttribute(
      'data-pixel-id',
      'tt-4'
    );
    expect(screen.getByTestId('snapchat-pixel')).toHaveAttribute(
      'data-pixel-id',
      'sc-5'
    );
  });

  it('omits unconfigured pixels when only a subset is set', () => {
    render(
      <StorefrontPixels
        settings={{
          facebook_pixel_id: 'fb-only',
        }}
      />
    );

    expect(screen.getByTestId('facebook-pixel')).toBeInTheDocument();
    expect(screen.queryByTestId('chatgpt-pixel')).toBeNull();
    expect(screen.queryByTestId('twitter-pixel')).toBeNull();
    expect(screen.queryByTestId('tiktok-pixel')).toBeNull();
    expect(screen.queryByTestId('snapchat-pixel')).toBeNull();
  });
});
