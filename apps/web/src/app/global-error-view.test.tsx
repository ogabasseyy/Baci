import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import GlobalErrorView from './global-error-view';

const mockUseBoundaryErrorReport = vi.fn();

vi.mock('@/hooks/use-boundary-error-report', () => ({
  useBoundaryErrorReport: (error: Error, options: unknown) =>
    mockUseBoundaryErrorReport(error, options),
}));

vi.mock('@/components/system/chunk-recovery-notice', () => ({
  ChunkRecoveryNotice: ({ wrapInDocument }: { wrapInDocument?: boolean }) => (
    <div
      data-testid="chunk-recovery-notice"
      data-wrap-in-document={String(Boolean(wrapInDocument))}
    />
  ),
}));

describe('GlobalErrorView', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalLocation = window.location;

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseBoundaryErrorReport.mockReturnValue(false);
  });

  afterEach(() => {
    vi.stubEnv('NODE_ENV', originalNodeEnv);
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
  });

  it('renders ChunkRecoveryNotice with wrapInDocument when recovering', () => {
    mockUseBoundaryErrorReport.mockReturnValue(true);

    render(<GlobalErrorView error={new Error('Chunk outage')} />);

    expect(screen.getByTestId('chunk-recovery-notice')).toHaveAttribute(
      'data-wrap-in-document',
      'true'
    );
  });

  it('renders critical error UI and reloads the window on Refresh application click', () => {
    const reload = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { reload },
    });
    const error = new Error('Fatal failure');

    render(<GlobalErrorView error={error} />);

    expect(mockUseBoundaryErrorReport).toHaveBeenCalledWith(error, {
      routeSurface: 'global',
      logLabel: 'Global application error',
    });
    expect(
      screen.getByRole('heading', { name: 'Critical Error' })
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Refresh application' })
    );
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('renders debug error message only in development mode', () => {
    vi.stubEnv('NODE_ENV', 'development');
    const error = new Error('Global dev details');

    const { rerender } = render(<GlobalErrorView error={error} />);
    expect(screen.getByText('Error: Global dev details')).toBeInTheDocument();

    vi.stubEnv('NODE_ENV', 'production');
    rerender(<GlobalErrorView error={error} />);
    expect(screen.queryByText('Error: Global dev details')).toBeNull();
  });
});
