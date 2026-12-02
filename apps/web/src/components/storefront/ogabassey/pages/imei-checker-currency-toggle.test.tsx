import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ImeiCheckerCurrencyToggle } from './imei-checker-currency-toggle';

describe('ImeiCheckerCurrencyToggle', () => {
  it('renders native radio inputs for NGN and USDT wallets and notifies on change', () => {
    const onSelect = vi.fn();
    render(
      <ImeiCheckerCurrencyToggle onSelect={onSelect} selected="NGN" />
    );

    const ngnRadio = screen.getByRole('radio', { name: 'NGN Wallet' });
    const usdtRadio = screen.getByRole('radio', {
      name: 'Pay with Crypto (USDT)',
    });

    expect(ngnRadio).toBeChecked();
    expect(usdtRadio).not.toBeChecked();
    expect(ngnRadio.getAttribute('name')).toBe(usdtRadio.getAttribute('name'));

    fireEvent.click(usdtRadio);
    expect(onSelect).toHaveBeenCalledWith('USDT');
  });
});
