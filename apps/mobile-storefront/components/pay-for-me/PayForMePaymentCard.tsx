import { Pressable, Text, TextInput, View } from 'react-native';
import type Colors from '@/constants/Colors';
import { BRAND } from '@/constants/Colors';
import type {
  MobilePayForMeMethod,
  MobilePayForMeSchedule,
  MobilePayForMeVirtualAccount,
} from './pay-for-me-api';
import { payForMePayerStyles as styles } from './pay-for-me-payer.styles';

type ThemeColors = (typeof Colors)['light'];

const METHOD_LABELS: Record<
  MobilePayForMeMethod,
  { title: string; subtitle: string }
> = {
  paystack: {
    title: 'Pay with Card',
    subtitle: 'Visa, Mastercard, Verve, Apple Pay & Google Pay',
  },
  bank_transfer: {
    title: 'Pay with Bank Transfer',
    subtitle: 'Dedicated virtual account · Automatic confirmation',
  },
  korapay: { title: 'Korapay', subtitle: 'Cards & international payments' },
  juicyway: {
    title: 'Pay with Crypto',
    subtitle: 'USDT stablecoin transfer (TRX)',
  },
  oxygen: {
    title: 'Oxygen',
    subtitle: 'Flexible monthly installments · Continue securely',
  },
  credit_direct: {
    title: 'Credit Direct',
    subtitle: 'Salary Earners & Business Owners · Instant approval',
  },
};

export function PayForMeScheduleAndMethods({
  colors,
  schedule,
  selectedMethod,
  fullMethods,
  installmentMethods,
  oxygenBlockedReason,
  onSelectSchedule,
  onSelectMethod,
}: {
  colors: ThemeColors;
  schedule: MobilePayForMeSchedule;
  selectedMethod: MobilePayForMeMethod | '';
  fullMethods: MobilePayForMeMethod[];
  installmentMethods: MobilePayForMeMethod[];
  oxygenBlockedReason: string | null;
  onSelectSchedule: (next: MobilePayForMeSchedule) => void;
  onSelectMethod: (next: MobilePayForMeMethod) => void;
}) {
  const visibleMethods = schedule === 'full' ? fullMethods : installmentMethods;

  return (
    <>
      <View style={styles.scheduleRow} accessibilityRole="radiogroup">
        {fullMethods.length > 0 ? (
          <Pressable
            accessibilityRole="radio"
            accessibilityState={{ checked: schedule === 'full' }}
            onPress={() => onSelectSchedule('full')}
            style={[
              styles.scheduleTile,
              {
                borderColor:
                  schedule === 'full' ? BRAND.primary : colors.border,
                backgroundColor: colors.background,
              },
            ]}
            testID="pfm-schedule-full"
          >
            <Text style={[styles.tileTitle, { color: colors.text }]}>
              Pay in Full
            </Text>
            <Text style={[styles.tileSub, { color: colors.textSecondary }]}>
              Card, transfer, or crypto
            </Text>
          </Pressable>
        ) : null}
        {installmentMethods.length > 0 ? (
          <Pressable
            accessibilityRole="radio"
            accessibilityState={{ checked: schedule === 'installments' }}
            onPress={() => onSelectSchedule('installments')}
            style={[
              styles.scheduleTile,
              {
                borderColor:
                  schedule === 'installments' ? BRAND.primary : colors.border,
                backgroundColor: colors.background,
              },
            ]}
            testID="pfm-schedule-installments"
          >
            <Text style={[styles.tileTitle, { color: colors.text }]}>
              Pay in Installments
            </Text>
            <Text style={[styles.tileSub, { color: colors.textSecondary }]}>
              Credit Direct or Oxygen
            </Text>
          </Pressable>
        ) : null}
      </View>

      {visibleMethods.map((method) => {
        const info = METHOD_LABELS[method];
        const active = selectedMethod === method;
        return (
          <Pressable
            key={method}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onSelectMethod(method)}
            style={[
              styles.methodRow,
              {
                borderColor: active ? BRAND.primary : colors.border,
                backgroundColor: colors.background,
              },
            ]}
            testID={`pfm-method-${method}`}
          >
            <Text style={[styles.tileTitle, { color: colors.text }]}>
              {info.title}
            </Text>
            <Text style={[styles.tileSub, { color: colors.textSecondary }]}>
              {info.subtitle}
            </Text>
          </Pressable>
        );
      })}

      {oxygenBlockedReason && schedule === 'installments' ? (
        <Text style={[styles.tileSub, { color: colors.textSecondary }]}>
          {oxygenBlockedReason}
        </Text>
      ) : null}
    </>
  );
}

