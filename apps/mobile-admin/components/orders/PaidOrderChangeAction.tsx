import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { SPACING } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';

export function PaidOrderChangeAction({
  label,
  onPress,
  disabled,
  selected,
  variant = 'choice',
  detail,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  disabled: boolean;
  selected?: boolean;
  variant?: 'choice' | 'primary' | 'quiet' | 'result';
  detail?: string;
  accessibilityLabel?: string;
}) {
  const { colors } = useTheme();
  const [pressed, setPressed] = useState(false);
  const primary = variant === 'primary';
  const quiet = variant === 'quiet';
  const result = variant === 'result';
  const foreground = primary
    ? colors.textOnPrimary
    : quiet
      ? colors.primary
      : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={{
        minHeight: SPACING.touchTarget,
        justifyContent: 'center',
        borderWidth: quiet || primary || result ? 0 : 1,
        borderTopWidth: result ? 1 : undefined,
        borderColor: selected ? colors.primary : colors.border,
        borderRadius: result ? 0 : 12,
        backgroundColor: primary
          ? disabled
            ? colors.border
            : colors.primary
          : selected
            ? colors.primaryLight
            : quiet
              ? 'transparent'
              : colors.backgroundLight,
        paddingHorizontal: SPACING.md,
        paddingVertical: SPACING.sm,
        opacity: pressed ? 0.82 : disabled && !primary ? 0.65 : 1,
      }}
    >
      <View
        style={{ flexDirection: 'row', alignItems: 'center', gap: SPACING.sm }}
      >
        <View style={{ flex: 1, gap: SPACING.xs }}>
          <Text
            style={{
              color: disabled && primary ? colors.textSecondary : foreground,
              fontSize: 15,
              fontWeight: '600',
              textAlign: primary || quiet ? 'center' : 'left',
            }}
          >
            {label}
          </Text>
          {detail ? (
            <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
              {detail}
            </Text>
          ) : null}
        </View>
        {result ? (
          <View
            style={{
              width: 8,
              height: 8,
              borderTopWidth: 2,
              borderRightWidth: 2,
              borderColor: colors.textSecondary,
              transform: [{ rotate: '45deg' }],
              marginRight: 4,
            }}
          />
        ) : selected === undefined ? null : (
          <View
            style={{
              width: 18,
              height: 18,
              borderRadius: 9,
              borderWidth: selected ? 5 : 1,
              borderColor: selected ? colors.primary : colors.textSecondary,
            }}
          />
        )}
      </View>
    </Pressable>
  );
}
