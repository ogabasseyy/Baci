import Ionicons from '@react-native-vector-icons/ionicons';
import { useRef, useState } from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';
import { CheckoutPaymentOverlays } from '@/components/checkout/CheckoutPaymentOverlays';
import { useCheckoutCryptoPayment } from '@/components/checkout/use-checkout-crypto-payment';
import { useColorScheme } from '@/components/useColorScheme';
import Colors, { BRAND } from '@/constants/Colors';
import { useMerchantPaymentSettings } from '@/hooks/useMerchantPaymentSettings';
import type { CustomerOrderStatusPalette } from '@/lib/customer-order-status';
import { formatNgnCurrency } from '@/lib/format-ngn-currency';
import { OrderError } from '@/services/orders';
import { useAuthStore } from '@/stores/auth-store';
import { useCartStore } from '@/stores/cart-store';
import { orderDetailsPaymentResumeCardStyles as styles } from './OrderDetailsPaymentResumeCard.styles';
import type { OrderDetails } from './OrderDetailsScreen.types';
import { fetchOrderRecord } from './order-details-data';
import {
  getOrderPaymentResumeInfo,
  type OrderPaymentResumeInfo,
  resumeOrderPayment,
} from './order-payment-resume';
import {
  type EvaluateWalletTransferHold,
  useOrderResumeWalletPolicy,
} from './use-order-resume-wallet-policy';

interface OrderDetailsPaymentResumeCardProps {
  order: OrderDetails;
  statusPalette: CustomerOrderStatusPalette;
  onOrderRefresh?: () => void;
}

function OrderDetailsPaymentResumeContent({
  evaluateWalletTransferHold,
  onOrderRefresh,
  order,
  resumeInfo,
  statusPalette,
}: OrderDetailsPaymentResumeCardProps & {
  evaluateWalletTransferHold?: EvaluateWalletTransferHold;
  resumeInfo: OrderPaymentResumeInfo | null;
}) {
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? 'light'];
  const user = useAuthStore((state) => state.user);
  const customer = useAuthStore((state) => state.customer);
  const clearCart = useCartStore((state) => state.clearCart);
  const [isProcessing, setIsProcessing] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [refreshedPayableAmount, setRefreshedPayableAmount] = useState<
    number | null
  >(null);
  const errorResetKey = `${order.id}|${order.payment_status}|${order.total}|${order.amount_paid ?? ''}|${order.wallet_amount_used ?? ''}`;
  const [prevErrorResetKey, setPrevErrorResetKey] = useState(errorResetKey);
  if (prevErrorResetKey !== errorResetKey) {
    setPrevErrorResetKey(errorResetKey);
    setResumeError(null);
    setRefreshedPayableAmount(null);
  }
  const isOrderInFlightRef = useRef(false);
  const activePayableAmount =
    refreshedPayableAmount ?? resumeInfo?.payableAmount ?? order.total;

  const crypto = useCheckoutCryptoPayment({
    isOrderInFlight: isOrderInFlightRef,
    setIsProcessing,
    total: activePayableAmount,
  });

  const hasActiveCryptoPayment = Boolean(crypto.cryptoPayment);
  if (!resumeInfo && !hasActiveCryptoPayment) {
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
      // Refresh authoritative balances before computing the resumed charge so
      // partial payments or settlements recorded while this screen stayed open
      // cannot cause overpayment or stale-amount instructions.
      let authoritativeOrder = order;
      if (customer?.id) {
        try {
          authoritativeOrder = await fetchOrderRecord(order.id, customer.id);
        } catch {
          throw new OrderError(
            'Could not verify the latest order balance. Please check your connection and try again.',
            'ORDER_REFRESH_FAILED'
          );
        }
      }

      const authoritativeResumeInfo =
        getOrderPaymentResumeInfo(authoritativeOrder);
      if (!authoritativeResumeInfo) {
        throw new OrderError(
          'This order is no longer awaiting payment. We have refreshed the latest status.',
          'ORDER_NOT_PAYABLE'
        );
      }

      if (authoritativeResumeInfo.payableAmount !== activePayableAmount) {
        setRefreshedPayableAmount(authoritativeResumeInfo.payableAmount);
        onOrderRefresh?.();
      }

      await resumeOrderPayment({
        order: authoritativeOrder,
        fallbackEmail: customer?.email ?? user?.email,
        fallbackName: fallbackName || null,
        fallbackPhone: customer?.phone ?? null,
        evaluateWalletTransferHold,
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

  const shouldRenderCryptoOverlays =
    resumeInfo?.method === 'juicyway' || hasActiveCryptoPayment;

  return (
    <>
      {resumeInfo ? (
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
                {`Amount due: ${formatNgnCurrency(activePayableAmount)}`}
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
      ) : null}

      {shouldRenderCryptoOverlays ? (
        <CheckoutPaymentOverlays
          clearCart={clearCart}
          colors={colors}
          crypto={crypto}
          isProcessing={isProcessing}
        />
      ) : null}
    </>
  );
}

function OrderDetailsBankTransferResumeCard(
  props: OrderDetailsPaymentResumeCardProps & {
    resumeInfo: OrderPaymentResumeInfo;
  }
) {
  const { data: paymentSettings } = useMerchantPaymentSettings();
  const evaluateWalletTransferHold = useOrderResumeWalletPolicy(
    paymentSettings,
    props.order.merchant_id
  );
  return (
    <OrderDetailsPaymentResumeContent
      {...props}
      evaluateWalletTransferHold={evaluateWalletTransferHold}
    />
  );
}

export function OrderDetailsPaymentResumeCard(
  props: OrderDetailsPaymentResumeCardProps
) {
  const resumeInfo = getOrderPaymentResumeInfo(props.order);
  const normalizedMethod =
    props.order.payment_method?.trim().toLowerCase() ?? '';

  if (resumeInfo?.method === 'bank_transfer') {
    return (
      <OrderDetailsBankTransferResumeCard {...props} resumeInfo={resumeInfo} />
    );
  }

  // Keep Juicyway content mounted across realtime paid transitions so an active
  // CheckoutCryptoPaymentModal can finish cart cleanup and /order-success handoff.
  if (!resumeInfo && normalizedMethod !== 'juicyway') {
    return null;
  }

  return (
    <OrderDetailsPaymentResumeContent {...props} resumeInfo={resumeInfo} />
  );
}
