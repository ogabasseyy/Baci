import Ionicons from '@react-native-vector-icons/ionicons';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { CheckoutPaymentOverlays } from '@/components/checkout/CheckoutPaymentOverlays';
import { useCheckoutCryptoPayment } from '@/components/checkout/use-checkout-crypto-payment';
import { useColorScheme } from '@/components/useColorScheme';
import Colors, { BRAND } from '@/constants/Colors';
import { useMerchantPaymentSettings } from '@/hooks/useMerchantPaymentSettings';
import type { CustomerOrderStatusPalette } from '@/lib/customer-order-status';
import { formatNgnCurrency } from '@/lib/format-ngn-currency';
import { OrderError } from '@/services/orders';
import { useAuthStore } from '@/stores/auth-store';
import type { OrderDetails } from './OrderDetailsScreen.types';
import {
  getOrderPaymentResumeInfo,
  resumeOrderPayment,
} from './order-payment-resume';

interface OrderDetailsPaymentResumeCardProps {
  order: OrderDetails;
  statusPalette: CustomerOrderStatusPalette;
  onOrderRefresh?: () => void;
}

const NOOP_CLEAR_CART = async () => undefined;

export function OrderDetailsPaymentResumeCard({
  order,
  statusPalette,
  onOrderRefresh,
}: OrderDetailsPaymentResumeCardProps) {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? 'light'];
  const user = useAuthStore((state) => state.user);
  const customer = useAuthStore((state) => state.customer);
  const { data: paymentSettings } = useMerchantPaymentSettings();
  const [isProcessing, setIsProcessing] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const errorResetKey = `${order.id}|${order.payment_status}`;
  const [prevErrorResetKey, setPrevErrorResetKey] = useState(errorResetKey);
  if (prevErrorResetKey !== errorResetKey) {
    setPrevErrorResetKey(errorResetKey);
    setResumeError(null);
  }
  const isOrderInFlightRef = useRef(false);

  const resumeInfo = getOrderPaymentResumeInfo(order);
  const crypto = useCheckoutCryptoPayment({
    isOrderInFlight: isOrderInFlightRef,
    setIsProcessing,
    total: resumeInfo?.payableAmount ?? order.total,
  });

  if (!resumeInfo) {
    return null;
  }

  const fallbackName = [customer?.first_name, customer?.last_name]
    .filter(Boolean)
    .join(' ')
    .trim();

  const handleResumePayment = async () => {
    if (isProcessing || isOrderInFlightRef.current) return;
    isOrderInFlightRef.current = true;
    setIsProcessing(true);
    setResumeError(null);
    try {
      await resumeOrderPayment({
        order,
        fallbackEmail: customer?.email ?? user?.email,
        fallbackName: fallbackName || null,
        fallbackPhone: customer?.phone ?? null,
        paymentSettings,
        isOrderInFlight: isOrderInFlightRef,
        setIsProcessing,
        setPendingCryptoOrder: crypto.setPendingOrder,
        setShowCryptoSelection: crypto.setShowCryptoSelection,
      });
    } catch (error) {
      const message =
        error instanceof Error && error.message
          ? error.message
          : 'Could not resume payment. Please try again.';
      setResumeError(message);
      setIsProcessing(false);
      isOrderInFlightRef.current = false;

      if (error instanceof OrderError && error.code === 'ORDER_NOT_PAYABLE') {
        onOrderRefresh?.();
      }
    }
  };

  return (
    <>
      <View
        style={[
          styles.card,
          {
            backgroundColor: colors.card,
            borderColor: statusPalette.border,
          },
        ]}
      >
        <View style={styles.headerRow}>
          <View
            style={[
              styles.iconWrap,
              { backgroundColor: statusPalette.surface },
            ]}
          >
            <Ionicons
              name="card-outline"
              size={20}
              color={statusPalette.accent}
            />
          </View>
          <View style={styles.headerCopy}>
            <Text style={[styles.title, { color: colors.text }]}>
              {resumeInfo.title}
            </Text>
            <Text style={[styles.amountDue, { color: statusPalette.accent }]}>
              {`Amount due: ${formatNgnCurrency(resumeInfo.payableAmount)}`}
            </Text>
          </View>
        </View>

        <Text style={[styles.description, { color: colors.textSecondary }]}>
          {resumeInfo.description}
        </Text>

        {resumeError ? (
          <View
            accessibilityRole="alert"
            style={[
              styles.errorBox,
              {
                backgroundColor: 'rgba(220, 38, 38, 0.08)',
                borderColor: 'rgba(220, 38, 38, 0.24)',
              },
            ]}
          >
            <Ionicons name="alert-circle-outline" size={16} color="#DC2626" />
            <Text style={styles.errorText}>{resumeError}</Text>
          </View>
        ) : null}

        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={resumeInfo.buttonLabel}
          accessibilityState={{ busy: isProcessing, disabled: isProcessing }}
          disabled={isProcessing}
          onPress={() => {
            void handleResumePayment();
          }}
          style={[
            styles.primaryButton,
            { backgroundColor: BRAND.primary },
            isProcessing && styles.primaryButtonDisabled,
          ]}
        >
          {isProcessing ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Ionicons name="lock-closed-outline" size={16} color="#FFFFFF" />
          )}
          <Text style={styles.primaryButtonText}>
            {isProcessing ? 'Opening payment...' : resumeInfo.buttonLabel}
          </Text>
        </TouchableOpacity>
      </View>

      {resumeInfo.method === 'juicyway' ? (
        <CheckoutPaymentOverlays
          clearCart={NOOP_CLEAR_CART}
          colors={colors}
          crypto={crypto}
          isProcessing={isProcessing}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: {
    flex: 1,
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
  },
  amountDue: {
    fontSize: 13,
    fontWeight: '600',
    marginTop: 2,
  },
  description: {
    fontSize: 13,
    lineHeight: 19,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
  },
  errorText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
    color: '#DC2626',
  },
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 10,
  },
  primaryButtonDisabled: {
    opacity: 0.7,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
