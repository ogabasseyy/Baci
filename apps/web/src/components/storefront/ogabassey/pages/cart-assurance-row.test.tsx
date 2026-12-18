import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CartAssuranceRow } from './cart-assurance-row';

describe('CartAssuranceRow', () => {
  it('shows coverage, cost, and removal copy when assured', () => {
    const onToggle = vi.fn();
    render(
      <CartAssuranceRow
        hasAssurance
        assuranceCost={2000}
        cartItemId="ci-1"
        onToggle={onToggle}
      />
    );

    expect(screen.getByRole('checkbox')).toBeChecked();
    expect(screen.getByText('Screen & Liquid Damage')).toBeInTheDocument();
    expect(screen.getByText('+₦2,000')).toBeInTheDocument();
    expect(
      screen.getByText('Optional · included in total · uncheck to remove')
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(onToggle).toHaveBeenCalledWith('ci-1');
  });

  it('shows opt-in copy when unassured', () => {
    render(
      <CartAssuranceRow
        hasAssurance={false}
        assuranceCost={0}
        cartItemId="ci-1"
      />
    );

    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(screen.getByText('Device Protection (+5%)')).toBeInTheDocument();
    expect(
      screen.queryByText('Optional. Check to add.')
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/\+₦/)).not.toBeInTheDocument();
  });
  it('explains lost protection only after removal and lets the shopper restore it', () => {
    function CartLine() {
      const [enabled, setEnabled] = useState(true);
      return (
        <CartAssuranceRow
          hasAssurance={enabled}
          assuranceCost={2000}
          cartItemId="ci-1"
          onToggle={() => setEnabled(!enabled)}
        />
      );
    }
    render(<CartLine />);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.getByRole('status')).toHaveTextContent(
      /won’t include screen and liquid damage protection/i
    );
    expect(screen.getByText(/screen protector/)).toBeInTheDocument();
    const restoreButton = screen.getByRole('button', {
      name: 'Add Assurance back',
    });
    restoreButton.focus();
    fireEvent.click(restoreButton);
    expect(screen.getByRole('checkbox')).toHaveFocus();
    expect(screen.getByRole('checkbox')).toBeChecked();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('does not show a removal message for a line that started without assurance', () => {
    render(
      <CartAssuranceRow
        hasAssurance={false}
        assuranceCost={0}
        cartItemId="ci-1"
      />
    );
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('caps the width on the wrapper, not the label, and frees it for the removal message', () => {
    function CartLine() {
      const [enabled, setEnabled] = useState(true);
      return (
        <CartAssuranceRow
          hasAssurance={enabled}
          assuranceCost={2000}
          cartItemId="ci-1"
          onToggle={() => setEnabled(!enabled)}
        />
      );
    }
    render(<CartLine />);
    const row = screen.getByTestId('cart-assurance-row');
    const label = screen.getByRole('checkbox').closest('label');

    // A percentage cap on the label resolved against a shrink-to-fit
    // wrapper and squeezed the copy into a narrow column.
    expect(row).toHaveClass('max-w-[70%]');
    expect(label).not.toHaveClass('max-w-[70%]');

    fireEvent.click(screen.getByRole('checkbox'));
    expect(row).toHaveClass('w-full');
    expect(row).not.toHaveClass('max-w-[70%]');
  });

  it('renders 2 clear plan choices with Recommended badge on flagship devices and invokes onSelectPlan', () => {
    const onSelectPlan = vi.fn();
    render(
      <CartAssuranceRow
        hasAssurance
        assuranceCost={90_000}
        cartItemId="ci-flagship"
        unitPrice={1_800_000}
        quantity={1}
        selectedPlanId="gadget_v2"
        onSelectPlan={onSelectPlan}
      />
    );

    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(2);
    expect(screen.getByText('PrimeProtect Plus')).toBeInTheDocument();
    expect(screen.getByText('+₦30,000')).toBeInTheDocument();
    expect(screen.getByText('Recommended')).toBeInTheDocument();
    expect(
      screen.getByRole('radio', { name: /Gadget Cover V2/ })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: /PrimeProtect Plus/ }));
    expect(onSelectPlan).toHaveBeenCalledWith('ci-flagship', 'primeprotect_plus');
  });

  it('recommends Full Value 5% over FlexiGuard on mid-tier devices', () => {
    render(
      <CartAssuranceRow
        hasAssurance
        assuranceCost={10_000}
        cartItemId="ci-mid"
        unitPrice={200_000}
        quantity={1}
        onSelectPlan={vi.fn()}
      />
    );

    const fullValueRadio = screen.getByRole('radio', {
      name: /Gadget Cover V2/,
    });
    expect(fullValueRadio).toHaveAttribute('aria-checked', 'true');
    expect(fullValueRadio).toHaveTextContent('Recommended');
    expect(screen.getByText('FlexiGuard')).toBeInTheDocument();
  });

  it('hides the plan selector when onSelectPlan is unavailable (delegated shared cart)', () => {
    render(
      <CartAssuranceRow
        hasAssurance
        assuranceCost={90_000}
        cartItemId="ci-delegated"
        unitPrice={1_800_000}
        quantity={1}
      />
    );

    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
    expect(screen.getByText('Screen & Liquid Damage')).toBeInTheDocument();
  });
});
