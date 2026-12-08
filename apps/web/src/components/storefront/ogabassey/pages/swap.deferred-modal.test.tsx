import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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

  it('shows accessible loading feedback while the deferred modal chunk loads on first open', () => {
    render(<OgabasseyV2Swap />);
    const startButton = screen.getByRole('button', {
      name: /start ai trade-in/i,
    });
    expect(() => {
      fireEvent.pointerEnter(startButton);
      fireEvent.focus(startButton);
    }).not.toThrow();

    expect(dynamicMockState.loadingFallback).not.toBeNull();
    const LoadingFallback = dynamicMockState.loadingFallback!;
    render(<LoadingFallback />);

    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).toHaveTextContent(/loading trade-in estimator/i);
  });
});
