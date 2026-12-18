import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { ThemeColors } from '@/constants/theme';

interface Props {
  colors: ThemeColors;
  disabled: boolean;
  storageReadFailure: boolean;
  storageCleanupFailure: boolean;
  onReload: () => Promise<boolean>;
}

export function PaidOrderChangeUnreadableNotice({
  colors,
  disabled,
  storageReadFailure,
  storageCleanupFailure,
  onReload,
}: Props) {
  const [completionMessage, setCompletionMessage] = useState('');

  async function reloadOrderStatus() {
    setCompletionMessage('');
    if (await onReload()) {
      setCompletionMessage(
        recoveryMessage(storageReadFailure, storageCleanupFailure)
      );
    }
  }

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
        onPress={() => void reloadOrderStatus()}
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
      {completionMessage ? (
        <Text style={{ color: colors.text }}>{completionMessage}</Text>
      ) : null}
    </View>
  );
}

function recoveryMessage(
  storageReadFailure: boolean,
  storageCleanupFailure: boolean
): string {
  if (storageReadFailure) {
    return 'Saved confirmation recovered. Check its status or retry the same request.';
  }
  if (storageCleanupFailure) {
    return 'Order status reloaded and saved request cleared.';
  }
  return 'Order status reloaded. Close and reopen Change items to continue.';
}
