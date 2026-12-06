import { useContext, useRef } from 'react';
import { GooglePlacesAutocomplete } from 'react-native-google-places-autocomplete';
import { KeyboardSheetInputContext } from '@/components/ui/KeyboardSheetInputContext';
import { useTheme } from '@/hooks/useTheme';
import { parseGoogleAddressDetails } from './google-address-details';

export function CheckoutRecoveryAddressInput({
  onSelect,
  onSearchChange,
  address,
  countryCode,
  restrictToNigeria = true,
  disabled = false,
  placeholder = 'Search confirmed destination',
  accessibilityLabel = 'Search confirmed delivery destination',
}: {
  onSearchChange: (text: string) => void;
  address: string;
  countryCode?: string;
  restrictToNigeria?: boolean;
  disabled?: boolean;
  placeholder?: string;
  accessibilityLabel?: string;
  onSelect: (destination: {
    address: string;
    city: string;
    state: string;
    country?: string;
    countryCode: string;
    latitude: string;
    longitude: string;
  }) => void;
}) {
  const { colors } = useTheme();
  const InputComp = useContext(KeyboardSheetInputContext);
  const selectedDescription = useRef<string | null>(null);
  const isDisabled = useRef(disabled);
  isDisabled.current = disabled;
  const key = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY;
  if (!key) return null;
  const normalizedCode = countryCode?.trim().toLowerCase() ?? '';
  const components = /^[a-z]{2}$/.test(normalizedCode)
    ? `country:${normalizedCode}`
    : restrictToNigeria
      ? 'country:NG'
      : undefined;
  return (
    <GooglePlacesAutocomplete
      placeholder={placeholder}
      fetchDetails
      keyboardShouldPersistTaps="handled"
      enablePoweredByContainer={false}
      // GIGL destination lookup defaults to Nigeria unless an explicit foreign country is set.
      query={{ key, language: 'en', ...(components ? { components } : {}) }}
      listViewDisplayed={disabled ? false : 'auto'}
      textInputProps={{
        // Places renders InputComp as its input when supplied by the sheet.
        ...(InputComp ? { InputComp } : {}),
        accessibilityLabel,
        editable: !disabled,
        value: address,
        onChangeText: (text) => {
          if (
            isDisabled.current ||
            (text === selectedDescription.current && text === address)
          )
            return;
          selectedDescription.current = null;
          onSearchChange(text);
        },
      }}
      styles={{
        container: { flex: 0 },
        textInput: {
          color: colors.text,
          backgroundColor: colors.backgroundLight,
        },
      }}
      onPress={(data, details) => {
        if (isDisabled.current) return;
        selectedDescription.current = data.description;
        const parsed = details ? parseGoogleAddressDetails(details) : null;
        onSelect({
          address: data.description,
          city: parsed?.city ?? '',
          state: parsed?.state ?? '',
          country: parsed?.country ?? '',
          countryCode: parsed?.countryCode ?? '',
          latitude: parsed?.latitude?.toString() ?? '',
          longitude: parsed?.longitude?.toString() ?? '',
        });
      }}
    />
  );
}
