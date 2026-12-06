import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { colors } from './OrderDetailsPaymentCard.test-support';

const { OrderDetailsPaymentCard } = await import('./OrderDetailsPaymentCard');

describe('OrderDetailsPaymentCard', () => {
  it('triggers the payment action handlers for unpaid orders', () => {
    const onRecordPayment = vi.fn();
    const onRequestPayment = vi.fn();

    render(
      <OrderDetailsPaymentCard
        amountPaid={7500}
        balance={2500}
        colors={colors}
        discountAmount={0}
        formatPrice={(amount) => `₦${amount}`}
        onRecordPayment={onRecordPayment}
        onRequestPayment={onRequestPayment}
        paymentColor="#ca8a04"
        paymentLabel="Awaiting Payment"
        paymentMethod="transfer"
        paymentStatus="pending"
        shippingFee={1000}
        subtotal={9000}
        total={10000}
      />
    );

    expect(
      screen.getByRole('button', { name: 'Record payment' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Request payment' })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    fireEvent.click(screen.getByRole('button', { name: 'Request payment' }));

    expect(onRecordPayment).toHaveBeenCalledTimes(1);
    expect(onRequestPayment).toHaveBeenCalledTimes(1);
  });

  it('hides payment action buttons when the order is fully paid', () => {
    render(
      <OrderDetailsPaymentCard
        amountPaid={10000}
        balance={0}
        colors={colors}
        discountAmount={0}
        formatPrice={(amount) => `₦${amount}`}
        onRecordPayment={vi.fn()}
        onRequestPayment={vi.fn()}
        paymentColor="#16a34a"
        paymentLabel="Paid"
        paymentMethod="bank_transfer"
        paymentStatus="paid"
        shippingFee={1000}
        subtotal={9000}
        total={10000}
      />
    );

    expect(
      screen.queryByRole('button', { name: 'Record payment' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Request payment' })
    ).not.toBeInTheDocument();
  });

  it('renders discount, payment method formatting, and balance rows for unpaid orders', () => {
    render(
      <OrderDetailsPaymentCard
        amountPaid={3000}
        balance={7000}
        colors={colors}
        discountAmount={500}
        formatPrice={(amount) => `₦${amount}`}
        onRecordPayment={vi.fn()}
        onRequestPayment={vi.fn()}
        paymentColor="#ca8a04"
        paymentLabel="Awaiting Payment"
        paymentMethod="bank_transfer"
        paymentStatus="pending"
        shippingFee={0}
        subtotal={0}
        total={10000}
      />
    );

    expect(screen.getByText('Free')).toBeInTheDocument();
    expect(screen.getByText('-₦500')).toBeInTheDocument();
    expect(screen.getAllByText('₦10000')).toHaveLength(2);
    expect(screen.getByText('Bank Transfer')).toBeInTheDocument();
    expect(screen.getByText('₦3000')).toBeInTheDocument();
    expect(screen.getByText('₦7000')).toBeInTheDocument();
  });

  it('falls back payment method and hides the balance row when nothing is due', () => {
    render(
      <OrderDetailsPaymentCard
        amountPaid={10000}
        balance={0}
        colors={colors}
        discountAmount={0}
        formatPrice={(amount) => `₦${amount}`}
        onRecordPayment={vi.fn()}
        onRequestPayment={vi.fn()}
        paymentColor="#16a34a"
        paymentLabel="Paid"
        paymentMethod={null}
        paymentStatus="paid"
        shippingFee={1500}
        subtotal={9000}
        total={10500}
      />
    );

    expect(screen.queryByText('Discount')).not.toBeInTheDocument();
    expect(screen.getByText('₦1500')).toBeInTheDocument();
    expect(screen.getByText('N/A')).toBeInTheDocument();
    expect(screen.queryByText('Balance Due')).not.toBeInTheDocument();
  });

  it('renders VAT, gift wrapping, and wallet credit rows when present', () => {
    render(
      <OrderDetailsPaymentCard
        amountPaid={50000}
        balance={200750}
        colors={colors}
        discountAmount={0}
        formatPrice={(amount) => `₦${amount}`}
        giftWrappingFee={1500}
        onRecordPayment={vi.fn()}
        onRequestPayment={vi.fn()}
        paymentColor="#ca8a04"
        paymentLabel="Awaiting Payment"
        paymentMethod="invoice"
        paymentStatus="pending"
        shippingFee={25000}
        showVat={true}
        subtotal={210000}
        taxAmount={15750}
        total={250750}
        vatLabel="VAT (7.5%)"
        walletAmountUsed={20000}
      />
    );

    expect(screen.getByText('VAT (7.5%)')).toBeInTheDocument();
    expect(screen.getByText('₦15750')).toBeInTheDocument();
    expect(screen.getByText('Gift Wrapping')).toBeInTheDocument();
    expect(screen.getByText('₦1500')).toBeInTheDocument();
    expect(screen.getByText('Includes wallet credit')).toBeInTheDocument();
    expect(screen.getByText('₦20000')).toBeInTheDocument();
  });

  it('omits VAT, gift wrapping, and wallet rows by default', () => {
    render(
      <OrderDetailsPaymentCard
        amountPaid={10000}
        balance={0}
        colors={colors}
        discountAmount={0}
        formatPrice={(amount) => `₦${amount}`}
        onRecordPayment={vi.fn()}
        onRequestPayment={vi.fn()}
        paymentColor="#16a34a"
        paymentLabel="Paid"
        paymentMethod="card"
        paymentStatus="paid"
        shippingFee={1000}
        subtotal={9000}
        total={10000}
      />
    );

    expect(screen.queryByText(/VAT/)).not.toBeInTheDocument();
    expect(screen.queryByText('Gift Wrapping')).not.toBeInTheDocument();
    expect(
      screen.queryByText('Includes wallet credit')
    ).not.toBeInTheDocument();
  });

  it('handles explicit null optional payment values', () => {
    render(
      <OrderDetailsPaymentCard
        amountPaid={0}
        balance={10000}
        colors={colors}
        discountAmount={0}
        formatPrice={(amount) => `₦${amount}`}
        giftWrappingFee={null}
        onRecordPayment={vi.fn()}
        onRequestPayment={vi.fn()}
        paymentColor="#ca8a04"
        paymentLabel="Awaiting Payment"
        paymentMethod="invoice"
        paymentStatus="pending"
        shippingFee={0}
        showVat={true}
        subtotal={10000}
        taxAmount={null}
        total={10000}
        walletAmountUsed={null}
      />
    );

    expect(screen.getByText('VAT')).toBeInTheDocument();
    expect(screen.getAllByText('₦0').length).toBeGreaterThan(0);
    expect(screen.queryByText('Gift Wrapping')).not.toBeInTheDocument();
    expect(
      screen.queryByText('Includes wallet credit')
    ).not.toBeInTheDocument();
  });

  it.each([
    ['bank_transfer', 'Bank Transfer'],
    ['bank-transfer', 'Bank Transfer'],
    ['mobile_money', 'Mobile Money'],
  ])('formats %s payment methods as %s', (paymentMethod, expectedLabel) => {
    render(
      <OrderDetailsPaymentCard
        amountPaid={10000}
        balance={0}
        colors={colors}
        discountAmount={0}
        formatPrice={(amount) => `₦${amount}`}
        onRecordPayment={vi.fn()}
        onRequestPayment={vi.fn()}
        paymentColor="#16a34a"
        paymentLabel="Paid"
        paymentMethod={paymentMethod}
        paymentStatus="paid"
        shippingFee={0}
        subtotal={10000}
        total={10000}
      />
    );

    expect(screen.getByText(expectedLabel)).toBeInTheDocument();
  });
});
