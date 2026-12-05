import Ionicons from '@react-native-vector-icons/ionicons';
import { useContext } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { KeyboardSheetInputContext } from '@/components/ui/KeyboardSheetInputContext';
import SafeImage from '@/components/ui/SafeImage';
import { useTheme } from '@/hooks/useTheme';
import { normalizeFulfillmentIdentifier } from '@/lib/order-fulfillment-identifiers';
import type { ShipmentFulfillmentDetails } from '@/lib/order-shipment';
import { withTwentyPercentAlpha } from '@/utils/colors/withTwentyPercentAlpha';
import { ShipmentField } from './ShipmentField';
import { identifierStyles } from './ShipmentFlowIdentifier.styles';
import { ShipmentInfoCard } from './ShipmentInfoCard';

interface ShipmentFlowDetailsStepProps {
  fulfillmentDetails: ShipmentFulfillmentDetails;
  fulfillmentItemIndex: number;
  hasExistingFulfillment: boolean;
  isSubmitting: boolean;
  onKeyboardSubmit?: () => void;
  onFulfillmentDetailsChange: (
    field: 'imei' | 'serialNumber',
    value: string
  ) => void;
  onScanIdentifier: (field: 'imei' | 'serialNumber') => void;
}

export function ShipmentFlowDetailsStep({
  fulfillmentDetails,
  fulfillmentItemIndex,
  hasExistingFulfillment,
  isSubmitting,
  onKeyboardSubmit: submitDetails,
  onFulfillmentDetailsChange,
  onScanIdentifier,
}: ShipmentFlowDetailsStepProps) {
  const { colors } = useTheme();
  const sheetInput = useContext(KeyboardSheetInputContext);
  const Input = sheetInput ?? TextInput;
  const onKeyboardSubmit = sheetInput ? submitDetails : undefined;
  const activeItem = fulfillmentDetails.items[fulfillmentItemIndex];
  const imei = activeItem?.imei ?? fulfillmentDetails.imei;
  const serialNumber =
    activeItem?.serialNumber ?? fulfillmentDetails.serialNumber;
  const totalItems = fulfillmentDetails.items.length;
  const activeItemLabel = activeItem
    ? `${activeItem.productName}${
        activeItem.unitCount > 1
          ? ` (${activeItem.unitIndex + 1} of ${activeItem.unitCount})`
          : ''
      }`
    : null;

  return (
    <>
      <ShipmentInfoCard
        colors={colors}
        icon="barcode-outline"
        subtitle={
          activeItemLabel
            ? `${hasExistingFulfillment ? 'Review' : 'Enter'} identifier ${
                fulfillmentItemIndex + 1
              } of ${totalItems}: ${activeItemLabel}.`
            : hasExistingFulfillment
              ? 'Review the device IMEI or serial number before this order is marked shipped.'
              : 'Enter the device IMEI or serial number before this order is marked shipped.'
        }
        title={
          activeItemLabel
            ? 'Identifier required for this item.'
            : 'IMEI or Serial Number is required for this order.'
        }
      />

      {activeItemLabel ? (
        <View
          style={[
            identifierStyles.fulfillmentItemBanner,
            { backgroundColor: colors.backgroundLight },
          ]}
        >
          {activeItem?.imageUrl ? (
            <SafeImage
              accessibilityLabel={`${activeItem.productName} photo`}
              contentFit="contain"
              source={{ uri: activeItem.imageUrl }}
              style={identifierStyles.fulfillmentItemImage}
            />
          ) : null}
          <View style={identifierStyles.fulfillmentItemCopy}>
            <Text
              style={[
                identifierStyles.fulfillmentItemLabel,
                { color: colors.text },
              ]}
            >
              {activeItemLabel}
            </Text>
            <Text
              style={[
                identifierStyles.fulfillmentItemCount,
                { color: colors.textSecondary },
              ]}
            >
              Item {fulfillmentItemIndex + 1} of {totalItems}
            </Text>
          </View>
        </View>
      ) : null}

      <ShipmentField
        colors={colors}
        label="IMEI Number"
        value={imei}
        withInnerPadding={false}
      >
        <View style={identifierStyles.inputRow}>
          <Input
            editable={!isSubmitting}
            keyboardType={onKeyboardSubmit ? 'number-pad' : 'numeric'}
            maxLength={15}
            onChangeText={(value) =>
              onFulfillmentDetailsChange(
                'imei',
                normalizeFulfillmentIdentifier('imei', value)
              )
            }
            placeholder="e.g. 353456789012345"
            placeholderTextColor={colors.textSecondary}
            onSubmitEditing={onKeyboardSubmit}
            returnKeyType={onKeyboardSubmit ? 'default' : 'done'}
            style={[identifierStyles.input, { color: colors.text }]}
            value={imei}
          />
          <Pressable
            accessibilityLabel="Scan IMEI"
            accessibilityRole="button"
            disabled={isSubmitting}
            onPress={() => onScanIdentifier('imei')}
            style={[
              identifierStyles.scanButton,
              {
                backgroundColor: withTwentyPercentAlpha(colors.primary),
                borderColor: colors.primary,
              },
            ]}
          >
            <Ionicons color={colors.primary} name="barcode-outline" size={20} />
            <Text
              style={[
                identifierStyles.scanButtonText,
                { color: colors.primary },
              ]}
            >
              Scan
            </Text>
          </Pressable>
        </View>
      </ShipmentField>

      <ShipmentField
        colors={colors}
        label="Serial Number"
        value={serialNumber}
        withInnerPadding={false}
      >
        <View style={identifierStyles.inputRow}>
          <Input
            autoCapitalize="characters"
            autoCorrect={false}
            editable={!isSubmitting}
            onChangeText={(value) =>
              onFulfillmentDetailsChange(
                'serialNumber',
                normalizeFulfillmentIdentifier('serialNumber', value)
              )
            }
            placeholder="e.g. C02ZK0ABC123"
            placeholderTextColor={colors.textSecondary}
            onSubmitEditing={onKeyboardSubmit}
            returnKeyType="done"
            style={[identifierStyles.input, { color: colors.text }]}
            value={serialNumber}
          />
          <Pressable
            accessibilityLabel="Scan serial number"
            accessibilityRole="button"
            disabled={isSubmitting}
            onPress={() => onScanIdentifier('serialNumber')}
            style={[
              identifierStyles.scanButton,
              {
                backgroundColor: withTwentyPercentAlpha(colors.primary),
                borderColor: colors.primary,
              },
            ]}
          >
            <Ionicons color={colors.primary} name="barcode-outline" size={20} />
            <Text
              style={[
                identifierStyles.scanButtonText,
                { color: colors.primary },
              ]}
            >
              Scan
            </Text>
          </Pressable>
        </View>
      </ShipmentField>
    </>
  );
}
