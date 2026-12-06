import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockUseMerchantSafe = vi.fn();
const mockUseBoundaryErrorReport = vi.fn();

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
  }: {
    children: React.ReactNode;
    href: string;
  }) => <a href={href}>{children}</a>,
}));

vi.mock('@/hooks/merchant/use-merchant', () => ({
  useMerchantSafe: () => mockUseMerchantSafe(),
}));

vi.mock('@/hooks/use-boundary-error-report', () => ({
  useBoundaryErrorReport: (...args: unknown[]) =>
    mockUseBoundaryErrorReport(...args),
}));

vi.mock('@/lib/routes', () => ({
  asRoute: (value: string) => value,
}));

import StorefrontError from './error';

describe('StorefrontError', () => {
  beforeEach(() => {
    mockUseMerchantSafe.mockReset();
    mockUseMerchantSafe.mockReturnValue({ basePath: '/ogabassey' });
    mockUseBoundaryErrorReport.mockReset();
    mockUseBoundaryErrorReport.mockReturnValue(false);
  });

  it('renders the storefront error card and reports the error when no recovery is pending', async () => {
    const reset = vi.fn();
    const error = Object.assign(new Error('storefront boom'), {
      digest: 'digest-1',
    });

    render(<StorefrontError error={error} reset={reset} />);

    await waitFor(() => {
      expect(mockUseBoundaryErrorReport).toHaveBeenCalledWith(error, {
        routeSurface: 'storefront',
        logLabel: 'Storefront error',
        properties: { storefront_base_path: '/ogabassey' },
      });
    });
    expect(screen.getByRole('button', { name: /try again/i })).toBeEnabled();
  });

  it('renders the chunk-recovery notice instead of the error card while a reload is pending', async () => {
    mockUseBoundaryErrorReport.mockReturnValue(true);

    render(<StorefrontError error={new Error('chunk boom')} reset={vi.fn()} />);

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
    vi.doMock('./storefront-error-view', () => {
      throw new Error('ChunkLoadError: failed to fetch');
    });

    const { default: IsolatedStorefrontError } = await import('./error');
    const reset = vi.fn();

    render(<IsolatedStorefrontError error={new Error('boom')} reset={reset} />);

    const retryButton = await screen.findByRole('button', {
      name: /try again/i,
    });
    retryButton.click();
    expect(reset).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole('link', { name: /go to homepage/i })
    ).toHaveAttribute('href', '/');

    vi.doUnmock('./storefront-error-view');
    vi.resetModules();
  });
});
