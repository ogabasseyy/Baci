import Ionicons from '@react-native-vector-icons/ionicons';
import { useContext, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardSheetInputContext } from '@/components/ui/KeyboardSheetInputContext';
import { useTheme } from '@/hooks/useTheme';
import type { OrderGiglSelectedCountry } from '@/lib/apply-address-country';
import { formatOrderGiglDestination } from '@/lib/format-order-gigl-destination';
import { hasExplicitForeignCountry } from '@/lib/has-explicit-foreign-country';
import type { OrderGiglEditableField } from '@/lib/order-gigl-address-draft';
import type {
  OrderGiglMissingField,
  OrderGiglReceiver,
  OrderGiglSelectedPlace,
} from '@/lib/order-gigl-shipping';
import { CheckoutRecoveryAddressInput } from './CheckoutRecoveryAddressInput';
import { ShipmentFlowActionButton } from './ShipmentFlowActionButton';
import { ShipmentFlowGiglCountryField } from './ShipmentFlowGiglCountryField';

interface Props {
  addressDraft: Partial<OrderGiglReceiver>;
  countryUnconfirmed?: boolean;
  loading: boolean;
  missingFields: OrderGiglMissingField[];
  onAddressFieldChange: (field: OrderGiglEditableField, value: string) => void;
  onCountrySelect?: (country: OrderGiglSelectedCountry) => void;
  onEditAddress?: () => void;
  onPlaceSelect: (place: OrderGiglSelectedPlace) => void;
  onRetryQuote: () => void;
  onUseSavedAddress?: () => void;
  selected: boolean;
  showDestination?: boolean;
}

const FIELD_LABELS: Record<OrderGiglMissingField, string> = {
  address: 'Shipping address',
  city: 'Shipping city',
  state: 'Shipping state',
  phone: 'Recipient phone',
};

