import { buildPayForMeUrl } from '@baci/shared/lib';
import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { resolveMobileStorefrontOrigin } from '@/components/orders/OrderSuccessPayForMeCard';
import Colors, { BRAND } from '@/constants/Colors';
import { formatPrice } from '@/stores/cart-store';
import { PayForMeOrderSummary } from './PayForMeOrderSummary';
import {
  PayForMePayerInputsAndTransfers,
  PayForMeScheduleAndMethods,
} from './PayForMePaymentCard';
import {
  initializeMobilePayForMePayment,
  type MobilePayForMeMethod,
  type MobilePayForMeRequest,
  type MobilePayForMeSchedule,
  type MobilePayForMeVirtualAccount,
  resolveMobilePayForMeOptions,
} from './pay-for-me-api';
import { payForMePayerStyles as styles } from './pay-for-me-payer.styles';

type ThemeColors = (typeof Colors)['light'];

interface PayForMePayerViewProps {
  colors: ThemeColors;
  data: MobilePayForMeRequest;
  onRefresh: () => void;
}

export function PayForMePayerView({
  colors,
  data,
  onRefresh,
}: PayForMePayerViewProps) {
  const options = resolveMobilePayForMeOptions(data);
  const [schedule, setSchedule] = useState<MobilePayForMeSchedule>(
    options.fullMethods.length > 0 ? 'full' : 'installments'
  );
  const [selectedMethod, setSelectedMethod] = useState<
    MobilePayForMeMethod | ''
  >(options.fullMethods[0] ?? options.installmentMethods[0] ?? '');
  const [payerName, setPayerName] = useState(data.payer_name ?? '');
  const [payerEmail, setPayerEmail] = useState('');
  const [payerPhone, setPayerPhone] = useState('');
  const [activeDva, setActiveDva] =
    useState<MobilePayForMeVirtualAccount | null>(data.virtual_account);
  const [activeCrypto, setActiveCrypto] = useState<{
    address: string;
    chain: string;
    currency: string;
    crypto_amount: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const amountText = formatPrice(data.outstanding_balance);
  const isActionable = !data.is_paid && !data.is_cancelled && !data.is_expired;

  const handleSelectSchedule = (next: MobilePayForMeSchedule) => {
    setSchedule(next);
    setErrorMessage(null);
    setSelectedMethod(
      next === 'full'
        ? (options.fullMethods[0] ?? '')
        : (options.installmentMethods[0] ?? '')
    );
  };

  const handleCopy = async (value: string) => {
    try {
      await Clipboard.setStringAsync(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard unavailable.
    }
  };

  const handleContinue = async () => {
    setErrorMessage(null);
    if (!selectedMethod) return;

    if (selectedMethod === 'oxygen' || selectedMethod === 'credit_direct') {
      const url = buildPayForMeUrl({
        token: data.token,
        origin: resolveMobileStorefrontOrigin(),
      });
      await WebBrowser.openBrowserAsync(url);
      onRefresh();
      return;
    }

    if (!payerName.trim() || !payerEmail.trim() || !payerPhone.trim()) {
      setErrorMessage(
        'Enter your name, email address, and phone number for your payment receipt.'
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await initializeMobilePayForMePayment({
        token: data.token,
        merchantSlug: data.merchant.slug,
        payerName: payerName.trim(),
        payerEmail: payerEmail.trim(),
        payerPhone: payerPhone.trim(),
        method: selectedMethod,
      });
      if (res.dva) {
        setActiveDva(res.dva);
        return;
      }
      if (res.crypto_payment) {
        setActiveCrypto(res.crypto_payment);
        return;
      }
      const redirectUrl = res.authorization_url || res.checkout_url;
      if (!redirectUrl) {
        throw new Error('Payment provider did not return a checkout link.');
      }
      await WebBrowser.openBrowserAsync(redirectUrl);
      onRefresh();
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Unable to start payment.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const ctaText =
    selectedMethod === 'oxygen'
      ? 'Continue with Oxygen'
      : selectedMethod === 'credit_direct'
        ? 'Continue with Credit Direct'
        : selectedMethod === 'bank_transfer'
          ? 'Get Bank Transfer Account'
          : `Pay ${amountText} Now`;

  return (
    <ScrollView
      contentContainerStyle={styles.container}
      showsVerticalScrollIndicator={false}
    >
      <PayForMeOrderSummary
        colors={colors}
        data={data}
        amountText={amountText}
      />

      {isActionable ? (
        <View
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.sectionTitle, { color: colors.text }]}>
            Choose How to Pay
          </Text>
          <PayForMeScheduleAndMethods
            colors={colors}
            schedule={schedule}
            selectedMethod={selectedMethod}
            fullMethods={options.fullMethods}
            installmentMethods={options.installmentMethods}
            oxygenBlockedReason={options.oxygenBlockedReason}
            onSelectSchedule={handleSelectSchedule}
            onSelectMethod={setSelectedMethod}
          />
          <PayForMePayerInputsAndTransfers
            colors={colors}
            showPayerInputs={schedule === 'full'}
            payerName={payerName}
            payerEmail={payerEmail}
            payerPhone={payerPhone}
            onChangeName={setPayerName}
            onChangeEmail={setPayerEmail}
            onChangePhone={setPayerPhone}
            activeDva={activeDva}
            activeCrypto={activeCrypto}
            amountText={amountText}
            copied={copied}
            onCopy={(v) => void handleCopy(v)}
          />
          {errorMessage ? (
            <Text
              accessibilityRole="alert"
              style={{ color: colors.error, fontSize: 13 }}
            >
              {errorMessage}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            disabled={submitting || !selectedMethod}
            onPress={() => void handleContinue()}
            style={[
              styles.ctaButton,
              {
                backgroundColor: BRAND.primary,
                opacity: submitting || !selectedMethod ? 0.6 : 1,
              },
            ]}
            testID="pfm-submit-button"
          >
            {submitting ? (
              <ActivityIndicator color={Colors.light.white} />
            ) : (
              <Text style={styles.ctaText}>{ctaText}</Text>
            )}
          </Pressable>
        </View>
      ) : null}
    </ScrollView>
  );
}
