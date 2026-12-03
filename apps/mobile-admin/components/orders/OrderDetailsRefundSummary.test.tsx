import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { COLORS } from '@/constants/theme';
import { OrderDetailsRefundSummary } from './OrderDetailsRefundSummary';

it('adds refunds in minor units and subtracts them from gross paid', () => {
  const recordedAt = '2026-12-03T00:00:00Z';
  render(
    <OrderDetailsRefundSummary
      amountPaid={100.3}
      amendmentRefunds={[
        { id: 'first', amount: 0.1, recordedAt },
        { id: 'second', amount: 0.2, recordedAt },
      ]}
      colors={COLORS}
      formatPrice={(amount) => `₦${amount}`}
    />
  );
  expect(screen.getByText('−₦0.3')).toBeInTheDocument();
  expect(screen.getByText('₦100')).toBeInTheDocument();
});
