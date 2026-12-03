import type { PayOnDeliveryRule } from '@baci/shared/contracts';
import { Pressable, Switch, Text, View } from 'react-native';
import { useTheme } from '@/hooks/useTheme';
import { payOnDeliveryScreenStyles as styles } from './pay-on-delivery-screen.styles';

export function PayOnDeliveryRuleCard({
  rule,
  busy,
  onToggleActive,
  onEdit,
  onDelete,
}: {
  rule: PayOnDeliveryRule;
  busy: boolean;
  onToggleActive: (rule: PayOnDeliveryRule, nextActive: boolean) => void;
  onEdit: (rule: PayOnDeliveryRule) => void;
  onDelete: (rule: PayOnDeliveryRule) => void;
}) {
  const { colors, shadows } = useTheme();
  const label = rule.targetLabel || 'All products';

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.border },
        shadows.sm,
      ]}
    >
      <View style={styles.rowBetween}>
        <View style={styles.flex1}>
          <Text style={[styles.ruleTitle, { color: colors.text }]}>
            {rule.effect === 'allow' ? 'ALLOW' : 'DENY'} ·{' '}
            {rule.targetType.toUpperCase()} · {label}
          </Text>
          {!rule.isTargetValid && (
            <Text style={{ color: colors.warning, fontSize: 12 }}>
              Target is inactive or archived
            </Text>
          )}
        </View>
        <Switch
          accessibilityLabel={`Toggle ${label} rule`}
          value={rule.active}
          disabled={busy || (!rule.active && !rule.isTargetValid)}
          onValueChange={(nextActive) => onToggleActive(rule, nextActive)}
        />
      </View>
      <View style={styles.ruleActions}>
        <Pressable
          onPress={() => onEdit(rule)}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={`Edit ${label} rule`}
        >
          <Text style={{ color: colors.primary, fontWeight: '600' }}>Edit</Text>
        </Pressable>
        <Pressable
          onPress={() => onDelete(rule)}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={`Delete ${label} rule`}
        >
          <Text style={{ color: colors.notification, fontWeight: '600' }}>
            Delete
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
