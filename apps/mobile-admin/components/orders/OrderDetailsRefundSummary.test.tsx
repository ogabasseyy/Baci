import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { COLORS } from '@/constants/theme';
import { OrderDetailsRefundSummary } from './OrderDetailsRefundSummary';

it('subtracts the refund total from gross paid in minor units', () => {
  render(
    <OrderDetailsRefundSummary
      amountPaid={100.3}
      amountRefunded={0.3}
      colors={COLORS}
      formatPrice={(amount) => `₦${amount}`}
    />
  );
  expect(screen.getByText('−₦0.3')).toBeInTheDocument();
  expect(screen.getByText('₦100')).toBeInTheDocument();
});

it('hides both refund amounts when there is no completed refund', () => {
  render(
    <OrderDetailsRefundSummary
      amountPaid={100}
      amountRefunded={0}
      colors={COLORS}
      formatPrice={(amount) => `₦${amount}`}
    />
  );
  expect(screen.queryByText('Refunded')).not.toBeInTheDocument();
  expect(screen.queryByText('Net Paid')).not.toBeInTheDocument();
});
