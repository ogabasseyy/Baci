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
      { timeout: 5000 }
    );
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    );
  });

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

  it('allows retrying or closing with focus return if loading the modal chunk fails', async () => {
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

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(/could not load the trade-in estimator/i);

      fireEvent.click(screen.getByRole('button', { name: /try again/i }));
      expect(
        await screen.findByRole('dialog', { name: /trade-in estimate/i })
      ).toBeInTheDocument();
      expect(attempts).toBe(2);

      // Re-opening after a closed error resets state cleanly and returns focus.
      dynamicMockState.loaderOverride = async () => {
        throw new Error('ChunkLoadError: Loading chunk swap-trade-in failed');
      };
      fireEvent.keyDown(
        screen.getByRole('dialog', { name: /trade-in estimate/i }),
        { key: 'Escape' }
      );
      await waitFor(() => expect(startButton).toHaveFocus());
    } finally {
      consoleError.mockRestore();
    }
  });

  it('closes a failed chunk load alert and restores focus to the start button', async () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    dynamicMockState.loaderOverride = async () => {
      throw new Error('ChunkLoadError: network error');
    };

    try {
      render(<OgabasseyV2Swap />);
      const startButton = screen.getByRole('button', {
        name: /start ai trade-in/i,
      });
      fireEvent.click(startButton);

      await screen.findByRole('alert');
      fireEvent.click(screen.getByRole('button', { name: /^close$/i }));

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(startButton).toHaveFocus();
    } finally {
      consoleError.mockRestore();
    }
  });
});
