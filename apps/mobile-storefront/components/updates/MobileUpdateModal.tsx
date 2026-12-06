import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useColorScheme } from '@/components/useColorScheme';
import Colors, { BRAND, palette, RADIUS, SPACING } from '@/constants/Colors';
import type { MobileUpdatePrompt } from './mobile-update-check';

interface MobileUpdateModalProps {
  isApplying?: boolean;
  onAccept: () => void;
  onDismiss: () => void;
  prompt: MobileUpdatePrompt | null;
  visible: boolean;
}

function getTitle(prompt: MobileUpdatePrompt) {
  switch (prompt.kind) {
    case 'native-required':
      return 'Update required';
    case 'native-recommended':
      return 'Update available';
    case 'ota-available':
      return 'Quick update ready';
  }
}

function getAcceptLabel(prompt: MobileUpdatePrompt, isApplying: boolean) {
  if (isApplying && prompt.kind === 'ota-available') {
    return 'Updating...';
  }
  return prompt.kind === 'ota-available' ? 'Update now' : 'Open store';
}

const ignoreRequiredModalCloseRequest = () => {
  // No-op: required updates must not be dismissible via the Android back button.
};

export function MobileUpdateModal({
  isApplying = false,
  onAccept,
  onDismiss,
  prompt,
  visible,
}: MobileUpdateModalProps) {
  const colorScheme = useColorScheme() ?? 'light';
  const colors = Colors[colorScheme];

  if (!visible || !prompt) return null;

  const isRequired = prompt.kind === 'native-required';
  const acceptLabel = getAcceptLabel(prompt, isApplying);

  return (
    <Modal
      animationType="fade"
      transparent
      visible={visible}
      statusBarTranslucent
      onRequestClose={
        isRequired || isApplying ? ignoreRequiredModalCloseRequest : onDismiss
      }
    >
      <View style={styles.overlay}>
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.card,
              borderColor:
                colorScheme === 'dark' ? palette.gray[700] : palette.gray[200],
            },
          ]}
        >
          <Text style={[styles.title, { color: colors.foreground }]}>
            {getTitle(prompt)}
          </Text>
          <Text style={[styles.message, { color: colors.textSecondary }]}>
            {prompt.message}
          </Text>
          <Pressable
            accessibilityLabel={acceptLabel}
            accessibilityRole="button"
            accessibilityState={{ busy: isApplying, disabled: isApplying }}
            disabled={isApplying}
            onPress={onAccept}
            style={[
              styles.primaryButton,
              isApplying ? styles.primaryButtonDisabled : null,
            ]}
          >
            <View style={styles.primaryButtonContent}>
              {isApplying ? (
                <ActivityIndicator color={palette.black} size="small" />
              ) : null}
              <Text style={styles.primaryButtonText}>{acceptLabel}</Text>
            </View>
          </Pressable>
          {isRequired ? null : (
            <Pressable
              accessibilityLabel="Later"
              accessibilityRole="button"
              accessibilityState={{ disabled: isApplying }}
              disabled={isApplying}
              onPress={onDismiss}
              style={styles.secondaryButton}
            >
              <Text
                style={[
                  styles.secondaryButtonText,
                  { color: colors.textSecondary },
                ]}
              >
                Later
              </Text>
            </Pressable>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: RADIUS['2xl'],
    borderWidth: 1,
    gap: SPACING.md,
    maxWidth: 360,
    padding: SPACING.lg,
    width: '88%',
  },
  message: {
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
  },
  overlay: {
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.58)',
    flex: 1,
    justifyContent: 'center',
    padding: SPACING.lg,
  },
  primaryButton: {
    alignItems: 'center',
    backgroundColor: BRAND.secondary,
    borderRadius: RADIUS.xl,
    minHeight: 52,
    justifyContent: 'center',
    paddingHorizontal: SPACING.lg,
  },
  primaryButtonContent: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: SPACING.sm,
    justifyContent: 'center',
  },
  primaryButtonDisabled: {
    opacity: 0.72,
  },
  primaryButtonText: {
    color: palette.black,
    fontSize: 16,
    fontWeight: '800',
  },
  secondaryButton: {
    alignItems: 'center',
    minHeight: 44,
    justifyContent: 'center',
  },
  secondaryButtonText: {
    fontSize: 15,
    fontWeight: '700',
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    textAlign: 'center',
  },
});