export function PayForMePayerInputsAndTransfers({
  colors,
  showPayerInputs,
  payerName,
  payerEmail,
  payerPhone,
  onChangeName,
  onChangeEmail,
  onChangePhone,
  activeDva,
  activeCrypto,
  amountText,
  copied,
  pollingPaused = false,
  onCopy,
  onCheckStatus,
}: {
  colors: ThemeColors;
  showPayerInputs: boolean;
  payerName: string;
  payerEmail: string;
  payerPhone: string;
  onChangeName: (v: string) => void;
  onChangeEmail: (v: string) => void;
  onChangePhone: (v: string) => void;
  activeDva: MobilePayForMeVirtualAccount | null;
  activeCrypto: {
    address: string;
    chain: string;
    currency: string;
    crypto_amount: string;
  } | null;
  amountText: string;
  copied: boolean;
  pollingPaused?: boolean;
  onCopy: (value: string) => void;
  onCheckStatus?: () => void;
}) {
  const inputStyle = [
    styles.input,
    {
      color: colors.text,
      borderColor: colors.border,
      backgroundColor: colors.background,
    },
  ];

  const statusCheck = onCheckStatus ? (
    <Pressable onPress={onCheckStatus} testID="pfm-check-status">
      <Text style={{ color: BRAND.primary, fontSize: 13, fontWeight: '600' }}>
        {pollingPaused ? 'Resume status check' : 'Check status now'}
      </Text>
    </Pressable>
  ) : null;

  return (
    <>
      {showPayerInputs ? (
        <View style={styles.inputGroup}>
          <TextInput
            placeholder="Your Full Name"
            placeholderTextColor={colors.placeholder}
            value={payerName}
            onChangeText={onChangeName}
            style={inputStyle}
            testID="pfm-payer-name"
          />
          <TextInput
            placeholder="Email Address"
            placeholderTextColor={colors.placeholder}
            keyboardType="email-address"
            autoCapitalize="none"
            value={payerEmail}
            onChangeText={onChangeEmail}
            style={inputStyle}
            testID="pfm-payer-email"
          />
          <TextInput
            placeholder="Phone Number"
            placeholderTextColor={colors.placeholder}
            keyboardType="phone-pad"
            value={payerPhone}
            onChangeText={onChangePhone}
            style={inputStyle}
            testID="pfm-payer-phone"
          />
        </View>
      ) : null}

      {activeDva ? (
        <View
          style={[
            styles.noteBox,
            { backgroundColor: colors.background, borderColor: BRAND.primary },
          ]}
        >
          <Text style={[styles.tileTitle, { color: colors.text }]}>
            Transfer {amountText} to {activeDva.bank_name || 'Wema Bank'}
          </Text>
          <Pressable
            onPress={() => onCopy(activeDva.account_number)}
            style={styles.copyRow}
          >
            <Text style={[styles.heading, { color: colors.text }]}>
              {activeDva.account_number}
            </Text>
            <Text style={{ color: BRAND.primary, fontWeight: '700' }}>
              {copied ? 'Copied' : 'Copy'}
            </Text>
          </Pressable>
          {statusCheck}
        </View>
      ) : null}

      {activeCrypto ? (
        <View
          style={[
            styles.noteBox,
            { backgroundColor: colors.background, borderColor: BRAND.primary },
          ]}
        >
          <Text style={[styles.tileTitle, { color: colors.text }]}>
            Send {activeCrypto.crypto_amount} {activeCrypto.currency} (
            {activeCrypto.chain})
          </Text>
          <Pressable
            onPress={() => onCopy(activeCrypto.address)}
            style={styles.copyRow}
          >
            <Text
              numberOfLines={1}
              style={[styles.flexOne, { color: colors.text }]}
            >
              {activeCrypto.address}
            </Text>
            <Text style={{ color: BRAND.primary, fontWeight: '700' }}>
              {copied ? 'Copied' : 'Copy'}
            </Text>
          </Pressable>
          {statusCheck}
        </View>
      ) : null}
    </>
  );
}
