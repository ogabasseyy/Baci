import { Pressable, Text, View } from 'react-native';
import type { ThemeColors } from '@/constants/theme';

interface Props {
  colors: ThemeColors;
  disabled: boolean;
  storageReadFailure: boolean;
  storageCleanupFailure: boolean;
  onReload: () => void;
}

export function PaidOrderChangeUnreadableNotice({
  colors,
  disabled,
  storageReadFailure,
  storageCleanupFailure,
  onReload,
}: Props) {
  return (
    <View>
      <Text style={{ color: colors.text }}>
        {storageReadFailure
          ? 'The saved confirmation could not be read from local storage. Retry reading it before continuing.'
          : storageCleanupFailure
            ? 'The confirmation result was received, but the saved request could not be cleared. Reload order status and retry cleanup before continuing.'
            : 'The saved confirmation is invalid. Reload the order status before starting another change.'}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onReload}
        style={{
          minHeight: 44,
          justifyContent: 'center',
          paddingHorizontal: 12,
        }}
      >
        <Text style={{ color: disabled ? colors.textMuted : colors.primary }}>
          {storageReadFailure
            ? 'Retry reading confirmation'
            : storageCleanupFailure
              ? 'Confirm order status and clear request'
              : 'Reload order status'}
        </Text>
      </Pressable>
    </View>
  );
}
