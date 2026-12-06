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
    query,
  }: {
    query: Record<string, string>;
    onPress: (data: { description: string }, details: unknown) => void;
  }) => (
    <>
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
                { long_name: 'Canada', short_name: 'CA', types: ['country'] },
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

describe('ShipmentFlowGiglPanel manual country and international metadata', () => {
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
