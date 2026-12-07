import * as Clipboard from 'expo-clipboard';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import Colors, { BRAND } from '@/constants/Colors';
import {
  type ActiveMobileCrypto,
  executeMobilePayForMeSubmit,
} from './execute-mobile-pay-for-me-payment';
import { PayForMeOrderSummary } from './PayForMeOrderSummary';
import {
  PayForMePayerInputsAndTransfers,
  PayForMeScheduleAndMethods,
} from './PayForMePaymentCard';
import {
  formatPayForMeAmount,
  type MobilePayForMeMethod,
  type MobilePayForMeRequest,
  type MobilePayForMeSchedule,
  type MobilePayForMeVirtualAccount,
  resolveMobilePayForMeOptions,
} from './pay-for-me-api';
import {
  getInitialMobilePayForMeSelection,
  getPayForMeCtaLabel,
  reconcileMobilePayForMeSelection,
  shouldPollMobilePayForMe,
  shouldResetMobilePayForMePolling,
} from './pay-for-me-options';
import { payForMePayerStyles as styles } from './pay-for-me-payer.styles';
import { useMobilePayForMePolling } from './use-pay-for-me-polling';

type ThemeColors = (typeof Colors)['light'];

interface PayForMePayerViewProps {
  colors: ThemeColors;
  data: MobilePayForMeRequest;
  initialReference?: string | null;
  onRefresh: () => void;
}

export function PayForMePayerView({
  colors,
  data,
  initialReference = null,
  onRefresh,
}: PayForMePayerViewProps) {
  const [liveData, setLiveData] = useState(data);
  const [activeDva, setActiveDva] =
    useState<MobilePayForMeVirtualAccount | null>(data.virtual_account);
  const [activeCrypto, setActiveCrypto] = useState<ActiveMobileCrypto | null>(
    data.pending_crypto_payment ?? null
  );
  const [pollAfterCreditDirect, setPollAfterCreditDirect] = useState(false);
  const [verifyingReference, setVerifyingReference] = useState<string | null>(
    initialReference && !data.is_paid && !data.is_cancelled
      ? initialReference
      : null
  );
  const lastInitialRef = useRef<string | null>(initialReference);
  const [payerName, setPayerName] = useState(liveData.payer_name ?? '');
  const [payerEmail, setPayerEmail] = useState('');
  const [payerPhone, setPayerPhone] = useState('');
  const [copied, setCopied] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pollingPaused, setPollingPaused] = useState(false);
  const [pollCycle, setPollCycle] = useState(0);

  useEffect(() => {
    setLiveData(data);
    setActiveDva(data.virtual_account);
    setActiveCrypto(data.pending_crypto_payment ?? null);
    if (initialReference !== lastInitialRef.current) {
      lastInitialRef.current = initialReference;
      if (initialReference && !data.is_paid && !data.is_cancelled) {
        setVerifyingReference(initialReference);
      }
    }
  }, [data, initialReference]);

  const options = resolveMobilePayForMeOptions(liveData);
  const initialSelection = getInitialMobilePayForMeSelection(liveData, options);
  const [schedule, setSchedule] = useState<MobilePayForMeSchedule>(
    initialSelection.schedule
  );
  const [selectedMethod, setSelectedMethod] = useState<
    MobilePayForMeMethod | ''
  >(initialSelection.method);

  const amountText = formatPayForMeAmount(
    liveData.outstanding_balance,
    liveData.currency
  );
  const isActionable =
    !liveData.is_paid && !liveData.is_cancelled && !liveData.is_expired;
  const hasTransferInstructions = Boolean(activeDva || activeCrypto);
  const isVerifyingPayment = Boolean(verifyingReference);
  const isBnplPending = liveData.payment_status === 'bnpl_pending';

  const stopVerification = (msg: string) => {
    setVerifyingReference(null);
    setErrorMessage(msg);
  };

  useMobilePayForMePolling({
    token: liveData.token,
    merchantSlug: liveData.merchant.slug,
    enabled: shouldPollMobilePayForMe({
      data: liveData,
      isActionable,
      isVerifyingPayment,
      hasTransferInstructions,
      pollAfterCreditDirect,
    }),
    verifyingReference,
    dvaExpiresAt: activeDva?.expires_at ?? null,
    pollCycle,
    pollImmediately: Boolean(
      initialReference && verifyingReference === initialReference
    ),
    onUpdate: (next) => {
      setLiveData(next);
      setActiveDva(next.virtual_account);
      if ('pending_crypto_payment' in next) {
        setActiveCrypto(next.pending_crypto_payment ?? null);
      }
      if (shouldResetMobilePayForMePolling(next, verifyingReference)) {
        setVerifyingReference(null);
        setPollingPaused(false);
      }
      const reconciled = reconcileMobilePayForMeSelection(next, selectedMethod);
      if (reconciled) {
        setSchedule(reconciled.schedule);
        setSelectedMethod(reconciled.method);
      }
    },
    onVerificationFailed: stopVerification,
    onVerificationTimeout: stopVerification,
    onPollingPaused: setPollingPaused,
    onDvaExpired: () => {
      setActiveDva(null);
      setPollingPaused(false);
    },
  });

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
      /* ignore */
    }
  };

  const handleCheckStatus = () => {
    setPollingPaused(false);
    setPollCycle((c) => c + 1);
  };

  const handleContinue = async () => {
    setErrorMessage(null);
    if (!selectedMethod || hasTransferInstructions) return;
    setSubmitting(true);
    try {
      const outcome = await executeMobilePayForMeSubmit({
        data: liveData,
        selectedMethod,
        payerName,
        payerEmail,
        payerPhone,
        onRefresh,
      });
      if (outcome.kind === 'dva') setActiveDva(outcome.dva);
      else if (outcome.kind === 'crypto') setActiveCrypto(outcome.crypto);
      else if (outcome.kind === 'verifying')
        setVerifyingReference(outcome.reference);
      else if (
        outcome.kind === 'refreshed' &&
        selectedMethod === 'credit_direct'
      )
        setPollAfterCreditDirect(true);
      else if (outcome.kind === 'error') setErrorMessage(outcome.message);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Unable to start payment.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const ctaLabel = getPayForMeCtaLabel({
    selectedMethod,
    amountText,
    isVerifyingPayment,
    hasTransferInstructions,
  });
  const isDisabled =
    submitting ||
    !selectedMethod ||
    hasTransferInstructions ||
    isVerifyingPayment;

  return (
    <ScrollView
      contentContainerStyle={styles.container}
      showsVerticalScrollIndicator={false}
    >
      <PayForMeOrderSummary
        colors={colors}
        data={liveData}
        amountText={amountText}
        verifyingPayment={isVerifyingPayment || isBnplPending}
        errorMessage={errorMessage}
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
            pollingPaused={pollingPaused}
            onCopy={(v) => void handleCopy(v)}
            onCheckStatus={handleCheckStatus}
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
            disabled={isDisabled}
            onPress={() => void handleContinue()}
            style={[
              styles.ctaButton,
              { backgroundColor: BRAND.primary, opacity: isDisabled ? 0.6 : 1 },
            ]}
            testID="pfm-submit-button"
          >
            {submitting ? (
              <ActivityIndicator color={Colors.light.white} />
            ) : (
              <Text style={styles.ctaText}>{ctaLabel}</Text>
            )}
          </Pressable>
        </View>
      ) : null}
    </ScrollView>
  );
}
