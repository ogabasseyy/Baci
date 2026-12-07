import {
  isValidOptionalPayerEmail,
  PAY_FOR_ME_MAX_NOTE_LENGTH,
  PAY_FOR_ME_MAX_PAYER_NAME_LENGTH,
} from '@baci/shared/lib';
import { Text, TextInput, View } from 'react-native';
import type Colors from '@/constants/Colors';
import type { MobilePayForMeDetails } from '../use-pay-for-me-state';
import { paymentMethodSelectorStyles as styles } from './styles';

type ThemeColors = (typeof Colors)['light'];

interface PayForMeFieldsProps {
  colors: ThemeColors;
  details: MobilePayForMeDetails;
  onChange: (next: MobilePayForMeDetails) => void;
}

export function PayForMeFields({
  colors,
  details,
  onChange,
}: PayForMeFieldsProps) {
  const hasInvalidEmail =
    details.email.trim().length > 0 &&
    !isValidOptionalPayerEmail(details.email);

  return (
    <View style={styles.invoiceFieldsGroup}>
      <Text
        style={[styles.invoiceCompanyHint, { color: colors.textSecondary }]}
      >
        We&apos;ll create a secure payment link you can share on WhatsApp or
        copy. Whoever opens it can choose to Pay in Full or Pay in Installments
        — without seeing your private address.
      </Text>

      <View style={styles.invoiceCompanyContainer}>
        <Text style={[styles.invoiceCompanyLabel, { color: colors.text }]}>
          Payer&apos;s Name{' '}
          <Text
            style={[
              styles.invoiceCompanyOptional,
              { color: colors.textSecondary },
            ]}
          >
            (Optional)
          </Text>
        </Text>
        <TextInput
          accessibilityLabel="Payer's Name (Optional)"
          autoCapitalize="words"
          maxLength={PAY_FOR_ME_MAX_PAYER_NAME_LENGTH}
          onChangeText={(name) => onChange({ ...details, name })}
          placeholder="e.g. Tunde"
          placeholderTextColor={colors.placeholder}
          returnKeyType="next"
          style={[
            styles.invoiceCompanyInput,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              color: colors.text,
            },
          ]}
          testID="pay-for-me-name-input"
          value={details.name}
        />
      </View>

      <View style={styles.invoiceCompanyContainer}>
        <Text style={[styles.invoiceCompanyLabel, { color: colors.text }]}>
          Payer&apos;s Email{' '}
          <Text
            style={[
              styles.invoiceCompanyOptional,
              { color: colors.textSecondary },
            ]}
          >
            (Optional)
          </Text>
        </Text>
        <TextInput
          accessibilityLabel="Payer's Email (Optional)"
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          onChangeText={(email) => onChange({ ...details, email })}
          placeholder="We'll also email them the link"
          placeholderTextColor={colors.placeholder}
          returnKeyType="next"
          style={[
            styles.invoiceCompanyInput,
            {
              backgroundColor: colors.card,
              borderColor: hasInvalidEmail ? colors.error : colors.border,
              color: colors.text,
            },
          ]}
          testID="pay-for-me-email-input"
          value={details.email}
        />
        {hasInvalidEmail ? (
          <Text
            accessibilityRole="alert"
            style={[styles.invoiceCompanyHint, { color: colors.error }]}
          >
            Enter a valid email address or leave this blank to share the link
            yourself.
          </Text>
        ) : null}
      </View>

      <View style={styles.invoiceCompanyContainer}>
        <Text style={[styles.invoiceCompanyLabel, { color: colors.text }]}>
          Personal Note{' '}
          <Text
            style={[
              styles.invoiceCompanyOptional,
              { color: colors.textSecondary },
            ]}
          >
            (Optional)
          </Text>
        </Text>
        <TextInput
          accessibilityLabel="Personal Note (Optional)"
          maxLength={PAY_FOR_ME_MAX_NOTE_LENGTH}
          onChangeText={(note) => onChange({ ...details, note })}
          placeholder="e.g. Please help me settle this order!"
          placeholderTextColor={colors.placeholder}
          returnKeyType="done"
          style={[
            styles.invoiceCompanyInput,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              color: colors.text,
            },
          ]}
          testID="pay-for-me-note-input"
          value={details.note}
        />
      </View>
    </View>
  );
}
