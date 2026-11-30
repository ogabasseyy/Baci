import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { PricingComparisonTable } from '@/app/(platform)/pricing/pricing-comparison-table';
import {
  PRICING_BILLING_GUARANTEES,
  PRICING_COMPARISON_ROWS,
} from '@/app/(platform)/pricing/pricing-data';

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

describe('PricingComparisonTable', () => {
  it('renders string and boolean plan cells for every comparison row', () => {
    render(<PricingComparisonTable />);

    expect(screen.getByText('Up to 10')).toBeInTheDocument();
    expect(screen.getByText('1 branch')).toBeInTheDocument();
    expect(screen.getAllByText('Unlimited')).toHaveLength(4);
    expect(screen.getAllByText('Included').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Not included').length).toBeGreaterThan(0);

    for (const row of PRICING_COMPARISON_ROWS) {
      expect(screen.getByText(row.feature)).toBeInTheDocument();
    }
  });

  it('renders billing guarantees and links to /features', () => {
    render(<PricingComparisonTable />);

    const featuresLink = screen.getByRole('link', {
      name: /Explore all built-in capabilities/i,
    });
    expect(featuresLink).toHaveAttribute('href', '/features');

    for (const guarantee of PRICING_BILLING_GUARANTEES) {
      expect(screen.getByText(guarantee)).toBeInTheDocument();
    }
  });
});
