import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { colors } from './OrderDetailsPaymentCard.test-support';

const { OrderDetailsPaymentCard } = await import('./OrderDetailsPaymentCard');

describe('OrderDetailsPaymentCard amendment summaries', () => {
  it('shows an item-change top-up within the paid total', () => {
    render(
      <OrderDetailsPaymentCard
        amountPaid={149867.5}
        amendmentPayments={[
          {
            id: 'payment-1',
            method: 'Cash',
            amount: 20000,
            recordedAt: '2026-12-03T12:04:00Z',
          },
        ]}
        balance={0}
        colors={colors}
        discountAmount={0}
        formatPrice={(amount) => `₦${amount}`}
        onRecordPayment={vi.fn()}
        onRequestPayment={vi.fn()}
        paymentColor="#16a34a"
        paymentLabel="Paid"
        paymentMethod="credit_direct"
        paymentStatus="paid"
        total={149867.5}
      />
    );
    expect(screen.getByText('Cash top-up included')).toBeInTheDocument();
    expect(screen.getByText('₦20000')).toBeInTheDocument();
    expect(screen.getByText('Credit Direct')).toBeInTheDocument();
    expect(screen.getByText('Paid')).toBeInTheDocument();
  });

  it('shows that net paid is unavailable when paid data is incomplete', () => {
    render(
      <OrderDetailsPaymentCard
        amountPaid={2000}
        amountRefunded={5000}
        balance={0}
        colors={colors}
        discountAmount={0}
        formatPrice={(amount) => `₦${amount.toLocaleString('en-NG')}`}
        onRecordPayment={vi.fn()}
        onRequestPayment={vi.fn()}
        paymentColor="#16a34a"
        paymentLabel="Paid"
        paymentStatus="paid"
        total={2000}
      />
    );
    expect(screen.getByText('Refunded').parentElement).toHaveTextContent(
      '−₦5,000'
    );
    expect(screen.getByText('Net Paid').parentElement).toHaveTextContent(
      'Unavailable'
    );
    expect(
      screen.getByText('Recorded refunds exceed the amount paid.')
    ).toBeInTheDocument();
  });

  it.each([
    [5000, '−₦5,000', '₦125,000'],
    [130000, '−₦130,000', '₦0'],
  ])('shows gross paid and net with %s in completed refunds', (amountRefunded, displayRefund, displayNet) => {
    render(
      <OrderDetailsPaymentCard
        amountPaid={130000}
        amountRefunded={amountRefunded}
        balance={0}
        colors={colors}
        discountAmount={0}
        formatPrice={(amount) => `₦${amount.toLocaleString('en-NG')}`}
        onRecordPayment={vi.fn()}
        onRequestPayment={vi.fn()}
        paymentColor="#16a34a"
        paymentLabel="Paid"
        paymentStatus="paid"
        total={125000}
      />
    );

    expect(screen.getByText('Amount Paid').parentElement).toHaveTextContent(
      '₦130,000'
    );
    expect(screen.getByText('Refunded').parentElement).toHaveTextContent(
      displayRefund
    );
    expect(screen.getByText('Net Paid').parentElement).toHaveTextContent(
      displayNet
    );
  });
});
