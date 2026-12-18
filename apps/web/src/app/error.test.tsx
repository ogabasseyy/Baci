import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AppError from './error';

const mockUseBoundaryErrorReport = vi.fn();

vi.mock('@/hooks/use-boundary-error-report', () => ({
  useBoundaryErrorReport: (...args: unknown[]) =>
    mockUseBoundaryErrorReport(...args),
}));

describe('AppError', () => {
  beforeEach(() => {
    mockUseBoundaryErrorReport.mockReset();
    mockUseBoundaryErrorReport.mockReturnValue(false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders a recoverable application error with a self-contained stylesheet', async () => {
    const reset = vi.fn();

    const { container } = render(
      <AppError error={new Error('boom')} reset={reset} />
    );

    expect(
      await screen.findByText(/our team has been notified/i)
    ).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveClass('baci-system-error-page');
    expect(container.querySelector('style')?.textContent).toContain(
      '.baci-system-error-button:focus-visible'
    );
    expect(screen.getByRole('button', { name: /try again/i })).toBeEnabled();
  });

  it('hands the caught error to the shared boundary error pipeline', async () => {
    const error = Object.assign(new Error('tracked'), { digest: 'abc123' });

    render(<AppError error={error} reset={vi.fn()} />);

    await waitFor(() => {
      expect(mockUseBoundaryErrorReport).toHaveBeenCalledWith(error, {
        routeSurface: 'app',
        logLabel: 'Client-side application error',
      });
    });
  });

  it('renders the chunk-recovery notice instead of the error card while a reload is pending', async () => {
    mockUseBoundaryErrorReport.mockReturnValue(true);

    render(<AppError error={new Error('chunk boom')} reset={vi.fn()} />);

    expect(await screen.findByRole('status')).toHaveTextContent(
      /updating to the latest version/i
    );
    expect(
      screen.queryByRole('heading', { name: /something went wrong/i })
    ).not.toBeInTheDocument();
  });

  it('keeps minimal recovery controls mounted if lazy view import rejects', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.resetModules();
    vi.doMock('./app-error-view', () => {
      throw new Error('ChunkLoadError: failed to fetch');
    });

    const { default: IsolatedAppError } = await import('./error');
    const reset = vi.fn();

    render(<IsolatedAppError error={new Error('boom')} reset={reset} />);

    const retryButton = await screen.findByRole('button', {
      name: /try again/i,
    });
    retryButton.click();
    expect(reset).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('link', { name: /return home/i })).toHaveAttribute(
      'href',
      '/'
    );

    vi.doUnmock('./app-error-view');
    vi.resetModules();
  });
});
