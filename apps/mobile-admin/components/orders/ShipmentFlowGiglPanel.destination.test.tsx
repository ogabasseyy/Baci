import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShipmentFlowGiglPanel } from './ShipmentFlowGiglPanel';

vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn() }));
vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({ colors: { text: '#111', border: '#ddd' } }),
}));
vi.mock('@/components/ui/CountryPickerModal', () => ({
  CountryPickerModal: () => null,
}));

const props = {
  addressDraft: {},
  error: null,
  fundingAccount: null,
  missingFields: ['address', 'city', 'state'] as (
    | 'address'
    | 'city'
    | 'state'
  )[],
  onAddressFieldChange: vi.fn(),
  onFundWallet: vi.fn(),
  onModeChange: vi.fn(),
  onPlaceSelect: vi.fn(),
  onRefreshFundingAccount: vi.fn(),
  onRetryQuote: vi.fn(),
  onTransferred: vi.fn(),
  providerName: 'GIG',
  quote: null,
  selected: true,
  state: 'ready' as const,
  wallet: null,
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('ShipmentFlowGiglPanel saved destination and recovery', () => {
  it('shows the saved destination and asks before editing it', () => {
    const onEditAddress = vi.fn();
    const onRetryQuote = vi.fn();
    const { rerender } = render(
      <ShipmentFlowGiglPanel
        {...props}
        onRetryQuote={onRetryQuote}
        selected
        missingFields={[]}
        addressDraft={{
          address: '1 Allen, Ikeja, Lagos',
          city: 'Ikeja',
          state: 'Lagos',
          phone: '08012345678',
        }}
        onEditAddress={onEditAddress}
      />
    );
    expect(screen.getByText('1 Allen, Ikeja, Lagos')).toBeTruthy();
    expect(screen.queryByText('08012345678')).toBeNull();
    expect(screen.queryByLabelText('Recipient phone')).toBeNull();
    expect(screen.queryByLabelText('Shipping address')).toBeNull();
    fireEvent.click(
      screen.getByRole('button', { name: 'Edit shipping address' })
    );
    expect(onEditAddress).toHaveBeenCalledOnce();
    expect(onRetryQuote).not.toHaveBeenCalled();

    rerender(
      <ShipmentFlowGiglPanel
        {...props}
        onRetryQuote={onRetryQuote}
        selected
        missingFields={['city']}
        onEditAddress={onEditAddress}
      />
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Save address and get quote' })
    );
    expect(onRetryQuote).toHaveBeenCalledOnce();
  });

  it('allows street correction when only locality is missing', () => {
    const onEditAddress = vi.fn();
    render(
      <ShipmentFlowGiglPanel
        {...props}
        addressDraft={{ address: '1 Allen', city: '', state: '' }}
        missingFields={['city', 'state']}
        onEditAddress={onEditAddress}
        selected
      />
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Edit shipping address' })
    );
    expect(onEditAddress).toHaveBeenCalledOnce();
  });

  it('shows a legacy city and state for explicit correction when the street is missing', () => {
    const previousCity = '12 Example Road Test District Port Harcourt 500102';
    render(
      <ShipmentFlowGiglPanel
        {...props}
        state="missing_address"
        addressDraft={{ city: previousCity, state: 'Rivers' }}
        missingFields={['address']}
        onEditAddress={vi.fn()}
      />
    );

    expect(
      (screen.getByLabelText('Shipping city') as HTMLInputElement).value
    ).toBe(previousCity);
    expect(
      (screen.getByLabelText('Shipping state') as HTMLInputElement).value
    ).toBe('Rivers');
    expect(props.onPlaceSelect).not.toHaveBeenCalled();
    expect(props.onRetryQuote).not.toHaveBeenCalled();
  });

  it('offers the saved customer address only while the delivery street is missing', () => {
    const onUseSavedAddress = vi.fn();
    const onRetryQuote = vi.fn();
    const { rerender } = render(
      <ShipmentFlowGiglPanel
        {...props}
        selected
        state="missing_address"
        missingFields={['address']}
        onUseSavedAddress={onUseSavedAddress}
        onRetryQuote={onRetryQuote}
      />
    );
    const label = "Use customer's saved address";
    fireEvent.click(screen.getByRole('button', { name: label }));
    expect(onUseSavedAddress).toHaveBeenCalledOnce();
    expect(onRetryQuote).not.toHaveBeenCalled();

    rerender(
      <ShipmentFlowGiglPanel
        {...props}
        selected
        state="missing_address"
        addressDraft={{ address: '1 Entered Street' }}
        missingFields={['address']}
        onUseSavedAddress={onUseSavedAddress}
      />
    );
    expect(screen.queryByRole('button', { name: label })).toBeNull();
  });

  it('expands and collapses the truncated destination button on press to reveal hidden locality details', () => {
    render(
      <ShipmentFlowGiglPanel
        {...props}
        missingFields={[]}
        addressDraft={{
          address: '12 Lagos Street, Lagos',
          city: 'Ikeja',
          state: 'Lagos',
          phone: '08012345678',
        }}
      />
    );

    const collapsed = screen.getByRole('button', {
      name: 'Deliver to 12 Lagos Street, Lagos, Ikeja',
    });
    expect(collapsed.textContent).toBe('12 Lagos Street, Lagos, Ikeja');
    expect(screen.queryByText(/Recipient phone:/)).toBeNull();
    fireEvent.click(collapsed);
    const expanded = screen.getByRole('button', {
      name: 'Deliver to 12 Lagos Street, Lagos, Ikeja, Lagos',
    });
    expect(expanded.textContent).toBe('12 Lagos Street, Lagos, Ikeja, Lagos');
    expect(screen.getByText('Recipient phone: 08012345678')).toBeTruthy();
    fireEvent.click(expanded);
    expect(screen.queryByText(/Recipient phone:/)).toBeNull();
    expect(
      screen.getByRole('button', {
        name: 'Deliver to 12 Lagos Street, Lagos, Ikeja',
      })
    ).toBeTruthy();
  });
});
