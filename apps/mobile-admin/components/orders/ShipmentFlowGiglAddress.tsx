import Ionicons from '@react-native-vector-icons/ionicons';
import { useContext } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useTheme } from '@/hooks/useTheme';
import type {
  OrderGiglMissingField,
  OrderGiglReceiver,
  OrderGiglSelectedPlace,
} from '@/lib/order-gigl-shipping';
import { getOrderGiglReceiverPin } from '@/lib/order-gigl-shipping-state';
import { CheckoutRecoveryAddressInput } from './CheckoutRecoveryAddressInput';
import { ShipmentFlowActionButton } from './ShipmentFlowActionButton';
import { ShipmentFlowInputContext } from './ShipmentFlowInputContext';

interface Props {
  addressDraft: Partial<OrderGiglReceiver>;
  loading: boolean;
  missingFields: OrderGiglMissingField[];
  onAddressFieldChange: (field: OrderGiglMissingField, value: string) => void;
  onEditAddress?: () => void;
  onPlaceSelect: (place: OrderGiglSelectedPlace) => void;
  onRetryQuote: () => void;
  onUseSavedAddress?: () => void;
  selected: boolean;
  showsSavedAddressPreview?: boolean;
}

const FIELD_LABELS: Record<OrderGiglMissingField, string> = {
  address: 'Shipping address',
  city: 'Shipping city',
  state: 'Shipping state',
  phone: 'Recipient phone',
};

export function ShipmentFlowGiglAddress({
  addressDraft,
  loading,
  missingFields,
  onAddressFieldChange,
  onEditAddress,
  onPlaceSelect,
  onRetryQuote,
  onUseSavedAddress,
  selected,
  showsSavedAddressPreview,
}: Props) {
  const { colors } = useTheme();
  const Input = useContext(ShipmentFlowInputContext) ?? TextInput;
  const showPlacesSearch =
    missingFields.includes('address') &&
    Boolean(process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY);
  const hasPin = Boolean(getOrderGiglReceiverPin(addressDraft));
  const manualFields = missingFields.filter((field) => {
    if (field === 'address') return !showPlacesSearch;
    if (field === 'city' || field === 'state') return !hasPin;
    return true;
  });
  const address = addressDraft.address?.trim() ?? '';
  const city = addressDraft.city?.trim();
  const state = addressDraft.state?.trim();
  const addressParts = address
    .toLowerCase()
    .split(',')
    .map((part) => part.trim());
  const destination = [
    address,
    ...[city, state].filter(
      (part) => part && !addressParts.includes(part.toLowerCase())
    ),
  ]
    .filter(Boolean)
    .join(', ');
  const showSummary =
    (selected || showsSavedAddressPreview) &&
    missingFields.length === 0 &&
    address;
  const showEdit =
    (selected || showSummary) &&
    onEditAddress &&
    missingFields.length < Object.keys(FIELD_LABELS).length;
  // A numbered street mistakenly entered as the city needs merchant review.
  const misplacedAddress =
    missingFields.includes('address') &&
    !address &&
    city &&
    /^\d+[a-z]?\s+.+\b(?:street|road|avenue|close|lane|crescent|drive|way|blvd|boulevard|st|rd|ave)\b/.test(
      city.toLowerCase()
    )
      ? city
      : undefined;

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
              <Text
                accessibilityLabel={`Deliver to ${destination}`}
                ellipsizeMode="tail"
                numberOfLines={1}
                style={[panelStyles.destinationText, { color: colors.text }]}
              >
                {destination}
              </Text>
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
      {misplacedAddress ? (
        <ShipmentFlowActionButton
          disabled={loading}
          label="Use saved text as street address"
          onPress={() => {
            onEditAddress?.();
            onAddressFieldChange('address', misplacedAddress);
            if (state) onAddressFieldChange('state', state);
          }}
        />
      ) : null}
      {showPlacesSearch ? (
        <>
          <CheckoutRecoveryAddressInput
            accessibilityLabel="Search or enter shipping address"
            address={addressDraft.address ?? ''}
            disabled={loading}
            onSearchChange={(text) => onAddressFieldChange('address', text)}
            onSelect={(place) => {
              const latitude = Number.parseFloat(place.latitude);
              const longitude = Number.parseFloat(place.longitude);
              const hasPin =
                Number.isFinite(latitude) && Number.isFinite(longitude);
              onPlaceSelect({
                address: place.address,
                city: place.city,
                state: place.state,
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
