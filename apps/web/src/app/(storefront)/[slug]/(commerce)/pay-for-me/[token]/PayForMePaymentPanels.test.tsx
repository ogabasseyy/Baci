import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PayForMeRequestPayload } from '@/lib/payments/pay-for-me-request';
import { PayForMePaymentPanels } from './PayForMePaymentPanels';

vi.mock('next/image', () => ({
  default: ({ alt }: { alt: string }) => <span role="img" aria-label={alt} />,
}));

vi.mock('@/components/payments/oxygen/OxygenSignIn', () => ({
  OxygenSignIn: ({ onSignedIn }: { onSignedIn: () => void }) => (
    <button type="button" onClick={onSignedIn}>
      Complete Oxygen Sign In
    </button>
  ),
}));

const sampleData = {
  merchant: {
    slug: 'ogabassey',
    business_name: 'Ogabassey',
    logo_url: null,
    country: 'NG',
  },
} as unknown as PayForMeRequestPayload;

const defaultOptions = {
  fullMethods: ['paystack', 'bank_transfer', 'korapay', 'juicyway'] as const,
  installmentMethods: ['oxygen', 'credit_direct'] as const,
  oxygenBlockedReason: null,
};

describe('PayForMePaymentPanels', () => {
  it('renders Pay in Full and Pay in Installments and switches between them', () => {
    const onSelectSchedule = vi.fn();
    const onSelectMethod = vi.fn();

    const { rerender } = render(
      <PayForMePaymentPanels
        data={sampleData}
        options={{
          fullMethods: [...defaultOptions.fullMethods],
          installmentMethods: [...defaultOptions.installmentMethods],
          oxygenBlockedReason: null,
        }}
        schedule="full"
        selectedMethod="paystack"
        onSelectSchedule={onSelectSchedule}
        onSelectMethod={onSelectMethod}
        cryptoCurrency="USDT"
        cryptoChain="TRX"
        onChangeCryptoCurrency={vi.fn()}
        onChangeCryptoChain={vi.fn()}
        activeDva={null}
        activeCrypto={null}
        copiedField={null}
        onCopyText={vi.fn()}
        showOxygenSignIn={false}
        onOxygenSignedIn={vi.fn()}
        amountText="₦125,000"
      />
    );

    expect(screen.getByRole('radio', { name: /Pay in Full/i })).toBeChecked();
    expect(screen.getByText('Pay with Card')).toBeInTheDocument();
    expect(screen.getByText('Pay with Bank Transfer')).toBeInTheDocument();
    expect(screen.getByText('Pay with Crypto')).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('radio', { name: /Pay in Installments/i })
    );
    expect(onSelectSchedule).toHaveBeenCalledWith('installments');

    rerender(
      <PayForMePaymentPanels
        data={sampleData}
        options={{
          fullMethods: [...defaultOptions.fullMethods],
          installmentMethods: [...defaultOptions.installmentMethods],
          oxygenBlockedReason: null,
        }}
        schedule="installments"
        selectedMethod="oxygen"
        onSelectSchedule={onSelectSchedule}
        onSelectMethod={onSelectMethod}
        cryptoCurrency="USDT"
        cryptoChain="TRX"
        onChangeCryptoCurrency={vi.fn()}
        onChangeCryptoChain={vi.fn()}
        activeDva={null}
        activeCrypto={null}
        copiedField={null}
        onCopyText={vi.fn()}
        showOxygenSignIn={true}
        onOxygenSignedIn={vi.fn()}
        amountText="₦125,000"
      />
    );

    expect(screen.getByText('Oxygen')).toBeInTheDocument();
    expect(screen.getByText('Credit Direct')).toBeInTheDocument();
    expect(screen.queryByText(/Klump/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Complete Oxygen Sign In' })
    ).toBeInTheDocument();
  });

  it('shows blocked status notice when no payment methods remain available', () => {
    render(
      <PayForMePaymentPanels
        data={sampleData}
        options={{
          fullMethods: [],
          installmentMethods: [],
          oxygenBlockedReason:
            'Another payer has already started an Oxygen plan for this order.',
        }}
        schedule="installments"
        selectedMethod=""
        onSelectSchedule={vi.fn()}
        onSelectMethod={vi.fn()}
        cryptoCurrency="USDT"
        cryptoChain="TRX"
        onChangeCryptoCurrency={vi.fn()}
        onChangeCryptoChain={vi.fn()}
        activeDva={null}
        activeCrypto={null}
        copiedField={null}
        onCopyText={vi.fn()}
        showOxygenSignIn={false}
        onOxygenSignedIn={vi.fn()}
        amountText="₦125,000"
      />
    );

    expect(screen.getByRole('status')).toHaveTextContent(
      /Another payer has already started an Oxygen plan/
    );
  });
});
