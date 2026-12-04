import type { PayOnDeliveryManagementState } from '@baci/shared/contracts';
import Ionicons from '@react-native-vector-icons/ionicons';
import { useEffect, useState } from 'react';
import { Pressable, Switch, Text, TextInput, View } from 'react-native';
import { useTheme } from '@/hooks/useTheme';
import { payOnDeliveryScreenStyles as styles } from './pay-on-delivery-screen.styles';
import { formatPodLiveSummary } from './pod-summary';

interface PayOnDeliveryControlsCardProps {
  state: PayOnDeliveryManagementState;
  enabled: boolean;
  minSubtotal: string;
  maxSubtotal: string;
  busy: boolean;
  onChangeMinSubtotal: (value: string) => void;
  onChangeMaxSubtotal: (value: string) => void;
  onToggleMaster: (next: boolean) => void;
  onSaveLimits: () => void;
}

export function PayOnDeliveryControlsCard({
  state,
  enabled,
  minSubtotal,
  maxSubtotal,
  busy,
  onChangeMinSubtotal,
  onChangeMaxSubtotal,
  onToggleMaster,
  onSaveLimits,
}: PayOnDeliveryControlsCardProps) {
  const { colors, shadows } = useTheme();
  const hasSavedLimits = Boolean(
    state.settings.minimumProductSubtotal ||
      state.settings.maximumProductSubtotal
  );
  const [limitsOpen, setLimitsOpen] = useState(hasSavedLimits);

  useEffect(() => {
    if (
      state.settings.minimumProductSubtotal ||
      state.settings.maximumProductSubtotal
    ) {
      setLimitsOpen(true);
    }
  }, [
    state.settings.minimumProductSubtotal,
    state.settings.maximumProductSubtotal,
  ]);

  const summary = formatPodLiveSummary(state);
  const showLimits = limitsOpen;
  const limitsDirty =
    minSubtotal.trim() !== (state.settings.minimumProductSubtotal ?? '') ||
    maxSubtotal.trim() !== (state.settings.maximumProductSubtotal ?? '');

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.border },
        shadows.sm,
      ]}
    >
      <View style={styles.rowBetween}>
        <View style={[styles.flex1, { gap: 4 }]}>
          <View style={styles.badgeRow}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              Pay on Delivery
            </Text>
            <View
              style={[
                styles.statusPill,
                {
                  backgroundColor: enabled
                    ? colors.successLight
                    : colors.background,
                },
              ]}
            >
              <Text
                style={{
                  color: enabled ? colors.success : colors.textSecondary,
                  fontSize: 11,
                  fontWeight: '700',
                }}
              >
                {summary.statusLabel}
              </Text>
            </View>
          </View>
          <Text
            style={{
              color: summary.needsEligibleProducts
                ? colors.warning
                : colors.textSecondary,
              fontSize: 13,
            }}
          >
            {summary.sentence}
          </Text>
        </View>
        <Switch
          accessibilityLabel="Enable Pay on Delivery"
          value={enabled}
          onValueChange={onToggleMaster}
          disabled={busy}
        />
      </View>

      <Pressable
        onPress={() => setLimitsOpen((prev) => !prev)}
        accessibilityRole="button"
        style={[styles.dividerRow, { borderTopColor: colors.border }]}
      >
        <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
          Order limits · {summary.limitsText}
        </Text>
        <Ionicons
          name={showLimits ? 'chevron-up' : 'chevron-down'}
          size={16}
          color={colors.textSecondary}
        />
      </Pressable>

      {showLimits && (
        <View style={{ gap: 10 }}>
          <View style={styles.inputRow}>
            <TextInput
              value={minSubtotal}
              onChangeText={onChangeMinSubtotal}
              keyboardType="decimal-pad"
              placeholder={`Min (${state.settings.currency})`}
              placeholderTextColor={colors.textSecondary}
              style={[
                styles.input,
                {
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                  color: colors.text,
                },
              ]}
            />
            <TextInput
              value={maxSubtotal}
              onChangeText={onChangeMaxSubtotal}
              keyboardType="decimal-pad"
              placeholder={`Max (${state.settings.currency})`}
              placeholderTextColor={colors.textSecondary}
              style={[
                styles.input,
                {
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                  color: colors.text,
                },
              ]}
            />
          </View>

          {limitsDirty && (
            <Pressable
              onPress={onSaveLimits}
              disabled={busy}
              style={({ pressed }) => [
                styles.primaryBtn,
                {
                  backgroundColor: colors.primary,
                  opacity: busy ? 0.6 : 1,
                  transform: [{ scale: pressed ? 0.97 : 1 }],
                },
              ]}
              accessibilityRole="button"
            >
              <Text style={{ color: colors.textOnPrimary, fontWeight: '700' }}>
                Save Limits
              </Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}
