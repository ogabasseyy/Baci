import type { PayOnDeliveryRule } from '@baci/shared/contracts';
import { Pressable, Switch, Text, View } from 'react-native';
import { useTheme } from '@/hooks/useTheme';
import { payOnDeliveryScreenStyles as styles } from './pay-on-delivery-screen.styles';

const TARGET_LABELS: Record<PayOnDeliveryRule['targetType'], string> = {
  all: 'All products',
  brand: 'Brand',
  category: 'Category',
  product: 'Product',
};

function describeRuleEffect(rule: PayOnDeliveryRule): string {
  const isAllow = rule.effect === 'allow';
  const hasLimits = Boolean(
    rule.minimumProductSubtotal || rule.maximumProductSubtotal
  );
  if (rule.targetType === 'all') {
    if (!isAllow) {
      return 'Blocks other products unless allowed by a brand, category, or product rule.';
    }
    return hasLimits
      ? 'Allows all products within custom order limits unless excluded by a more specific rule.'
      : 'Allows all products unless excluded by a more specific rule.';
  }
  if (!isAllow) {
    if (rule.targetType === 'product') {
      return 'Blocks Pay on Delivery for this product.';
    }
    if (rule.targetType === 'brand') {
      return 'Blocks Pay on Delivery for this brand unless a product rule allows it.';
    }
    return 'Blocks Pay on Delivery for this category unless a brand or product rule allows it.';
  }
  const target = TARGET_LABELS[rule.targetType].toLowerCase();
  return hasLimits
    ? `Allows this ${target} with custom order limits.`
    : `Allows Pay on Delivery for this ${target}.`;
}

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
  const label =
    rule.targetType === 'all'
      ? 'All products'
      : rule.targetLabel || 'Unknown target';
  const isAllow = rule.effect === 'allow';

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.border },
        shadows.sm,
      ]}
    >
      <View style={styles.rowBetween}>
        <View style={[styles.flex1, { gap: 6 }]}>
          <View style={styles.badgeRow}>
            <View
              style={[
                styles.statusPill,
                {
                  backgroundColor: isAllow
                    ? colors.successLight
                    : colors.errorLight,
                },
              ]}
            >
              <Text
                style={{
                  color: isAllow ? colors.success : colors.notification,
                  fontSize: 11,
                  fontWeight: '700',
                }}
              >
                {isAllow ? 'Allow' : 'Exclude'}
              </Text>
            </View>
            {rule.targetType !== 'all' && (
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                {TARGET_LABELS[rule.targetType]}
              </Text>
            )}
          </View>
          <Text style={[styles.ruleTitle, { color: colors.text }]}>
            {label}
          </Text>
          <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
            {describeRuleEffect(rule)}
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
