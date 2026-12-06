import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ShipmentFlowGiglPanel } from './ShipmentFlowGiglPanel';
import { ShipmentFlowMethodStep } from './ShipmentFlowMethodStep';

vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn() }));
vi.mock('@/components/ui/CountryPickerModal', () => ({
  CountryPickerModal: () => null,
}));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({
    colors: {
      backgroundLight: '#eee',
      border: '#ddd',
      card: '#fff',
      primary: '#06f',
      primaryLight: '#def',
      text: '#111',
      textMuted: '#777',
      textSecondary: '#555',
      warning: '#CA8A04',
    },
  }),
}));

const actions = {
  onAddressFieldChange: vi.fn(),
  onFundWallet: vi.fn(),
  onRefreshFundingAccount: vi.fn(),
  onModeChange: vi.fn(),
  onPlaceSelect: vi.fn(),
  onRetryQuote: vi.fn(),
  onTransferred: vi.fn(),
};

const base = {
  ...actions,
  addressDraft: {},
  error: null,
  fundingAccount: null,
  missingFields: [],
  providerName: 'GIG',
  quote: {
    id: 'quote-1',
    provider: 'GIGL' as const,
    serviceTier: 'Express',
    carrierName: 'GIG Logistics',
    displayName: 'Door Delivery',
    estimatedDays: 2,
    price: 11000,
    currency: 'NGN' as const,
    pickupIncluded: true,
    insuranceIncluded: false,
    expiresAt: '2026-09-01T18:00:00.000Z',
  },
  selected: false,
  state: 'ready' as const,
  wallet: { availableBalance: 1000, canBook: false, shortfall: 10000 },
};

