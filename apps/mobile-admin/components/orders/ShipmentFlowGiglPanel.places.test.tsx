import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShipmentFlowGiglPanel } from './ShipmentFlowGiglPanel';

vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn() }));
vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({ colors: { text: '#111', border: '#ddd' } }),
}));
vi.mock('@/components/ui/CountryPickerModal', () => ({
  CountryPickerModal: ({
    visible,
    onSelect,
  }: {
    visible: boolean;
    onSelect: (country: { code: string; name: string }) => void;
  }) =>
    visible ? (
      <button
        type="button"
        onClick={() => onSelect({ code: 'CA', name: 'Canada' })}
      >
        Pick Canada
      </button>
    ) : null,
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
      <button
        type="button"
        onClick={() =>
          onPress(
            { description: '100 King Street West, Toronto' },
            {
              address_components: [
                {
                  long_name: 'Toronto',
                  short_name: 'Toronto',
                  types: ['locality'],
                },
                {
                  long_name: 'Ontario',
                  short_name: 'ON',
                  types: ['administrative_area_level_1'],
                },
                {
                  long_name: 'Canada',
                  short_name: 'CA',
                  types: ['country'],
                },
                {
                  long_name: 'M5X 1A9',
                  short_name: 'M5X 1A9',
                  types: ['postal_code'],
                },
              ],
              geometry: { location: { lat: 43.65, lng: -79.38 } },
            }
          )
        }
      >
        Pick international place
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
      {
        target: { value: '12 Allen' },
      }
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

  it('allows selecting a shipping country in the manual destination fallback', () => {
    vi.stubEnv('EXPO_PUBLIC_GOOGLE_MAPS_API_KEY', '');
    const onCountrySelect = vi.fn();
    render(
      <ShipmentFlowGiglPanel
        {...props}
        addressDraft={{ address: '100 King Street West', city: 'Toronto' }}
        countryUnconfirmed
        onCountrySelect={onCountrySelect}
      />
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Shipping country, Select country' })
    );
    fireEvent.click(screen.getByText('Pick Canada'));
    expect(onCountrySelect).toHaveBeenCalledWith({
      code: 'CA',
      name: 'Canada',
    });
  });

  it('hides the search when the address is not missing', () => {
    vi.stubEnv('EXPO_PUBLIC_GOOGLE_MAPS_API_KEY', 'key');
    render(<ShipmentFlowGiglPanel {...props} missingFields={['city']} />);
    expect(screen.queryByText('Pick place')).toBeNull();
  });

  it('keeps GIGL Places search unrestricted across domestic and foreign drafts and forwards parsed country metadata', () => {
    vi.stubEnv('EXPO_PUBLIC_GOOGLE_MAPS_API_KEY', 'key');
    const { rerender } = render(<ShipmentFlowGiglPanel {...props} />);
    expect(screen.getByRole('status').textContent).toBe('');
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

    rerender(
      <ShipmentFlowGiglPanel {...props} addressDraft={{ countryCode: 'GB' }} />
    );
    expect(screen.getByRole('status').textContent).toBe('');

    rerender(
      <ShipmentFlowGiglPanel
        {...props}
        addressDraft={{ country: 'Nigeria', countryCode: 'NG' }}
      />
    );
    expect(screen.getByRole('status').textContent).toBe('');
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

  it('forwards postalCode from international Places details', () => {
    vi.stubEnv('EXPO_PUBLIC_GOOGLE_MAPS_API_KEY', 'key');
    render(<ShipmentFlowGiglPanel {...props} />);
    fireEvent.click(screen.getByText('Pick international place'));
    expect(props.onPlaceSelect).toHaveBeenCalledWith({
      address: '100 King Street West, Toronto',
      city: 'Toronto',
      state: 'Ontario',
      country: 'Canada',
      countryCode: 'CA',
      postalCode: 'M5X 1A9',
      latitude: 43.65,
      longitude: -79.38,
    });
  });

  it('reveals country and postal code when expanding an international destination', () => {
    render(
      <ShipmentFlowGiglPanel
        {...props}
        missingFields={[]}
        addressDraft={{
          address: '10 Downing St',
          city: 'London',
          state: 'Greater London',
          countryCode: 'GB',
          postalCode: 'SW1A 2AA',
          phone: '08012345678',
        }}
      />
    );

    const collapsed = screen.getByRole('button', {
      name: 'Deliver to 10 Downing St, London, Greater London',
    });
    fireEvent.click(collapsed);
    const expanded = screen.getByRole('button', {
      name: 'Deliver to 10 Downing St, London, Greater London, SW1A 2AA, United Kingdom',
    });
    expect(expanded.textContent).toBe(
      '10 Downing St, London, Greater London, SW1A 2AA, United Kingdom'
    );
  });
});
