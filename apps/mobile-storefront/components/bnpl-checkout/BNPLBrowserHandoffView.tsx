import Ionicons from '@react-native-vector-icons/ionicons';
import { Stack } from 'expo-router';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type Colors from '@/constants/Colors';
import { BRAND, withAlpha } from '@/constants/Colors';
import { bnplStatusViewStyles as styles } from './BNPLCheckoutStatusView.styles';

type ThemeColors = typeof Colors.light;

interface BNPLBrowserHandoffViewProps {
  colors: ThemeColors;
  gatewayName: string;
  isCheckingStatus: boolean;
  notice: string | null;
  onBack: () => void;
  onCheckStatus: () => void;
  onReopenBrowser: () => void;
}

export function BNPLBrowserHandoffView({
  colors,
  gatewayName,
  isCheckingStatus,
  notice,
  onBack,
  onCheckStatus,
  onReopenBrowser,
}: BNPLBrowserHandoffViewProps) {
  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background }]}
      edges={['top']}
    >
      <Stack.Screen
        options={{
          title: gatewayName,
          headerShown: true,
          headerLeft: () => (
            <Pressable
              accessibilityLabel="Close checkout"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onBack}
            >
              <Ionicons name="close" size={24} color={colors.text} />
            </Pressable>
          ),
        }}
      />
      <View style={styles.statusContainer}>
        <View
          style={[
            styles.statusIcon,
            { backgroundColor: withAlpha(colors.primary, 0.125) },
          ]}
        >
          <Ionicons name="open-outline" size={40} color={colors.primary} />
        </View>
        <Text style={[styles.statusTitle, { color: colors.text }]}>
          Continue in Browser
        </Text>
        <Text style={[styles.statusMessage, { color: colors.textSecondary }]}>
          Complete your {gatewayName} checkout in your browser, then return here
          to confirm your order.
        </Text>
        {notice ? (
          <Text
            accessibilityRole="alert"
            style={[styles.noticeMessage, { color: colors.textSecondary }]}
          >
            {notice}
          </Text>
        ) : null}
        <View style={styles.errorActions}>
          <Pressable
            accessibilityLabel={
              isCheckingStatus
                ? 'Checking payment status'
                : 'Check payment status'
            }
            accessibilityRole="button"
            accessibilityState={{
              busy: isCheckingStatus,
              disabled: isCheckingStatus,
            }}
            disabled={isCheckingStatus}
            style={[
              styles.primaryButton,
              {
                backgroundColor: BRAND.primary,
                opacity: isCheckingStatus ? 0.75 : 1,
              },
            ]}
            onPress={onCheckStatus}
          >
            {isCheckingStatus ? (
              <ActivityIndicator color={BRAND.onPrimary} />
            ) : (
              <Text style={styles.primaryButtonText}>Check Payment Status</Text>
            )}
          </Pressable>
          <Pressable
            accessibilityLabel="Reopen checkout in browser"
            accessibilityRole="button"
            style={[styles.secondaryButton, { borderColor: colors.border }]}
            onPress={onReopenBrowser}
          >
            <Text style={[styles.secondaryButtonText, { color: colors.text }]}>
              Reopen Browser
            </Text>
          </Pressable>
          <Pressable
            accessibilityLabel="Go back"
            accessibilityRole="button"
            style={[styles.secondaryButton, { borderColor: colors.border }]}
            onPress={onBack}
          >
            <Text style={[styles.secondaryButtonText, { color: colors.text }]}>
              Go Back
            </Text>
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  );
}
