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
vi.mock('react-native-google-places-autocomplete', () => ({
  GooglePlacesAutocomplete: ({
    onPress,
    textInputProps,
    query,
  }: {
    textInputProps: {
      accessibilityLabel: string;
      editable: boolean;
      value: string;
      onChangeText: (text: string) => void;
    };
    query: Record<string, string>;
    onPress: (data: { description: string }, details: unknown) => void;
  }) => (
    <>
      <input
        aria-label={textInputProps.accessibilityLabel}
        disabled={!textInputProps.editable}
        value={textInputProps.value}
        onChange={(event) => textInputProps.onChangeText(event.target.value)}
      />
      <span role="status">{query.components ?? ''}</span>
      <button
        type="button"
        onClick={() =>
          onPress(
            { description: '12 Allen Ave, Ikeja' },
            {
              address_components: [
                {
                  long_name: 'Ikeja',
                  short_name: 'Ikeja',
                  types: ['locality'],
                },
                {
                  long_name: 'Lagos',
                  short_name: 'LA',
                  types: ['administrative_area_level_1'],
                },
                { long_name: 'Nigeria', short_name: 'NG', types: ['country'] },
              ],
              geometry: { location: { lat: 6.6, lng: 3.35 } },
            }
          )
        }
      >
        Pick place
      </button>
      <button
        type="button"
        onClick={() =>
          onPress(
            { description: '5 Broad Street' },
            {
              address_components: undefined,
              geometry: { location: { lat: Number.NaN, lng: 'bad' } },
            }
          )
        }
      >
        Pick place with malformed details
      </button>
    </>
  ),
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

describe('ShipmentFlowGiglPanel places autocomplete', () => {
  it('sends address, city, state and pin from the selected place', () => {
    vi.stubEnv('EXPO_PUBLIC_GOOGLE_MAPS_API_KEY', 'key');
    render(
      <ShipmentFlowGiglPanel
        {...props}
        addressDraft={{ address: 'Saved street' }}
      />
    );
    expect(screen.getByDisplayValue('Saved street')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('');
    expect(screen.queryByLabelText('Shipping address')).toBeNull();
    fireEvent.click(screen.getByText('Pick place'));
    expect(props.onPlaceSelect).toHaveBeenCalledWith({
      address: '12 Allen Ave, Ikeja',
      city: 'Ikeja',
      state: 'Lagos',
      country: 'Nigeria',
      countryCode: 'NG',
      latitude: 6.6,
      longitude: 3.35,
    });
  });

  it('shows one address input and an editable phone when the saved place has a pin', () => {
    vi.stubEnv('EXPO_PUBLIC_GOOGLE_MAPS_API_KEY', 'key');
    render(
      <ShipmentFlowGiglPanel
        {...props}
        selected
        onEditAddress={vi.fn()}
        state="missing_address"
        missingFields={['address', 'phone']}
        addressDraft={{
          address: '12 Allen Ave, Ikeja',
          city: 'Ikeja',
          state: 'Lagos',
          phone: '08012345678',
          latitude: 6.6,
          longitude: 3.35,
        }}
      />
    );
    expect(screen.getByDisplayValue('12 Allen Ave, Ikeja')).toBeTruthy();
    expect(
      (screen.getByLabelText('Recipient phone') as HTMLInputElement).value
    ).toBe('08012345678');
    expect(screen.queryByLabelText('Shipping city')).toBeNull();
    expect(screen.queryByLabelText('Shipping state')).toBeNull();
  });

  it('lets a merchant correct locality fields explicitly opened for a pinned draft', () => {
    render(
      <ShipmentFlowGiglPanel
        {...props}
        selected
        missingFields={['city', 'state']}
        addressDraft={{ address: 'Plot 2', latitude: 6.6, longitude: 3.35 }}
      />
    );

    fireEvent.change(screen.getByLabelText('Shipping city'), {
      target: { value: 'Ikeja' },
    });
    expect(props.onAddressFieldChange).toHaveBeenCalledWith('city', 'Ikeja');
    expect(screen.getByLabelText('Shipping state')).toBeTruthy();
  });

  it('keeps typed search text in the address draft', () => {
    vi.stubEnv('EXPO_PUBLIC_GOOGLE_MAPS_API_KEY', 'key');
    render(<ShipmentFlowGiglPanel {...props} />);
    fireEvent.change(
      screen.getByLabelText('Search or enter shipping address'),
      { target: { value: '12 Allen' } }
    );
    expect(props.onAddressFieldChange).toHaveBeenCalledWith(
      'address',
      '12 Allen'
    );
    expect(
      screen.getByText(
        'No suggestion? Type the full street address here, then enter the city and state below.'
      )
    ).toBeTruthy();
  });

  it('disables the search while a quote is loading', () => {
    vi.stubEnv('EXPO_PUBLIC_GOOGLE_MAPS_API_KEY', 'key');
    render(<ShipmentFlowGiglPanel {...props} state="loading" />);
    expect(
      (
        screen.getByLabelText(
          'Search or enter shipping address'
        ) as HTMLInputElement
      ).disabled
    ).toBe(true);
  });

  it('keeps manual entry usable when no Maps key is configured', () => {
    vi.stubEnv('EXPO_PUBLIC_GOOGLE_MAPS_API_KEY', '');
    render(<ShipmentFlowGiglPanel {...props} />);
    expect(
      screen.queryByLabelText('Search or enter shipping address')
    ).toBeNull();
    expect(screen.getByLabelText('Shipping address')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Shipping city'), {
      target: { value: 'Abuja' },
    });
    expect(props.onAddressFieldChange).toHaveBeenCalledWith('city', 'Abuja');
  });

  it('hides the search when the address is not missing', () => {
    vi.stubEnv('EXPO_PUBLIC_GOOGLE_MAPS_API_KEY', 'key');
    render(<ShipmentFlowGiglPanel {...props} missingFields={['city']} />);
    expect(screen.queryByText('Pick place')).toBeNull();
  });

  it('handles malformed Places details without forwarding invalid coordinates', () => {
    vi.stubEnv('EXPO_PUBLIC_GOOGLE_MAPS_API_KEY', 'key');
    render(<ShipmentFlowGiglPanel {...props} />);
    fireEvent.click(screen.getByText('Pick place with malformed details'));
    expect(props.onPlaceSelect).toHaveBeenCalledWith({
      address: '5 Broad Street',
      city: '',
      state: '',
      country: undefined,
      countryCode: undefined,
      latitude: undefined,
      longitude: undefined,
    });
  });
});
