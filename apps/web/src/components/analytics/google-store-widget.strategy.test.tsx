import { act, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantData } from '@/hooks/merchant/types';
import { GoogleStoreWidget } from './google-store-widget';

let deferScriptLoad = false;
let scheduledScriptStrategies: string[] = [];

vi.mock('next/script', () => ({
  default: ({
    id,
    src,
    strategy,
    onLoad,
  }: {
    id?: string;
    src?: string;
    strategy?: string;
    onLoad?: () => void;
  }) => {
    const mountedRef = useRef(false);

    useEffect(() => {
      if (!mountedRef.current) {
        mountedRef.current = true;
        if (strategy) {
          scheduledScriptStrategies.push(strategy);
        }
      }
      if (!deferScriptLoad) {
        onLoad?.();
      }
    }, [onLoad, strategy]);

    return <script data-strategy={strategy} data-testid={id} src={src} />;
  },
}));

const baseMerchant: MerchantData = {
  id: 'merchant-1',
  user_id: 'user-1',
  business_name: 'Ogabassey',
  business_type: 'electronics',
  slug: 'ogabassey',
  custom_domain: 'ogabassey.com',
};

describe('GoogleStoreWidget loading strategy', () => {
  beforeEach(() => {
    deferScriptLoad = false;
    scheduledScriptStrategies = [];
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it('uses lazyOnload after the defer timeout and when skipActivationDelay has no interaction', () => {
    const { unmount } = render(
      <GoogleStoreWidget merchant={baseMerchant} hostname="www.ogabassey.com" />
    );

    act(() => {
      vi.advanceTimersByTime(20000);
    });
    expect(screen.getByTestId('google-store-widget-script')).toHaveAttribute(
      'data-strategy',
      'lazyOnload'
    );
    unmount();

    render(
      <GoogleStoreWidget
        merchantCustomDomain="ogabassey.com"
        hostname="ogabassey.com"
        skipActivationDelay
      />
    );
    expect(screen.getByTestId('google-store-widget-script')).toHaveAttribute(
      'data-strategy',
      'lazyOnload'
    );
  });

  it('uses afterInteractive for pointerdown, keydown, and forwarded interaction triggers', async () => {
    const { unmount } = render(
      <GoogleStoreWidget merchant={baseMerchant} hostname="ogabassey.com" />
    );
    fireEvent.pointerDown(window);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByTestId('google-store-widget-script')).toHaveAttribute(
      'data-strategy',
      'afterInteractive'
    );
    unmount();

    const keyView = render(
      <GoogleStoreWidget merchant={baseMerchant} hostname="ogabassey.com" />
    );
    fireEvent.keyDown(window, { key: 'Tab' });
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByTestId('google-store-widget-script')).toHaveAttribute(
      'data-strategy',
      'afterInteractive'
    );
    keyView.unmount();

    render(
      <GoogleStoreWidget
        activatedByInteraction
        merchantCustomDomain="ogabassey.com"
        hostname="ogabassey.com"
        skipActivationDelay
      />
    );
    expect(screen.getByTestId('google-store-widget-script')).toHaveAttribute(
      'data-strategy',
      'afterInteractive'
    );
  });

  it('upgrades a pending lazyOnload script to afterInteractive via remount key on interaction before load finishes', async () => {
    deferScriptLoad = true;
    const { unmount } = render(
      <GoogleStoreWidget merchant={baseMerchant} hostname="ogabassey.com" />
    );

    act(() => {
      vi.advanceTimersByTime(20000);
    });
    expect(screen.getByTestId('google-store-widget-script')).toHaveAttribute(
      'data-strategy',
      'lazyOnload'
    );

    fireEvent.pointerDown(window);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByTestId('google-store-widget-script')).toHaveAttribute(
      'data-strategy',
      'afterInteractive'
    );
    expect(scheduledScriptStrategies).toEqual([
      'lazyOnload',
      'afterInteractive',
    ]);
    unmount();

    scheduledScriptStrategies = [];
    render(
      <GoogleStoreWidget
        merchant={baseMerchant}
        hostname="ogabassey.com"
        skipActivationDelay
      />
    );
    expect(screen.getByTestId('google-store-widget-script')).toHaveAttribute(
      'data-strategy',
      'lazyOnload'
    );

    fireEvent.keyDown(window, { key: 'Enter' });
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByTestId('google-store-widget-script')).toHaveAttribute(
      'data-strategy',
      'afterInteractive'
    );
    expect(scheduledScriptStrategies).toEqual([
      'lazyOnload',
      'afterInteractive',
    ]);
  });
});
