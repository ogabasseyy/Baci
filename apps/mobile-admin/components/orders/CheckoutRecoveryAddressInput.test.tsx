import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { KeyboardSheetInputContext } from '@/components/ui/KeyboardSheetInputContext';
import { SheetTextInput } from '@/components/ui/SheetTextInput';

vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock('@/components/ui/SheetTextInput', () => ({
  SheetTextInput: () => null,
}));
vi.mock('react-native-google-places-autocomplete', () => ({
  GooglePlacesAutocomplete: ({
    onPress,
    textInputProps,
    query,
  }: {
    textInputProps: {
      editable: boolean;
      InputComp?: typeof SheetTextInput;
      onChangeText: (text: string) => void;
    };
    query: Record<string, string>;
    onPress: (data: { description: string }, details: unknown) => void;
  }) => (
    <>
      <input
        aria-label="Search destination"
        data-sheet-input={textInputProps.InputComp === SheetTextInput}
        disabled={!textInputProps.editable}
        onChange={(event) => textInputProps.onChangeText(event.target.value)}
      />
      <span role="status">{query.components}</span>
      <button
        type="button"
        onClick={() =>
          onPress(
            { description: 'Selected' },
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
                {
                  long_name: 'Nigeria',
                  short_name: 'NG',
                  types: ['country'],
                },
              ],
              geometry: { location: { lat: 6, lng: 3 } },
            }
          )
        }
      >
        Select pin
      </button>
      <button
        type="button"
        onClick={() =>
          onPress(
            { description: '10 Downing St, London' },
            {
              address_components: [
                {
                  long_name: 'London',
                  short_name: 'London',
                  types: ['postal_town'],
                },
                {
                  long_name: 'England',
                  short_name: 'England',
                  types: ['administrative_area_level_1'],
                },
                {
                  long_name: 'United Kingdom',
                  short_name: 'GB',
                  types: ['country'],
                },
                {
                  long_name: 'SW1A 2AA',
                  short_name: 'SW1A 2AA',
                  types: ['postal_code'],
                },
              ],
              geometry: { location: { lat: 51.5, lng: -0.12 } },
            }
          )
        }
      >
        Select international pin
      </button>
    </>
  ),
}));

import { CheckoutRecoveryAddressInput } from './CheckoutRecoveryAddressInput';

describe('CheckoutRecoveryAddressInput', () => {
  it('uses the sheet input through the Places custom input prop', () => {
    vi.stubEnv('EXPO_PUBLIC_GOOGLE_MAPS_API_KEY', 'test');
    render(
      <KeyboardSheetInputContext.Provider value={SheetTextInput}>
        <CheckoutRecoveryAddressInput
          onSelect={vi.fn()}
          onSearchChange={vi.fn()}
          address=""
        />
      </KeyboardSheetInputContext.Provider>
    );
    expect(
      screen
        .getByLabelText('Search destination')
        .getAttribute('data-sheet-input')
    ).toBe('true');
    vi.unstubAllEnvs();
  });
  it('returns complete newly selected geometry', () => {
    vi.stubEnv('EXPO_PUBLIC_GOOGLE_MAPS_API_KEY', 'test');
    const select = vi.fn();
    render(
      <CheckoutRecoveryAddressInput
        onSelect={select}
        onSearchChange={vi.fn()}
        address=""
      />
    );
    fireEvent.click(screen.getByText('Select pin'));
    expect(select).toHaveBeenCalledWith({
      address: 'Selected',
      city: 'Ikeja',
      state: 'Lagos',
      country: 'Nigeria',
      countryCode: 'NG',
      postalCode: '',
      latitude: '6',
      longitude: '3',
    });
    fireEvent.click(screen.getByText('Select international pin'));
    expect(select).toHaveBeenLastCalledWith({
      address: '10 Downing St, London',
      city: 'London',
      state: 'England',
      country: 'United Kingdom',
      countryCode: 'GB',
      postalCode: 'SW1A 2AA',
      latitude: '51.5',
      longitude: '-0.12',
    });
    vi.unstubAllEnvs();
  });
  it('restricts recovery search to Nigeria', () => {
    vi.stubEnv('EXPO_PUBLIC_GOOGLE_MAPS_API_KEY', 'test');
    render(
      <CheckoutRecoveryAddressInput
        onSelect={vi.fn()}
        onSearchChange={vi.fn()}
        address=""
      />
    );
    expect(screen.getByRole('status').textContent).toBe('country:NG');
    vi.unstubAllEnvs();
  });
  it('allows manual entry when address search is unavailable', () => {
    vi.stubEnv('EXPO_PUBLIC_GOOGLE_MAPS_API_KEY', '');
    render(
      <CheckoutRecoveryAddressInput
        onSelect={vi.fn()}
        onSearchChange={vi.fn()}
        address=""
      />
    );
    expect(screen.queryByText('Select pin')).toBeNull();
    vi.unstubAllEnvs();
  });
  it('invalidates search edits, preserves a selected description and disables input while busy', () => {
    vi.stubEnv('EXPO_PUBLIC_GOOGLE_MAPS_API_KEY', 'test');
    const change = vi.fn();
    const select = vi.fn();
    const { rerender } = render(
      <CheckoutRecoveryAddressInput
        onSelect={select}
        onSearchChange={change}
        address=""
      />
    );
    fireEvent.change(screen.getByLabelText('Search destination'), {
      target: { value: 'Different street' },
    });
    expect(change).toHaveBeenCalledWith('Different street');
    fireEvent.click(screen.getByText('Select pin'));
    change.mockClear();
    rerender(
      <CheckoutRecoveryAddressInput
        onSelect={select}
        onSearchChange={change}
        address="Selected"
      />
    );
    fireEvent.change(screen.getByLabelText('Search destination'), {
      target: { value: 'Selected' },
    });
    expect(change).not.toHaveBeenCalled();
    rerender(
      <CheckoutRecoveryAddressInput
        onSelect={select}
        onSearchChange={change}
        address="Selected"
        disabled
      />
    );
    expect(
      (screen.getByLabelText('Search destination') as HTMLInputElement).disabled
    ).toBe(true);
    select.mockClear();
    fireEvent.click(screen.getByText('Select pin'));
    expect(select).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});
