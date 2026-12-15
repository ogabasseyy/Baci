import Ionicons from '@react-native-vector-icons/ionicons';
import type { ComponentProps } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { BRAND } from '@/constants/Colors';
import { INSURANCE_COLORS, styles } from './OrderDetailsInsuranceCard.styles';
import type { OrderDetailsInsuranceCardColors } from './OrderDetailsInsuranceCard.types';

type IoniconsName = ComponentProps<typeof Ionicons>['name'];

export function InsuranceCardHeader({
  colors,
  iconColor,
  iconName,
}: {
  colors: OrderDetailsInsuranceCardColors;
  iconColor: string;
  iconName: IoniconsName;
}) {
  return (
    <View style={styles.insuranceHeader}>
      <Ionicons name={iconName} size={20} color={iconColor} />
      <Text
        accessibilityRole="header"
        style={[
          styles.sectionTitle,
          { color: colors.text, marginBottom: 0, marginLeft: 8 },
        ]}
      >
        Ogabassey Assurance
      </Text>
    </View>
  );
}

export function InsuranceValueRow({
  colors,
  label,
  value,
}: {
  colors: OrderDetailsInsuranceCardColors;
  label: string;
  value: string;
}) {
  return (
    <View style={styles.insuranceRow}>
      <Text style={[styles.insuranceLabel, { color: colors.textSecondary }]}>
        {label}
      </Text>
      <Text style={[styles.insuranceValue, { color: colors.text }]}>
        {value}
      </Text>
    </View>
  );
}

/** Claim status row — renders nothing for a blank/placeholder claim label. */
export function InsuranceClaimRow({
  colors,
  claimLabel,
}: {
  colors: OrderDetailsInsuranceCardColors;
  claimLabel: string;
}) {
  if (!claimLabel) return null;
  return (
    <View style={styles.insuranceRow}>
      <Text style={[styles.insuranceLabel, { color: colors.textSecondary }]}>
        Claim
      </Text>
      <Text
        style={[
          styles.insuranceValue,
          { color: colors.text, textTransform: 'capitalize' },
        ]}
      >
        {claimLabel}
      </Text>
    </View>
  );
}

export function OptionBActivationCard({
  colors,
  isDelivered,
  onActivateProtection,
}: {
  colors: OrderDetailsInsuranceCardColors;
  isDelivered: boolean;
  onActivateProtection?: () => void;
}) {
  return (
    <View style={[styles.card, { backgroundColor: colors.card }]}>
      <InsuranceCardHeader
        colors={colors}
        iconColor={
          isDelivered && onActivateProtection
            ? INSURANCE_COLORS.active.foreground
            : colors.textSecondary
        }
        iconName={
          isDelivered && onActivateProtection
            ? 'shield-checkmark-outline'
            : 'shield-outline'
        }
      />
      <Text
        style={[
          styles.insuranceProvider,
          { color: colors.textSecondary, marginTop: 12 },
        ]}
      >
        {isDelivered && onActivateProtection
          ? 'Your order has been delivered. Activate protection now to unlock pre-loss verification & in-app claims.'
          : isDelivered
            ? 'Your Ogabassey Assurance policy is being processed…'
            : 'Protection activates right after your order is delivered.'}
      </Text>
      {isDelivered && onActivateProtection && (
        <TouchableOpacity
          style={[
            styles.fileClaimButton,
            { backgroundColor: BRAND.primary, marginTop: 12 },
          ]}
          onPress={onActivateProtection}
          accessibilityRole="button"
          accessibilityLabel="Activate protection for this order"
        >
          <Ionicons
            name="shield-checkmark-outline"
            size={18}
            color={INSURANCE_COLORS.cta.foreground}
          />
          <Text
            style={[
              styles.trackButtonText,
              { color: INSURANCE_COLORS.cta.foreground },
            ]}
          >
            Activate Protection
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
}
