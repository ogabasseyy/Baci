import Ionicons from '@react-native-vector-icons/ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CountryPickerModal } from '@/components/ui/CountryPickerModal';
import { COUNTRIES } from '@/constants/countries';
import { useTheme } from '@/hooks/useTheme';
import type { OrderGiglSelectedCountry } from '@/lib/apply-address-country';
import { hasConflictingOrderGiglCountry } from '@/lib/has-conflicting-order-gigl-country';

interface Props {
  country?: string;
  countryCode?: string;
  countryUnconfirmed?: boolean;
  disabled?: boolean;
  onSelect: (country: OrderGiglSelectedCountry) => void;
}

export function ShipmentFlowGiglCountryField({
  country,
  countryCode,
  countryUnconfirmed = false,
  disabled = false,
  onSelect,
}: Props) {
  const { colors } = useTheme();
  const [showPicker, setShowPicker] = useState(false);
  const normalizedCode = countryCode?.trim().toUpperCase() ?? '';
  const matched =
    COUNTRIES.find((item) => item.code === normalizedCode) ??
    COUNTRIES.find(
      (item) =>
        item.name.toLowerCase() === (country?.trim().toLowerCase() ?? '')
    );
  const requiresSelection =
    countryUnconfirmed ||
    hasConflictingOrderGiglCountry({ country, countryCode });
  const displayCountry = requiresSelection
    ? 'Select country'
    : country?.trim() || matched?.name || normalizedCode || 'Nigeria';
  const selectedCountry = requiresSelection
    ? ''
    : matched?.code || normalizedCode || country?.trim() || 'NG';

  return (
    <View style={styles.field}>
      <Text style={{ color: colors.text }}>Shipping country</Text>
      <Pressable
        accessibilityHint="Opens country selection modal"
        accessibilityLabel={`Shipping country, ${displayCountry}`}
        accessibilityRole="button"
        accessibilityState={{ disabled, expanded: showPicker }}
        disabled={disabled}
        onPress={() => setShowPicker(true)}
        style={[
          styles.selector,
          { borderColor: colors.border, opacity: disabled ? 0.6 : 1 },
        ]}
      >
        <Text
          style={{
            color:
              requiresSelection || (!country?.trim() && !normalizedCode)
                ? colors.textSecondary
                : colors.text,
          }}
        >
          {displayCountry}
        </Text>
        <Ionicons name="chevron-down" size={18} color={colors.textSecondary} />
      </Pressable>
      {showPicker ? (
        <CountryPickerModal
          onClose={() => setShowPicker(false)}
          onSelect={(selected) => {
            onSelect({ code: selected.code, name: selected.name });
            setShowPicker(false);
          }}
          selectedCountry={selectedCountry}
          visible
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 6, marginBottom: 10 },
  selector: {
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 44,
    paddingHorizontal: 12,
  },
});