export function ShipmentFlowGiglAddress({
  addressDraft,
  countryUnconfirmed = false,
  loading,
  missingFields,
  onAddressFieldChange,
  onCountrySelect,
  onEditAddress,
  onPlaceSelect,
  onRetryQuote,
  onUseSavedAddress,
  selected,
  showDestination,
}: Props) {
  const [showFullDestination, setShowFullDestination] = useState(false);
  const [keepPostalFieldOpen, setKeepPostalFieldOpen] = useState(false);
  const { colors } = useTheme();
  const Input = useContext(KeyboardSheetInputContext) ?? TextInput;
  const showPlacesSearch =
    missingFields.includes('address') &&
    Boolean(process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY);
  const address = addressDraft.address?.trim() ?? '';
  // Legacy orders can have street text in the city field. Expose both
  // locality fields so staff can see and correct the saved values.
  const editableFields =
    !address && missingFields.includes('address')
      ? [...new Set<OrderGiglMissingField>([...missingFields, 'city', 'state'])]
      : missingFields;
  const manualFields = editableFields.filter(
    (field) => field !== 'address' || !showPlacesSearch
  );
  const showCountryField =
    Boolean(onCountrySelect) &&
    (countryUnconfirmed ||
      editableFields.includes('city') ||
      editableFields.includes('state'));
  useEffect(() => {
    if (!showCountryField) {
      setKeepPostalFieldOpen(false);
    } else if (addressDraft.postalCode?.trim()) {
      setKeepPostalFieldOpen(true);
    }
  }, [showCountryField, addressDraft.postalCode]);
  const showPostalCodeField =
    showCountryField &&
    (hasExplicitForeignCountry(addressDraft) ||
      Boolean(addressDraft.postalCode?.trim()) ||
      keepPostalFieldOpen);
  const { collapsed: destination, expanded: fullDestination } =
    formatOrderGiglDestination(addressDraft);
  const displayedDestination = showFullDestination
    ? fullDestination
    : destination;
  const showSummary =
    (selected || showDestination) && missingFields.length === 0 && address;
  const showEdit =
    address &&
    (selected || showSummary) &&
    onEditAddress &&
    missingFields.length < Object.keys(FIELD_LABELS).length;
  return (
    <>
      {showSummary || showEdit ? (
        <View style={panelStyles.destinationRow}>
          {showSummary ? (
            <View style={panelStyles.destination}>
              <Ionicons
                accessible={false}
                color={colors.textSecondary}
                name="location-outline"
                size={18}
              />
              <View style={panelStyles.destinationText}>
                <Pressable
                  accessibilityHint="Tap to expand or collapse the full destination address"
                  accessibilityLabel={`Deliver to ${displayedDestination}`}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showFullDestination }}
                  onPress={() => setShowFullDestination((current) => !current)}
                >
                  <Text
                    ellipsizeMode="tail"
                    numberOfLines={showFullDestination ? undefined : 1}
                    style={{ color: colors.text }}
                  >
                    {displayedDestination}
                  </Text>
                </Pressable>
                {showFullDestination && addressDraft.phone?.trim() ? (
                  <Text
                    style={{
                      color: colors.textSecondary,
                      fontSize: 12,
                      marginTop: 2,
                    }}
                  >
                    Recipient phone: {addressDraft.phone.trim()}
                  </Text>
                ) : null}
              </View>
            </View>
          ) : null}
          {showEdit ? (
            <Pressable
              accessibilityLabel="Edit shipping address"
              accessibilityRole="button"
              accessibilityState={{ disabled: loading }}
              disabled={loading}
              onPress={onEditAddress}
              style={panelStyles.editButton}
            >
              <Ionicons
                name="pencil-outline"
                size={20}
                color={colors.primary}
              />
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {selected &&
      !address &&
      missingFields.includes('address') &&
      onUseSavedAddress ? (
        <ShipmentFlowActionButton
          disabled={loading}
          label="Use customer's saved address"
          onPress={onUseSavedAddress}
        />
      ) : null}
      {showPlacesSearch ? (
        <>
          <CheckoutRecoveryAddressInput
            accessibilityLabel="Search or enter shipping address"
            address={addressDraft.address ?? ''}
            disabled={loading}
            onSearchChange={(text) => onAddressFieldChange('address', text)}
            // Backend quote builder (build-order-gigl-quote-request.ts on main) handles domestic vs international classification.
            restrictToNigeria={false}
            onSelect={(place) => {
              const latitude = Number.parseFloat(place.latitude);
              const longitude = Number.parseFloat(place.longitude);
              const hasPin =
                Number.isFinite(latitude) && Number.isFinite(longitude);
              const countryCode = place.countryCode?.trim().toUpperCase() ?? '';
              const country =
                place.country?.trim() ||
                (countryCode === 'NG' ? 'Nigeria' : '');
              const postalCode = place.postalCode?.trim();
              onPlaceSelect({
                address: place.address,
                city: place.city,
                state: place.state,
                countryCode: countryCode || undefined,
                country: country || undefined,
                ...(postalCode ? { postalCode } : {}),
                latitude: hasPin ? latitude : undefined,
                longitude: hasPin ? longitude : undefined,
              });
            }}
            placeholder="Search or enter shipping address"
          />
          <Text style={{ color: colors.textSecondary, marginBottom: 10 }}>
            No suggestion? Type the full street address here, then enter the
            city and state below.
          </Text>
        </>
      ) : null}
      {manualFields.map((field) => (
        <View key={field} style={panelStyles.field}>
          <Text style={{ color: colors.text }}>{FIELD_LABELS[field]}</Text>
          <Input
            accessibilityLabel={FIELD_LABELS[field]}
            editable={!loading}
            keyboardType={field === 'phone' ? 'phone-pad' : 'default'}
            onChangeText={(value) => onAddressFieldChange(field, value)}
            style={[
              panelStyles.input,
              { borderColor: colors.border, color: colors.text },
            ]}
            value={addressDraft[field] ?? ''}
          />
        </View>
      ))}
      {showCountryField && onCountrySelect ? (
        <ShipmentFlowGiglCountryField
          country={addressDraft.country}
          countryCode={addressDraft.countryCode}
          countryUnconfirmed={countryUnconfirmed}
          disabled={loading}
          onSelect={(country) => {
            setKeepPostalFieldOpen(false);
            onCountrySelect(country);
          }}
        />
      ) : null}
      {showPostalCodeField ? (
        <View style={panelStyles.field}>
          <Text style={{ color: colors.text }}>Postal code</Text>
          <Input
            accessibilityLabel="Postal code"
            editable={!loading}
            keyboardType="default"
            onChangeText={(value) => onAddressFieldChange('postalCode', value)}
            style={[
              panelStyles.input,
              { borderColor: colors.border, color: colors.text },
            ]}
            value={addressDraft.postalCode ?? ''}
          />
        </View>
      ) : null}
      {missingFields.length > 0 ? (
        <ShipmentFlowActionButton
          disabled={loading}
          label={onEditAddress ? 'Save address and get quote' : 'Retry quote'}
          onPress={onRetryQuote}
        />
      ) : null}
    </>
  );
}

const panelStyles = StyleSheet.create({
  destinationRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  destination: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    minWidth: 0,
  },
  destinationText: { flex: 1, minWidth: 0 },
  editButton: {
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 'auto',
    minHeight: 44,
    minWidth: 44,
  },
  field: { gap: 6, marginBottom: 10 },
  input: {
    borderRadius: 10,
    borderWidth: 1,
    minHeight: 44,
    paddingHorizontal: 12,
  },
});