describe('ShipmentFlowGiglPanel', () => {
  describe('bugfix: shipping provider name was hardcoded to GIG', () => {
    it('names whichever provider it is given in the option and price prompt', () => {
      render(
        <ShipmentFlowGiglPanel
          {...base}
          providerName="Topship"
          quote={null}
          state="idle"
          wallet={null}
        />
      );

      expect(
        screen.getByRole('radio', { name: /Ship with Topship/ })
      ).toBeTruthy();
      expect(
        screen.getByText('Get a Topship delivery price for this order.')
      ).toBeTruthy();
      expect(screen.queryByText(/GIG/)).toBeNull();
    });
  });

  it('shows one bundled GIG price, the balance and the top-up when the wallet is short', () => {
    render(<ShipmentFlowGiglPanel {...base} />);
    expect(screen.getByText('Ship with GIG')).toBeTruthy();
    expect(screen.getByRole('radio', { name: /^Ship with GIG/ })).toBeTruthy();
    expect(screen.getByText('₦11,000')).toBeTruthy();
    expect(screen.getByText('Wallet balance: ₦1,000')).toBeTruthy();
    expect(screen.getByText('Top up ₦10,000 to book')).toBeTruthy();
    expect(screen.queryByText('From your wallet')).toBeNull();
    expect(screen.queryByText(/margin|provider cost/i)).toBeNull();
  });

  it('offers an independent refresh action in the priced GIG card', () => {
    const onRefreshQuote = vi.fn();
    const onModeChange = vi.fn();
    render(
      <ShipmentFlowGiglPanel
        {...base}
        showsSavedAddressPreview
        addressDraft={{
          address: '12 Example Road',
          city: 'Port Harcourt',
          state: 'Rivers',
        }}
        onRefreshQuote={onRefreshQuote}
        onModeChange={onModeChange}
      />
    );

    expect(screen.getByText('Ship with GIG')).toBeTruthy();
    expect(screen.getByText('Express · 2 days')).toBeTruthy();
    expect(
      screen.getByText('12 Example Road, Port Harcourt, Rivers')
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh GIG quote' }));
    expect(onRefreshQuote).toHaveBeenCalledOnce();
    expect(onModeChange).not.toHaveBeenCalled();
  });

  it('bugfix: shows the GIG price with two decimals inside the GIG option', () => {
    render(
      <ShipmentFlowGiglPanel
        {...base}
        quote={{ ...base.quote, price: 48500.4 }}
        wallet={{ availableBalance: 10552284.41, canBook: true, shortfall: 0 }}
      />
    );

    expect(screen.getByText('₦48,500.40')).toBeTruthy();
    expect(screen.queryByText('₦48,500.4')).toBeNull();
    expect(
      screen.getByRole('radio', { name: /Ship with GIG.*₦48,500\.40/ })
    ).toBeTruthy();
  });

  it('shows service, days and destination on one line and the wallet payment instead of the balance', () => {
    render(
      <ShipmentFlowGiglPanel
        {...base}
        addressDraft={{ city: 'Abakaliki', state: 'Ebonyi' }}
        quote={{ ...base.quote, serviceTier: 'GoStandard' }}
        wallet={{ availableBalance: 10552284.41, canBook: true, shortfall: 0 }}
      />
    );

    expect(screen.getByText('GoStandard · 2 days · Abakaliki')).toBeTruthy();
    expect(screen.getByText('From your wallet')).toBeTruthy();
    expect(screen.queryByText(/Wallet balance/)).toBeNull();
  });

  it('falls back to the state, then to no place, when the city is missing', () => {
    const { rerender } = render(
      <ShipmentFlowGiglPanel
        {...base}
        addressDraft={{ city: ' ', state: 'Ebonyi' }}
        wallet={{ availableBalance: 20000, canBook: true, shortfall: 0 }}
      />
    );
    expect(screen.getByText('Express · 2 days · Ebonyi')).toBeTruthy();

    rerender(
      <ShipmentFlowGiglPanel
        {...base}
        addressDraft={{}}
        wallet={{ availableBalance: 20000, canBook: true, shortfall: 0 }}
      />
    );
    expect(screen.getByText('Express · 2 days')).toBeTruthy();
  });

  it('keeps the price and wallet lines while a price loads so the sheet does not jump', () => {
    render(
      <ShipmentFlowGiglPanel
        {...base}
        quote={null}
        state="loading"
        wallet={null}
      />
    );

    expect(screen.getByText('Getting a delivery price…')).toBeTruthy();
    expect(screen.getByText('₦ …')).toBeTruthy();
    expect(screen.getByText('From your wallet')).toBeTruthy();
  });

  it('keeps the price visible and methods selectable while a refresh is running', () => {
    const selectGigl = vi.fn();
    const selectMethod = vi.fn();
    const refreshQuote = vi.fn();
    render(
      <ShipmentFlowMethodStep
        canUseProvider
        providerLabel="GIG"
        selectedMode="provider"
        onModeChange={selectMethod}
        externalWaybill={{
          check: vi.fn(),
          error: null,
          link: vi.fn(),
          preview: null,
          reset: vi.fn(),
          setWaybill: vi.fn(),
          state: 'idle',
          waybill: '',
        }}
        giglPanel={
          <ShipmentFlowGiglPanel
            {...base}
            selected
            state="loading"
            onModeChange={selectGigl}
            onRefreshQuote={refreshQuote}
          />
        }
      />
    );

    expect(screen.getByText('₦11,000')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /^Ship with GIG/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh GIG quote' }));
    expect(selectGigl).toHaveBeenCalledOnce();
    expect(refreshQuote).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: /^Self Fulfill/ }));
    fireEvent.click(
      screen.getByRole('radio', { name: /^Already booked on GIG/ })
    );
    expect(selectMethod.mock.calls).toEqual([
      ['self_fulfillment'],
      ['external_waybill'],
    ]);
  });

  it('shows one read-only destination on an unselected priced card', () => {
    render(
      <ShipmentFlowGiglPanel
        {...base}
        addressDraft={{
          address: '14 Example Road Port Harcourt Rivers',
          city: 'Port  Harcourt',
          state: 'Rivers',
        }}
        onEditAddress={vi.fn()}
      />
    );

    expect(screen.getByText('₦11,000')).toBeTruthy();
    expect(
      screen.getByLabelText('Deliver to 14 Example Road Port Harcourt Rivers')
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Edit shipping address' })
    ).toBeNull();
  });

  it('keeps locality when a state name is part of the street name', () => {
    render(
      <ShipmentFlowGiglPanel
        {...base}
        addressDraft={{
          address: '14 Lagos Road',
          city: 'Ikeja',
          state: 'Lagos',
        }}
      />
    );
    expect(
      screen.getByLabelText('Deliver to 14 Lagos Road, Ikeja, Lagos')
    ).toBeTruthy();
  });

  it('leaves the street editor available without a standalone pencil for a missing address', () => {
    render(
      <ShipmentFlowGiglPanel
        {...base}
        selected
        addressDraft={{ city: 'Ikeja', state: 'Lagos' }}
        missingFields={['address']}
        onEditAddress={vi.fn()}
        quote={null}
        state="missing_address"
      />
    );
    expect(
      screen.queryByRole('button', { name: 'Edit shipping address' })
    ).toBeNull();
    expect(screen.getByLabelText('Shipping city')).toBeTruthy();
  });

  it('replaces the loading line with the top-up call to action when the wallet turns out short', () => {
    const { rerender } = render(
      <ShipmentFlowGiglPanel
        {...base}
        quote={null}
        selected
        state="loading"
        wallet={null}
      />
    );
    expect(screen.queryByRole('button', { name: 'Fund wallet' })).toBeNull();

    rerender(<ShipmentFlowGiglPanel {...base} selected />);

    expect(screen.queryByText('From your wallet')).toBeNull();
    expect(screen.getByText('Top up ₦10,000 to book')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Fund wallet' })).toBeTruthy();
  });

  it('shows only server-reported accessible address fields', () => {
    render(
      <ShipmentFlowGiglPanel
        {...base}
        addressDraft={{ city: '' }}
        missingFields={['city']}
        quote={null}
        selected
        state="missing_address"
      />
    );
    fireEvent.change(screen.getByLabelText('Shipping city'), {
      target: { value: 'Ikeja' },
    });
    expect(actions.onAddressFieldChange).toHaveBeenCalledWith('city', 'Ikeja');
    expect(screen.queryByLabelText('Shipping state')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry quote' }));
    expect(actions.onRetryQuote).toHaveBeenCalled();
  });

  it('shows safe active DVA details and does not auto-book after transfer', () => {
    render(
      <ShipmentFlowGiglPanel
        {...base}
        selected
        fundingAccount={{
          accountName: 'BACI / Store',
          accountNumber: '1234567890',
          bankName: 'Wema Bank',
          currency: 'NGN',
          status: 'active',
        }}
      />
    );
    expect(screen.getByText('Wema Bank')).toBeTruthy();
    expect(screen.getByText('1234567890')).toBeTruthy();
    expect(screen.getByText('BACI / Store')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: "I've transferred" }));
    expect(actions.onTransferred).toHaveBeenCalledOnce();
  });

  it('keeps provider errors recoverable through Self Fulfill outside the panel', () => {
    render(
      <ShipmentFlowGiglPanel
        {...base}
        error="GIG shipping is temporarily unavailable."
        quote={null}
        state="error"
      />
    );
    expect(screen.getByText(/temporarily unavailable/)).toBeTruthy();
  });

  it('allows explicit GIGL selection to start a quote when none is precomputed', () => {
    render(<ShipmentFlowGiglPanel {...base} quote={null} state="idle" />);

    const option = screen.getByRole('radio', { name: /Ship with GIG/ });
    expect(option.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(option);
    expect(actions.onModeChange).toHaveBeenCalledOnce();
  });

  it('disables duplicate funding consent while provisioning is in flight', () => {
    render(<ShipmentFlowGiglPanel {...base} selected state="funding" />);
    expect(screen.getByRole('button', { name: 'Fund wallet' })).toHaveProperty(
      'disabled',
      true
    );
  });

  it('offers a funding status refresh while DVA provisioning is pending', () => {
    render(
      <ShipmentFlowGiglPanel {...base} selected state="funding_pending" />
    );
    expect(screen.queryByRole('button', { name: 'Fund wallet' })).toBeNull();
    fireEvent.click(
      screen.getByRole('button', { name: 'Check funding status' })
    );
    expect(actions.onRefreshFundingAccount).toHaveBeenCalledOnce();
  });

  it('keeps funding actions hidden while the preview is shown for Self Fulfill', () => {
    render(<ShipmentFlowGiglPanel {...base} selected={false} />);
    expect(screen.queryByRole('button', { name: 'Fund wallet' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: "I've transferred" })
    ).toBeNull();
  });

  it('hides active DVA details when Self Fulfill is selected', () => {
    render(
      <ShipmentFlowGiglPanel
        {...base}
        selected={false}
        fundingAccount={{
          accountName: 'BACI / Store',
          accountNumber: '1234567890',
          bankName: 'Wema Bank',
          currency: 'NGN',
          status: 'active',
        }}
      />
    );
    expect(screen.queryByText('Wema Bank')).toBeNull();
    expect(screen.queryByText('1234567890')).toBeNull();
    expect(
      screen.queryByRole('button', { name: "I've transferred" })
    ).toBeNull();
  });
});
