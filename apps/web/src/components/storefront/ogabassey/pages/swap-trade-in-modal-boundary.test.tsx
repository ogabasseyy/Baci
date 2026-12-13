// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SwapTradeInModalBoundary } from './swap-trade-in-modal-boundary';

describe('SwapTradeInModalBoundary', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders children when no error is thrown', () => {
    render(
      <SwapTradeInModalBoundary
        onClose={vi.fn()}
        onReload={vi.fn()}
        onRetry={vi.fn()}
      >
        <div>Loaded modal content</div>
      </SwapTradeInModalBoundary>
    );

    expect(screen.getByText('Loaded modal content')).toBeInTheDocument();
  });

  it('logs error, focuses Reload page for ChunkLoadError, and invokes onReload', () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const onReload = vi.fn();

    function ChunkThrowingChild(): never {
      const error = new Error('Loading chunk swap-trade-in failed');
      error.name = 'ChunkLoadError';
      throw error;
    }

    render(
      <SwapTradeInModalBoundary
        onClose={vi.fn()}
        onReload={onReload}
        onRetry={vi.fn()}
      >
        <ChunkThrowingChild />
      </SwapTradeInModalBoundary>
    );

    const dialog = screen.getByRole('dialog', {
      name: /trade-in estimator error/i,
    });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const reloadButton = screen.getByRole('button', { name: /reload page/i });
    expect(reloadButton).toHaveFocus();
    expect(consoleError).toHaveBeenCalled();

    fireEvent.click(reloadButton);
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it('focuses Try again for non-chunk render failures and calls onRetry', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onRetry = vi.fn();

    function RenderThrowingChild(): never {
      throw new Error('Unexpected render failure');
    }

    render(
      <SwapTradeInModalBoundary
        onClose={vi.fn()}
        onReload={vi.fn()}
        onRetry={onRetry}
      >
        <RenderThrowingChild />
      </SwapTradeInModalBoundary>
    );

    const retryButton = screen.getByRole('button', { name: /try again/i });
    expect(retryButton).toHaveFocus();

    fireEvent.click(retryButton);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('calls onClose on Close button click and Escape keydown', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onClose = vi.fn();

    function FailingChild(): never {
      throw new Error('ChunkLoadError: network error');
    }

    const { rerender } = render(
      <SwapTradeInModalBoundary
        onClose={onClose}
        onReload={vi.fn()}
        onRetry={vi.fn()}
      >
        <FailingChild />
      </SwapTradeInModalBoundary>
    );

    fireEvent.click(screen.getByRole('button', { name: /^close$/i }));
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(
      <SwapTradeInModalBoundary
        onClose={onClose}
        onReload={vi.fn()}
        onRetry={vi.fn()}
      >
        <FailingChild />
      </SwapTradeInModalBoundary>
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('uses CSS theme variables instead of hardcoded color literals', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    function ThrowingChild(): never {
      throw new Error('boom');
    }

    render(
      <SwapTradeInModalBoundary
        onClose={vi.fn()}
        onReload={vi.fn()}
        onRetry={vi.fn()}
      >
        <ThrowingChild />
      </SwapTradeInModalBoundary>
    );

    const dialog = screen.getByRole('dialog');
    const card = dialog.firstElementChild as HTMLElement;
    expect(dialog.style.background).toContain('var(--swap-overlay');
    expect(card.style.background).toContain('var(--swap-paper');
    expect(card.style.color).toContain('var(--swap-ink');
    expect(card.style.border).toContain('var(--swap-line');
    expect(card.style.boxShadow).toContain('var(--swap-shadow');
    expect(
      `${dialog.style.background} ${card.style.background} ${card.style.color} ${card.style.border} ${card.style.boxShadow}`
    ).not.toMatch(/#[0-9a-f]{3,8}|rgba?\(/i);
  });
});
