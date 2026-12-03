import Ionicons, {
  type IoniconsIconName,
} from '@react-native-vector-icons/ionicons';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ThemeColors } from '@/constants/theme';
import { SPACING, TYPOGRAPHY } from '@/constants/theme';
import { styles } from './ShipmentFlowSheet.styles';

export interface ShipmentOptionDetail {
  text: string;
  tone?: 'muted' | 'warning';
}

interface ShipmentOptionCardProps {
  /**
   * A short brand badge (e.g. "GIG") shown in place of the icon and title.
   * The title still names the option for screen readers.
   */
  badge?: string;
  colors: ThemeColors;
  description: string;
  details?: ShipmentOptionDetail[];
  disabled?: boolean;
  footer?: ReactNode;
  icon: IoniconsIconName;
  onPress: () => void;
  price?: string;
  selected: boolean;
  title: string;
  trailingAction?: ReactNode;
}

export function ShipmentOptionCard({
  badge,
  colors,
  description,
  details = [],
  disabled = false,
  footer,
  icon,
  onPress,
  price,
  selected,
  title,
  trailingAction,
}: ShipmentOptionCardProps) {
  const accessibilityLabel = [
    title,
    description,
    price,
    ...details.map((detail) => detail.text),
  ]
    .filter(Boolean)
    .join('. ');

  return (
    <View
      style={[
        styles.optionCard,
        {
          backgroundColor: selected ? colors.primaryLight : colors.card,
          borderColor: selected ? colors.primary : colors.border,
        },
      ]}
    >
      <View style={cardStyles.header}>
        <Pressable
          accessibilityLabel={accessibilityLabel}
          accessibilityRole="radio"
          accessibilityState={{ disabled, checked: selected }}
          disabled={disabled}
          onPress={onPress}
          style={[cardStyles.optionRow, disabled && cardStyles.disabled]}
        >
          {badge ? null : (
            <View
              style={[
                styles.optionIconWrap,
                {
                  backgroundColor: selected
                    ? colors.primaryLight
                    : colors.backgroundLight,
                },
              ]}
            >
              <Ionicons
                color={selected ? colors.primary : colors.textSecondary}
                name={icon}
                size={18}
              />
            </View>
          )}
          <View style={styles.optionCopy}>
            {badge ? (
              <View
                style={[cardStyles.badge, { backgroundColor: colors.primary }]}
              >
                <Text
                  style={[
                    cardStyles.badgeText,
                    { color: colors.textOnPrimary },
                  ]}
                >
                  {badge}
                </Text>
              </View>
            ) : (
              <Text style={[styles.optionTitle, { color: colors.text }]}>
                {title}
              </Text>
            )}
            <Text
              style={[
                styles.optionDescription,
                { color: colors.textSecondary },
              ]}
            >
              {description}
            </Text>
            {details.map((detail) => (
              <Text
                key={detail.text}
                style={[
                  cardStyles.detail,
                  {
                    color:
                      detail.tone === 'warning'
                        ? colors.warning
                        : colors.textSecondary,
                  },
                ]}
              >
                {detail.text}
              </Text>
            ))}
          </View>
          {price ? (
            <Text style={[cardStyles.price, { color: colors.text }]}>
              {price}
            </Text>
          ) : null}
          <Ionicons
            color={selected ? colors.primary : colors.textMuted}
            name={selected ? 'radio-button-on' : 'radio-button-off'}
            size={20}
          />
        </Pressable>
        {trailingAction}
      </View>
      {footer ? (
        <View style={[cardStyles.footer, { borderColor: colors.border }]}>
          {footer}
        </View>
      ) : null}
    </View>
  );
}

const cardStyles = StyleSheet.create({
  disabled: { opacity: 0.5 },
  header: { alignItems: 'center', flexDirection: 'row' },
  optionRow: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: SPACING.sm,
    padding: SPACING.md,
  },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
  },
  badge: {
    alignSelf: 'flex-start',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  badgeText: {
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: '800',
    letterSpacing: 1,
  },
  detail: {
    fontSize: TYPOGRAPHY.size.sm,
  },
  price: {
    fontSize: TYPOGRAPHY.size.xl,
    fontVariant: ['tabular-nums'],
    fontWeight: '700',
    flexShrink: 1,
  },
});
