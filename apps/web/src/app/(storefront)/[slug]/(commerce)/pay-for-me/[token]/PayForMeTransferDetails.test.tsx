import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PayForMeTransferDetails } from './PayForMeTransferDetails';

describe('PayForMeTransferDetails', () => {
  it('renders DVA account details and triggers copy callback', () => {
    const onCopyText = vi.fn();
    render(
      <PayForMeTransferDetails
        activeDva={{
          bank_name: 'Wema Bank',
          account_number: '9988776655',
          account_name: 'Ogabassey Checkout',
        }}
        activeCrypto={null}
        amountText="₦125,000"
        merchantName="Ogabassey"
        copiedField={null}
        onCopyText={onCopyText}
      />
    );

    expect(
      screen.getByRole('region', { name: 'Bank transfer details' })
    ).toBeInTheDocument();
    expect(screen.getByText('Wema Bank')).toBeInTheDocument();
    expect(screen.getByText('9988776655')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Copy/i }));
    expect(onCopyText).toHaveBeenCalledWith('dva', '9988776655');
  });

  it('renders crypto deposit address details and triggers copy callback', () => {
    const onCopyText = vi.fn();
    render(
      <PayForMeTransferDetails
        activeDva={null}
        activeCrypto={{
          address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
          chain: 'TRX',
          currency: 'USDT',
          crypto_amount: '82.50',
          confirmation_time: '2-5 minutes',
          reference: 'JW-123',
        }}
        amountText="₦125,000"
        merchantName="Ogabassey"
        copiedField="crypto"
        onCopyText={onCopyText}
      />
    );

    expect(
      screen.getByRole('region', { name: 'Crypto payment details' })
    ).toBeInTheDocument();
    expect(screen.getByText(/Send 82\.50 USDT \(TRX\)/)).toBeInTheDocument();
    expect(
      screen.getByText('TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE')
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Copied/i }));
    expect(onCopyText).toHaveBeenCalledWith(
      'crypto',
      'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE'
    );
  });
});
