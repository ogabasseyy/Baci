import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import StorefrontErrorView from './storefront-error-view';

const mockUseMerchantSafe = vi.fn();
const mockUseBoundaryErrorReport = vi.fn();

vi.mock('next/link', () => ({
  default: ({
    href,
    className,
    children,
  }: {
    href: string;
    className?: string;
    children: ReactNode;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

vi.mock('@/hooks/merchant/use-merchant', () => ({
  useMerchantSafe: () => mockUseMerchantSafe(),
}));

vi.mock('@/hooks/use-boundary-error-report', () => ({
  useBoundaryErrorReport: (error: Error, options: unknown) =>
    mockUseBoundaryErrorReport(error, options),
}));

vi.mock('@/components/system/chunk-recovery-notice', () => ({
  ChunkRecoveryNotice: () => <div data-testid="chunk-recovery-notice" />,
}));

describe('StorefrontErrorView', () => {
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseMerchantSafe.mockReturnValue({ basePath: '/ogabassey' });
    mockUseBoundaryErrorReport.mockReturnValue(false);
  });

  afterEach(() => {
    vi.stubEnv('NODE_ENV', originalNodeEnv);
  });

  it('renders ChunkRecoveryNotice while chunk recovery is pending', () => {
    mockUseBoundaryErrorReport.mockReturnValue(true);
    const error = Object.assign(new Error('ChunkLoadError'), {
      digest: 'err-1',
    });

    render(<StorefrontErrorView error={error} reset={vi.fn()} />);

    expect(screen.getByTestId('chunk-recovery-notice')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Something went wrong' })
    ).toBeNull();
  });

  it('renders storefront fallback links with basePath and invokes reset on Try Again', () => {
    const reset = vi.fn();
    const error = new Error('Boom');

    render(<StorefrontErrorView error={error} reset={reset} />);

    expect(mockUseBoundaryErrorReport).toHaveBeenCalledWith(error, {
      routeSurface: 'storefront',
      logLabel: 'Storefront error',
      properties: { storefront_base_path: '/ogabassey' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    expect(reset).toHaveBeenCalledTimes(1);

    expect(
      screen.getByRole('link', { name: 'Go to Homepage' })
    ).toHaveAttribute('href', '/ogabassey/');
    expect(
      screen.getByRole('link', { name: 'contact support' })
    ).toHaveAttribute('href', '/ogabassey/pages/contact');
  });

  it('uses root paths when merchant context has no basePath', () => {
    mockUseMerchantSafe.mockReturnValue(null);

    render(<StorefrontErrorView error={new Error('Boom')} reset={vi.fn()} />);

    expect(
      screen.getByRole('link', { name: 'Go to Homepage' })
    ).toHaveAttribute('href', '/');
    expect(
      screen.getByRole('link', { name: 'contact support' })
    ).toHaveAttribute('href', '/pages/contact');
  });

  it('shows development error details only when NODE_ENV is development', () => {
    vi.stubEnv('NODE_ENV', 'development');
    const error = Object.assign(new Error('Dev failure'), {
      digest: 'digest-123',
    });

    const { rerender } = render(
      <StorefrontErrorView error={error} reset={vi.fn()} />
    );
    expect(screen.getByText('Dev failure')).toBeInTheDocument();
    expect(screen.getByText('Error ID: digest-123')).toBeInTheDocument();

    vi.stubEnv('NODE_ENV', 'production');
    rerender(<StorefrontErrorView error={error} reset={vi.fn()} />);
    expect(screen.queryByText('Dev failure')).toBeNull();
  });
});
