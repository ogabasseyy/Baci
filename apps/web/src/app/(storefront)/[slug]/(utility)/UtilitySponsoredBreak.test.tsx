import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { UtilitySponsoredBreak } from './UtilitySponsoredBreak';

vi.mock(
  '@/components/storefront/ogabassey/components/deferred-ad-unit',
  () => ({
    DeferredAdUnit: ({
      activateOnIdle,
      activateOnInteraction,
      activateOnScroll,
      placementKey,
      slotInstance,
      timeoutMs,
    }: {
      activateOnIdle?: boolean;
      activateOnInteraction?: boolean;
      activateOnScroll?: boolean;
      placementKey: string;
      slotInstance?: string;
      timeoutMs?: number;
    }) => (
      <div
        data-activate-on-idle={String(Boolean(activateOnIdle))}
        data-activate-on-interaction={String(Boolean(activateOnInteraction))}
        data-activate-on-scroll={String(Boolean(activateOnScroll))}
        data-placement={placementKey}
        data-slot-instance={slotInstance}
        data-testid="utility-ad-unit"
        data-timeout-ms={String(timeoutMs)}
      />
    ),
  })
);

describe('UtilitySponsoredBreak', () => {
  it('renders nothing for third-party merchants', () => {
    const { container } = render(
      <UtilitySponsoredBreak
        merchantSlug="other-merchant"
        slotInstance="swap-break"
      />
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('renders a 320px-safe, interaction-gated 300x250 unit for ogabassey', () => {
    render(
      <UtilitySponsoredBreak
        className="mb-10"
        merchantSlug="ogabassey"
        placementKey="BLOG_SIDEBAR"
        slotInstance="imei-checker"
      />
    );

    const ad = screen.getByTestId('utility-ad-unit');
    expect(ad).toHaveAttribute('data-placement', 'BLOG_SIDEBAR');
    expect(ad).toHaveAttribute('data-slot-instance', 'imei-checker');
    expect(ad).toHaveAttribute('data-activate-on-idle', 'false');
    expect(ad).toHaveAttribute('data-activate-on-interaction', 'true');
    expect(ad).toHaveAttribute('data-activate-on-scroll', 'true');
    expect(ad).toHaveAttribute('data-timeout-ms', '0');
    expect(ad.parentElement).toHaveClass(
      '-mx-4',
      'hidden',
      'min-[300px]:flex',
      'sm:mx-0',
      'mb-10'
    );
  });
});
