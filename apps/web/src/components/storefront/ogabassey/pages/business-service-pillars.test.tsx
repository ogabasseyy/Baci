import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { BusinessServicePillars } from './business-service-pillars';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    prefetch: _prefetch,
    ...props
  }: {
    children: ReactNode;
    href: string;
    prefetch?: boolean;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

describe('BusinessServicePillars', () => {
  it('renders corporate buyback and fleet repair pillars with a repairs link', () => {
    render(<BusinessServicePillars prefix="/ogabassey" />);

    expect(
      screen.getByRole('heading', { name: /sell your company's used devices/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        name: /business fleet repair & maintenance/i,
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /browse standard repair lab quotes/i })
    ).toHaveAttribute('href', '/ogabassey/repairs');
  });
});
