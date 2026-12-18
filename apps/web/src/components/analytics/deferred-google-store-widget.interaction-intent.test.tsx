import { act, fireEvent, render, screen } from '@testing-library/react';
import type React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeferredGoogleStoreWidget } from './deferred-google-store-widget';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
}));

type TestWidgetModule = {
  GoogleStoreWidget: ({
    activatedByInteraction,
    merchantCustomDomain,
    skipActivationDelay,
  }: {
    activatedByInteraction?: boolean;
    merchantCustomDomain?: string | null;
    skipActivationDelay?: boolean;
  }) => React.ReactElement;
};

function createTestWidgetModule(): TestWidgetModule {
  return {
    GoogleStoreWidget: ({
      activatedByInteraction,
      merchantCustomDomain,
      skipActivationDelay,
    }) => (
      <div
        data-activated-by-interaction={String(Boolean(activatedByInteraction))}
        data-testid="deferred-widget"
      >
        Widget {merchantCustomDomain} {String(skipActivationDelay)}
      </div>
    ),
  };
}

describe('DeferredGoogleStoreWidget interaction intent forwarding', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it('forwards activatedByInteraction=false when loaded strictly via timeout', async () => {
    const loadWidgetModule = vi
      .fn()
      .mockResolvedValue(createTestWidgetModule());

    render(
      <DeferredGoogleStoreWidget
        merchantCustomDomain="ogabassey.com"
        enabled
        loadWidgetModule={loadWidgetModule}
      />
    );

    await act(async () => {
      vi.advanceTimersByTime(20000);
      await Promise.resolve();
    });

    expect(screen.getByTestId('deferred-widget')).toHaveAttribute(
      'data-activated-by-interaction',
      'false'
    );
  });

  it('forwards activatedByInteraction=true when triggered by interaction', async () => {
    const loadWidgetModule = vi
      .fn()
      .mockResolvedValue(createTestWidgetModule());

    render(
      <DeferredGoogleStoreWidget
        merchantCustomDomain="ogabassey.com"
        enabled
        loadWidgetModule={loadWidgetModule}
      />
    );

    fireEvent.pointerDown(window);
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByTestId('deferred-widget')).toHaveAttribute(
      'data-activated-by-interaction',
      'true'
    );
  });

  it('preserves interaction intent when interaction occurs during a pending timeout import', async () => {
    let resolveWidgetModule: ((module: TestWidgetModule) => void) | undefined;
    const loadWidgetModule = vi.fn(
      () =>
        new Promise<TestWidgetModule>((resolve) => {
          resolveWidgetModule = resolve;
        })
    );

    render(
      <DeferredGoogleStoreWidget
        merchantCustomDomain="ogabassey.com"
        enabled
        loadWidgetModule={loadWidgetModule}
      />
    );

    await act(async () => {
      vi.advanceTimersByTime(20000);
      await Promise.resolve();
    });
    expect(loadWidgetModule).toHaveBeenCalledOnce();

    fireEvent.pointerDown(window);

    await act(async () => {
      resolveWidgetModule?.(createTestWidgetModule());
      await Promise.resolve();
    });

    expect(screen.getByTestId('deferred-widget')).toHaveAttribute(
      'data-activated-by-interaction',
      'true'
    );
  });

  it('preserves interaction intent across an automatic timeout retry after failed import', async () => {
    const loadWidgetModule = vi
      .fn()
      .mockRejectedValueOnce(new Error('Chunk failed'))
      .mockResolvedValueOnce(createTestWidgetModule());

    render(
      <DeferredGoogleStoreWidget
        merchantCustomDomain="ogabassey.com"
        enabled
        loadWidgetModule={loadWidgetModule}
      />
    );

    await act(async () => {
      fireEvent.pointerDown(window);
      await Promise.resolve();
    });
    expect(loadWidgetModule).toHaveBeenCalledOnce();

    await act(async () => {
      vi.advanceTimersByTime(20000);
      await Promise.resolve();
    });

    expect(loadWidgetModule).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('deferred-widget')).toHaveAttribute(
      'data-activated-by-interaction',
      'true'
    );
  });
});
