import Ionicons from '@react-native-vector-icons/ionicons';
import { Stack } from 'expo-router';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type Colors from '@/constants/Colors';
import { BRAND, withAlpha } from '@/constants/Colors';
import { bnplStatusViewStyles as styles } from './BNPLCheckoutStatusView.styles';

type ThemeColors = typeof Colors.light;

type InvalidCheckoutStatusProps = {
  colors: ThemeColors;
  message: string | null;
  onBack: () => void;
  variant: 'invalid';
};

type ErrorCheckoutStatusProps = {
  colors: ThemeColors;
  gatewayName: string;
  message: string | null;
  onBack: () => void;
  onOpenExternalBrowser?: () => void;
  onRetry: () => void;
  retryAccessibilityLabel?: string;
  retryLabel?: string;
  variant: 'error';
};

type SuccessCheckoutStatusProps = {
  colors: ThemeColors;
  gatewayName: string;
  variant: 'success';
};

type BNPLCheckoutStatusViewProps =
  | InvalidCheckoutStatusProps
  | ErrorCheckoutStatusProps
  | SuccessCheckoutStatusProps;

export function BNPLCheckoutStatusView(props: BNPLCheckoutStatusViewProps) {
  if (props.variant === 'invalid') {
    return (
      <SafeAreaView
        style={[styles.container, { backgroundColor: props.colors.background }]}
      >
        <Stack.Screen options={{ headerShown: false }} />
        <View style={styles.statusContainer}>
          <Ionicons name="alert-circle" size={64} color={BRAND.primary} />
          <Text
            style={[
              styles.statusTitle,
              styles.invalidTitle,
              { color: props.colors.text },
            ]}
          >
            Invalid Checkout
          </Text>
          {props.message ? (
            <Text
              style={[
                styles.statusMessage,
                { color: props.colors.textSecondary },
              ]}
            >
              {props.message}
            </Text>
          ) : null}
          <Pressable
            accessibilityHint="Navigate to the previous screen"
            accessibilityLabel="Go back"
            accessibilityRole="button"
            style={[
              styles.primaryButton,
              styles.invalidButton,
              { backgroundColor: BRAND.primary },
            ]}
            onPress={props.onBack}
          >
            <Text style={styles.primaryButtonText}>Go Back</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  if (props.variant === 'success') {
    return (
      <SafeAreaView
        style={[styles.container, { backgroundColor: props.colors.background }]}
      >
        <View
          accessible
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
          style={styles.statusContainer}
        >
          <View
            style={[
              styles.statusIcon,
              { backgroundColor: withAlpha(props.colors.success, 0.125) },
            ]}
          >
            <Ionicons
              accessibilityLabel="Payment successful"
              name="checkmark-circle"
              size={48}
              color={props.colors.success}
            />
          </View>
          <Text style={[styles.statusTitle, { color: props.colors.text }]}>
            Payment Successful!
          </Text>
          <Text
            style={[
              styles.statusMessage,
              { color: props.colors.textSecondary },
            ]}
          >
            Your {props.gatewayName} payment has been approved. Redirecting to
            order confirmation…
          </Text>
          <ActivityIndicator
            accessibilityLabel="Redirecting after payment success"
            size="small"
            color={props.colors.primary}
            style={styles.statusLoader}
          />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: props.colors.background }]}
    >
      <Stack.Screen
        options={{
          title: props.gatewayName,
          headerLeft: () => (
            <Pressable
              accessibilityLabel="Close payment error"
              accessibilityRole="button"
              onPress={props.onBack}
            >
              <Ionicons name="close" size={24} color={props.colors.text} />
            </Pressable>
          ),
        }}
      />
      <View
        accessible
        accessibilityLiveRegion="polite"
        accessibilityRole="alert"
        style={styles.statusContainer}
      >
        <View
          style={[
            styles.statusIcon,
            { backgroundColor: withAlpha(props.colors.error, 0.125) },
          ]}
        >
          <Ionicons name="alert-circle" size={48} color={props.colors.error} />
        </View>
        <Text style={[styles.statusTitle, { color: props.colors.text }]}>
          Payment Failed
        </Text>
        {props.message ? (
          <Text
            style={[
              styles.statusMessage,
              { color: props.colors.textSecondary },
            ]}
          >
            {props.message}
          </Text>
        ) : null}
        <View style={styles.errorActions}>
          <Pressable
            accessibilityLabel={
              props.retryAccessibilityLabel ?? 'Try payment again'
            }
            accessibilityRole="button"
            style={[styles.primaryButton, { backgroundColor: BRAND.primary }]}
            onPress={props.onRetry}
          >
            <Text style={styles.primaryButtonText}>
              {props.retryLabel ?? 'Try Again'}
            </Text>
          </Pressable>
          {props.onOpenExternalBrowser ? (
            <Pressable
              accessibilityLabel="Continue in browser"
              accessibilityRole="button"
              style={[
                styles.secondaryButton,
                { borderColor: props.colors.border },
              ]}
              onPress={props.onOpenExternalBrowser}
            >
              <Text
                style={[
                  styles.secondaryButtonText,
                  { color: props.colors.text },
                ]}
              >
                Continue in Browser
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityLabel="Go back"
            accessibilityRole="button"
            style={[
              styles.secondaryButton,
              { borderColor: props.colors.border },
            ]}
            onPress={props.onBack}
          >
            <Text
              style={[styles.secondaryButtonText, { color: props.colors.text }]}
            >
              Go Back
            </Text>
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  );
}
