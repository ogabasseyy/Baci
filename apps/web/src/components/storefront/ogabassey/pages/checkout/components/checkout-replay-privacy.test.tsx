// What a checkout recording may carry from payment and delivery pieces. Values
// here are synthetic; see replay-exposure.test-support for the recorder's rules.
import { cleanup, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  findReplayExposures,
  isMarkedReplayBlocked,
} from '@/lib/posthog/replay-exposure.test-support';
import type { CryptoPaymentData } from '../types';
import { CryptoPaymentModal } from './CryptoPaymentModal';
import { DeliveryAddressFields } from './DeliveryAddressFields';

afterEach(cleanup);

const crypto: CryptoPaymentData = {
  address: 'SecretDepositAddress123',
  chain: 'ETH',
  currency: 'USDT',
  amount: 150.5,
  confirmation_time: '5-30 minutes',
  orderId: 'order-123',
  reference: 'REF-CRYPTO-001',
  sessionId: 'session-1',
  paymentId: 'pay-1',
};

describe('checkout pieces in a recording', () => {
  it('keeps the crypto deposit address out of the QR image link', () => {
    render(
      <CryptoPaymentModal
        data={crypto}
        verificationStatus="idle"
        isVerifying={false}
        copiedText={null}
        onVerify={vi.fn()}
        onCopyToClipboard={vi.fn()}
        onClose={vi.fn()}
        onCloseConfirm={vi.fn()}
      />
    );
    const qr = document.body.querySelector('img');

    expect(
      findReplayExposures(document.body, [
        'SecretDepositAddress123',
        'REF-CRYPTO-001',
      ])
    ).toEqual([]);
    expect(isMarkedReplayBlocked(qr)).toBe(true);
    expect(
      isMarkedReplayBlocked(screen.getByText('SecretDepositAddress123'))
    ).toBe(true);
    expect(
      isMarkedReplayBlocked(screen.getByText('Reference: REF-CRYPTO-001'))
    ).toBe(true);
  });

  it('keeps a delivery state added from the shopper address out', () => {
    const noop = vi.fn();
    const props = {
      signedIn: false,
      addresses: [],
      isNewAddressMode: true,
      selectedAddressId: null,
      merchantCountry: 'NG',
      shippingStates: ['Lagos', 'Ogun'],
      newAddressStreet: '',
      newAddressCity: '',
      newAddressState: 'SecretState',
      addressReady: false,
      onToggleAddressMode: noop,
      onSelectAddress: noop,
      onAddressInput: noop,
      onAddressSelect: noop,
      onStreetChange: noop,
      onCityChange: noop,
      onStateChange: noop,
    } as unknown as ComponentProps<typeof DeliveryAddressFields>;

    render(<DeliveryAddressFields {...props} />);

    expect(
      findReplayExposures(document.body, ['SecretState', 'Lagos'])
    ).toEqual([]);
  });
});
