import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CartPodGroupSection } from './cart-pod-group-section';

describe('CartPodGroupSection', () => {
  it('renders POD group with its dedicated checkout button and subtotal warning when over max', () => {
    const onCheckoutGroup = vi.fn();
    render(
      <CartPodGroupSection
        variant="pod"
        itemCount={2}
        groupSubtotal={1200000}
        podGroupSummary={{
          eligible: false,
          reasonCode: 'POD_PRODUCT_SUBTOTAL_ABOVE_MAXIMUM',
          subtotal: '1200000.00',
          minimumProductSubtotal: null,
          maximumProductSubtotal: '1000000.00',
          currency: 'NGN',
        }}
        onCheckoutGroup={onCheckoutGroup}
      >
        <div>Tecno Camon 30</div>
      </CartPodGroupSection>
    );

    expect(screen.getByText('Pay on Delivery Eligible')).toBeInTheDocument();
    expect(screen.getByText(/exceeds the maximum/i)).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /Checkout Pay on Delivery items/i })
    );
    expect(onCheckoutGroup).toHaveBeenCalledOnce();
  });

  it('renders Online Payment Only group cleanly', () => {
    const onCheckoutGroup = vi.fn();
    render(
      <CartPodGroupSection
        variant="prepaid"
        itemCount={1}
        groupSubtotal={1650000}
        onCheckoutGroup={onCheckoutGroup}
      >
        <div>iPhone 16 Pro Max</div>
      </CartPodGroupSection>
    );

    expect(screen.getByText('Online Payment Only')).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: /Checkout Online items/i })
    );
    expect(onCheckoutGroup).toHaveBeenCalledOnce();
  });
});
