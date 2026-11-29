import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CompareComparisonTable } from './compare-comparison-table';

describe('CompareComparisonTable', () => {
  it('renders column headers and grouped comparison specification rows', () => {
    render(
      <CompareComparisonTable
        groups={[
          {
            category: 'Display',
            rows: [
              {
                label: 'Size',
                leftValue: '6.9"',
                rightValue: '6.8"',
              },
            ],
          },
        ]}
        leftColumnLabel="iPhone 17 Pro Max"
        rightColumnLabel="Galaxy S25 Ultra"
      />
    );

    expect(
      screen.getByRole('table', { name: 'Product comparison table' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('columnheader', { name: 'iPhone 17 Pro Max' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('columnheader', { name: 'Galaxy S25 Ultra' })
    ).toBeInTheDocument();
    expect(screen.getByText('Display')).toBeInTheDocument();
    expect(screen.getByText('6.9"')).toBeInTheDocument();
    expect(screen.getByText('6.8"')).toBeInTheDocument();
  });
});
