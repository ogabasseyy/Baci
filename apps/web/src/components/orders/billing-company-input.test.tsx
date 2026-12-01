import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BillingCompanyInput } from './billing-company-input';

describe('BillingCompanyInput', () => {
  it('shows matching Nigerian bank suggestions while focused and fills on click', () => {
    const onChange = vi.fn();
    render(
      <BillingCompanyInput
        customerName="Ada Okafor"
        onChange={onChange}
        value="uba"
      />
    );

    const input = screen.getByRole('combobox');
    fireEvent.focus(input);

    const option = screen.getByRole('option', {
      name: 'United Bank for Africa Plc',
    });
    fireEvent.click(option);

    expect(onChange).toHaveBeenCalledWith('United Bank for Africa Plc');
  });

  it('supports free-text non-bank companies and renders "{Company} for {Customer}" preview', () => {
    render(
      <BillingCompanyInput
        customerName="Ada Okafor"
        onChange={vi.fn()}
        value="Acme Logistics Ltd"
      />
    );

    expect(screen.getByText('Acme Logistics Ltd for Ada Okafor')).toBeTruthy();
  });

  it('clears the value when clear button is clicked', () => {
    const onChange = vi.fn();
    render(
      <BillingCompanyInput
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
