import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentType } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dynamicMockState } from './swap-next-dynamic.test-support';

vi.mock('next/dynamic', async () => {
  const { createNextDynamicMock } = await import(
    './swap-next-dynamic.test-support'
  );
  return createNextDynamicMock();
});

const mocks = vi.hoisted(() => ({
  fetchWithCsrf: vi.fn(),
  useMerchantSafe: vi.fn(),
  extractVideoFrames: vi.fn(),
}));

vi.mock('@/lib/storefront/extract-video-frames', () => ({
  extractVideoFrames: mocks.extractVideoFrames,
}));

vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: mocks.fetchWithCsrf,
}));

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: mocks.useMerchantSafe,
}));

import { OgabasseyV2Swap } from './swap';
import { SwapTradeInModalBoundary } from './swap-trade-in-modal-boundary';

describe('OgabasseyV2Swap deferred modal loading', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    dynamicMockState.loaderOverride = null;
    mocks.fetchWithCsrf.mockReset();
    mocks.extractVideoFrames.mockReset();
    mocks.extractVideoFrames.mockRejectedValue(new Error('unsupported'));
    mocks.useMerchantSafe.mockReturnValue({ merchant: null });
  });

  it('keeps the trade-in modal unmounted until requested and closes it with Escape', async () => {
    render(<OgabasseyV2Swap />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /start ai trade-in/i }));
    const dialog = await screen.findByRole(
      'dialog',
      { name: /trade-in estimate/i },
      { timeout: 15000 }
    );
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    );
  }, 20000);

  it('shows accessible loading feedback through the click path while the modal chunk is pending', async () => {
    let resolveModal!: (value: ComponentType<never>) => void;
    dynamicMockState.loaderOverride = () =>
      new Promise((resolve) => {
        resolveModal = resolve;
      });

    render(<OgabasseyV2Swap />);
    const startButton = screen.getByRole('button', {
      name: /start ai trade-in/i,
    });
    expect(() => {
      fireEvent.pointerEnter(startButton);
      fireEvent.focus(startButton);
    }).not.toThrow();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    fireEvent.click(startButton);

    const status = await screen.findByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).toHaveTextContent(/loading trade-in estimator/i);

    const mod = await import('./swap-trade-in-modal');
    resolveModal(mod.TradeInModal);

    expect(
      await screen.findByRole('dialog', { name: /trade-in estimate/i })
    ).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('focuses Try again, logs error telemetry, and recovers on retry when loading the modal chunk fails', async () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    let attempts = 0;
    dynamicMockState.loaderOverride = async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('ChunkLoadError: Loading chunk swap-trade-in failed');
      }
      const mod = await import('./swap-trade-in-modal');
      return mod.TradeInModal;
    };

    try {
      render(<OgabasseyV2Swap />);
      const startButton = screen.getByRole('button', {
        name: /start ai trade-in/i,
      });
      fireEvent.click(startButton);

      const errorDialog = await screen.findByRole('dialog', {
        name: /trade-in estimator error/i,
      });
      expect(errorDialog).toHaveTextContent(
        /could not load the trade-in estimator/i
      );
      const reloadButton = screen.getByRole('button', { name: /reload page/i });
      const tryAgainButton = screen.getByRole('button', { name: /try again/i });
      expect(reloadButton).toHaveFocus();
      expect(tryAgainButton).toBeInTheDocument();
      expect(consoleError).toHaveBeenCalledWith(
        'Trade-in modal failed to load or render:',
        expect.objectContaining({
          message: 'ChunkLoadError: Loading chunk swap-trade-in failed',
        }),
        expect.any(String)
      );

      fireEvent.click(tryAgainButton);
      expect(
        await screen.findByRole('dialog', { name: /trade-in estimate/i })
      ).toBeInTheDocument();
      expect(attempts).toBe(2);

      fireEvent.keyDown(
        screen.getByRole('dialog', { name: /trade-in estimate/i }),
        { key: 'Escape' }
      );
      await waitFor(() => expect(startButton).toHaveFocus());
    } finally {
      consoleError.mockRestore();
    }
  });

  it('closes a failed chunk load alert, restores focus, and resets state cleanly on reopen', async () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    let attempts = 0;
    dynamicMockState.loaderOverride = async () => {
      attempts += 1;
      if (attempts <= 2) {
        throw new Error('ChunkLoadError: network error');
      }
      const mod = await import('./swap-trade-in-modal');
      return mod.TradeInModal;
    };

    try {
      render(<OgabasseyV2Swap />);
      const startButton = screen.getByRole('button', {
        name: /start ai trade-in/i,
      });
      fireEvent.click(startButton);

      await screen.findByRole('dialog', {
        name: /trade-in estimator error/i,
      });
      // For ChunkLoadError, Reload page is promoted as the focused primary CTA
      // (production stale-deploy chunks need a full reload, whereas the JSDOM
      // React.lazy mock below verifies boundary retry/reopen wiring).
      expect(screen.getByRole('button', { name: /reload page/i })).toHaveFocus();

      fireEvent.click(screen.getByRole('button', { name: /^close$/i }));
      expect(
        screen.queryByRole('dialog', { name: /trade-in estimator error/i })
      ).not.toBeInTheDocument();
      expect(startButton).toHaveFocus();

      // Reopen while still failing: document-level trap pulls outside focus back in
      // and Escape dismisses cleanly; subsequent Try again succeeds.
      fireEvent.click(startButton);
      const errorDialog = await screen.findByRole('dialog', {
        name: /trade-in estimator error/i,
      });
      expect(errorDialog).toHaveAttribute('aria-modal', 'true');
      const reopenedReload = screen.getByRole('button', {
        name: /reload page/i,
      });
      const closeButton = screen.getByRole('button', { name: /^close$/i });
      expect(reopenedReload).toHaveFocus();

      fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
      expect(closeButton).toHaveFocus();
      fireEvent.keyDown(document, { key: 'Tab' });
      expect(reopenedReload).toHaveFocus();

      // Focus moves outside the dialog (e.g. background control); Tab brings it back in.
      startButton.focus();
      expect(startButton).toHaveFocus();
      fireEvent.keyDown(document, { key: 'Tab' });
      expect(reopenedReload).toHaveFocus();

      // Escape dismisses even when dispatched at document level.
      startButton.focus();
      fireEvent.keyDown(document, { key: 'Escape' });
      await waitFor(() =>
        expect(
          screen.queryByRole('dialog', { name: /trade-in estimator error/i })
        ).not.toBeInTheDocument()
      );
      expect(startButton).toHaveFocus();

      fireEvent.click(startButton);
      expect(
        await screen.findByRole('dialog', { name: /trade-in estimate/i })
      ).toBeInTheDocument();
      expect(attempts).toBe(3);
    } finally {
      consoleError.mockRestore();
    }
  });

  it('invokes page reload recovery when Reload page is clicked', () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const onReload = vi.fn();

    function ThrowingChild(): never {
      throw new Error('ChunkLoadError: stale deployment chunk');
    }

    try {
      render(
        <SwapTradeInModalBoundary
          onClose={vi.fn()}
          onReload={onReload}
          onRetry={vi.fn()}
        >
          <ThrowingChild />
        </SwapTradeInModalBoundary>
      );

      expect(
        screen.getByRole('button', { name: /reload page/i })
      ).toHaveFocus();
      fireEvent.click(screen.getByRole('button', { name: /reload page/i }));
      expect(onReload).toHaveBeenCalledTimes(1);
    } finally {
      consoleError.mockRestore();
    }
  });

  it('focuses Try again as the primary action for non-chunk render failures', () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    function ThrowingChild(): never {
      throw new Error('Unexpected render failure');
    }

    try {
      render(
        <SwapTradeInModalBoundary
          onClose={vi.fn()}
          onReload={vi.fn()}
          onRetry={vi.fn()}
        >
          <ThrowingChild />
        </SwapTradeInModalBoundary>
      );

      expect(screen.getByRole('button', { name: /try again/i })).toHaveFocus();
    } finally {
      consoleError.mockRestore();
    }
  });
});
