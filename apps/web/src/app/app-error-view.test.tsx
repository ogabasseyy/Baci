import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AppErrorView from './app-error-view';

const mockUseBoundaryErrorReport = vi.fn();

vi.mock('@/hooks/use-boundary-error-report', () => ({
  useBoundaryErrorReport: (error: Error, options: unknown) =>
    mockUseBoundaryErrorReport(error, options),
}));

vi.mock('@/components/system/chunk-recovery-notice', () => ({
  ChunkRecoveryNotice: () => <div data-testid="chunk-recovery-notice" />,
}));

describe('AppErrorView', () => {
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

  it('renders ChunkRecoveryNotice when chunk recovery is active', () => {
    mockUseBoundaryErrorReport.mockReturnValue(true);

    render(<AppErrorView error={new Error('Chunk failed')} reset={vi.fn()} />);

    expect(screen.getByTestId('chunk-recovery-notice')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Something went wrong' })
    ).toBeNull();
  });

  it('reports app error, triggers reset on Try again, and navigates home on Go home', () => {
    const reset = vi.fn();
    const error = new Error('Unexpected crash');
    const mockLocation = { href: '/broken' };
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: mockLocation,
    });

    render(<AppErrorView error={error} reset={reset} />);

    expect(mockUseBoundaryErrorReport).toHaveBeenCalledWith(error, {
      routeSurface: 'app',
      logLabel: 'Client-side application error',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(reset).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Go home' }));
    expect(mockLocation.href).toBe('/');
  });

  it('renders debug stack only in development environment', () => {
    vi.stubEnv('NODE_ENV', 'development');
    const error = new Error('Dev trace');

    const { rerender } = render(<AppErrorView error={error} reset={vi.fn()} />);
    expect(screen.getByText(/Error: Dev trace/)).toBeInTheDocument();

    vi.stubEnv('NODE_ENV', 'production');
    rerender(<AppErrorView error={error} reset={vi.fn()} />);
    expect(screen.queryByText(/Error: Dev trace/)).toBeNull();
  });
});
