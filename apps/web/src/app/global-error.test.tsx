import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import GlobalError from './global-error';

const mockUseBoundaryErrorReport = vi.fn();

vi.mock('@/hooks/use-boundary-error-report', () => ({
  useBoundaryErrorReport: (...args: unknown[]) =>
    mockUseBoundaryErrorReport(...args),
}));

describe('GlobalError', () => {
  beforeEach(() => {
    mockUseBoundaryErrorReport.mockReset();
    mockUseBoundaryErrorReport.mockReturnValue(false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders a critical error document with a self-contained stylesheet', async () => {
    const { container } = render(<GlobalError error={new Error('critical')} />);

    expect(
      await screen.findByRole('button', { name: /refresh application/i })
    ).toBeEnabled();
    expect(screen.getByRole('main')).toHaveClass('baci-system-error-page');
    expect(container.querySelector('style')?.textContent).toContain(
      '@media (prefers-color-scheme: dark)'
    );
  });

  it('hands the caught error to the shared boundary error pipeline', async () => {
    const error = Object.assign(new Error('tracked'), { digest: 'xyz789' });

    render(<GlobalError error={error} />);

    await waitFor(() => {
      expect(mockUseBoundaryErrorReport).toHaveBeenCalledWith(error, {
        routeSurface: 'global',
        logLabel: 'Global application error',
      });
    });
  });

  it('renders the chunk-recovery notice document instead of the error card while a reload is pending', async () => {
    mockUseBoundaryErrorReport.mockReturnValue(true);

    render(<GlobalError error={new Error('chunk boom')} />);

    expect(await screen.findByRole('status')).toHaveTextContent(
      /updating to the latest version/i
    );
    expect(
      screen.queryByRole('heading', { name: /critical error/i })
    ).not.toBeInTheDocument();
  });

  it('keeps minimal recovery controls mounted if lazy view import rejects', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.resetModules();
    vi.doMock('./global-error-view', () => {
      throw new Error('ChunkLoadError: failed to fetch');
    });

    const { default: IsolatedGlobalError } = await import('./global-error');

    render(<IsolatedGlobalError error={new Error('boom')} />);

    expect(
      await screen.findByRole('button', { name: /reload page/i })
    ).toBeEnabled();
    expect(screen.getByRole('link', { name: /return home/i })).toHaveAttribute(
      'href',
      '/'
    );

    vi.doUnmock('./global-error-view');
    vi.resetModules();
  });
});
