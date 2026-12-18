import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PaidOrderChangeComparison } from './PaidOrderChangeComparison';

vi.mock('@/hooks/useTheme', async () => {
  const { COLORS } = await import('@/constants/theme');
  return { useTheme: () => ({ colors: COLORS }) };
});

it.each([
  [0, 'Same price'],
  [500000, 'Extra payment ₦5000'],
  [-500000, 'Refund owed ₦5000'],
])('labels a %s minor-unit price difference', (adjustmentMinor, label) => {
  render(
    <PaidOrderChangeComparison
      money={(minor) => `₦${minor / 100}`}
      preview={{
        previewId: 'preview',
        beforeLine: {
          name: 'Tecno Pop 10',
          unitPriceMinor: 1000000,
          quantity: 1,
        },
        afterLine: {
          name: 'Tecno Pop 20',
          unitPriceMinor: 1000000 + adjustmentMinor,
          quantity: 1,
        },
        beforeTotalMinor: 1000000,
        afterTotalMinor: 1000000 + adjustmentMinor,
        adjustmentMinor,
      }}
    />
  );
  expect(screen.getByText('Tecno Pop 10 × 1')).toBeInTheDocument();
  expect(screen.getByText('Tecno Pop 20 × 1')).toBeInTheDocument();
  expect(screen.getByText(label)).toBeInTheDocument();
});
