import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';
import { NewOrderBillingCompanyField } from './NewOrderBillingCompanyField';

vi.mock('@react-native-vector-icons/ionicons', () => {
  const MockIonicons = () => null;
  return { default: MockIonicons, Ionicons: MockIonicons, __esModule: true };
});

describe('NewOrderBillingCompanyField', () => {
  it('shows matching Nigerian bank suggestions while focused and fills on click', () => {
    const onChange = vi.fn();
    render(
      <NewOrderBillingCompanyField
        colors={LIGHT_COLORS}
        customerName="Ada Okafor"
        onChange={onChange}
        value="gtb"
      />
    );

    const input = screen.getByLabelText('Bill to company or bank');
    fireEvent.focus(input);

    const suggestion = screen.getByRole('button', {
      name: 'Select Guaranty Trust Bank Limited',
    });
    fireEvent.click(suggestion);

    expect(onChange).toHaveBeenCalledWith('Guaranty Trust Bank Limited');
  });

  it('allows free-text custom company names and previews "{Company} for {Customer}"', () => {
    render(
      <NewOrderBillingCompanyField
        colors={LIGHT_COLORS}
        customerName="Ada Okafor"
        onChange={vi.fn()}
        value="Acme Logistics Ltd"
      />
    );

    expect(
      screen.getByText(/Acme Logistics Ltd for Ada Okafor/)
    ).toBeInTheDocument();
  });

  it('clears the field when the clear button is pressed', () => {
    const onChange = vi.fn();
    render(
      <NewOrderBillingCompanyField
        colors={LIGHT_COLORS}
        customerName="Ada Okafor"
        onChange={onChange}
        value="Access Bank Limited"
      />
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Clear company or bank name' })
    );

    expect(onChange).toHaveBeenCalledWith('');
  });
});
