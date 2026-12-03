import Ionicons, {
  type IoniconsIconName,
} from '@react-native-vector-icons/ionicons';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { RADIUS, SPACING, type ThemeColors } from '@/constants/theme';

interface Props {
  label: string;
  icon: IoniconsIconName;
  colors: ThemeColors;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
  expanded?: boolean;
}

export function PaidOrderPaymentMethodOption({
  label,
  icon,
  colors,
  selected,
  disabled,
  onPress,
  expanded,
}: Props) {
  const [pressed, setPressed] = useState(false);
  const isTrigger = expanded !== undefined;
  const tint =
    selected && !isTrigger
      ? colors.primary
      : disabled
        ? colors.textSecondary
        : colors.text;
  return (
    <View
      style={{
        borderRadius: isTrigger ? RADIUS.md : 0,
        borderWidth: isTrigger ? 1 : 0,
        borderColor: expanded ? colors.primary : colors.border,
        backgroundColor:
          selected && !isTrigger ? colors.primaryLight : colors.card,
        opacity: pressed ? 0.78 : disabled ? 0.62 : 1,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isTrigger ? 'Payment method' : label}
        accessibilityValue={isTrigger ? { text: label } : undefined}
        accessibilityState={
          isTrigger ? { expanded, disabled } : { selected, disabled }
        }
        disabled={disabled}
        onPress={onPress}
        onPressIn={() => setPressed(true)}
        onPressOut={() => setPressed(false)}
        style={{
          minHeight: SPACING.touchTarget,
          paddingHorizontal: SPACING.md,
          paddingVertical: SPACING.sm,
          flexDirection: 'row',
          alignItems: 'center',
          gap: SPACING.sm,
        }}
      >
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Ionicons name={icon} size={18} color={tint} />
        </View>
        <Text
          style={{
            color: tint,
            fontSize: 13,
            fontWeight: '600',
            flex: 1,
          }}
        >
          {label}
        </Text>
        {(isTrigger || selected) && (
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <Ionicons
              name={
                isTrigger
                  ? expanded
                    ? 'chevron-up'
                    : 'chevron-down'
                  : 'checkmark'
              }
              size={18}
              color={colors.primary}
            />
          </View>
        )}
      </Pressable>
    </View>
  );
}
