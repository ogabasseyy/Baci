import {
  computeProformaInvoiceDueAt,
  DEFAULT_PROFORMA_INVOICE_DUE_DAYS,
  formatProformaDueDateLabel,
  PROFORMA_INVOICE_DUE_DAY_PRESETS,
  type ProformaInvoiceDueDays,
} from '@baci/shared/lib';
import { Pressable, Text, TextInput, View } from 'react-native';
import type Colors from '@/constants/Colors';
import { paymentMethodSelectorStyles as styles } from './styles';

type ThemeColors = (typeof Colors)['light'];

interface ProformaInvoiceFieldsProps {
  billingCompanyName?: string;
  colors: ThemeColors;
  invoiceDueDays?: ProformaInvoiceDueDays;
  onBillingCompanyNameChange?: (value: string) => void;
  onInvoiceDueDaysChange?: (value: ProformaInvoiceDueDays) => void;
}

export function ProformaInvoiceFields({
  billingCompanyName = '',
  colors,
  invoiceDueDays = DEFAULT_PROFORMA_INVOICE_DUE_DAYS,
  onBillingCompanyNameChange,
  onInvoiceDueDaysChange,
}: ProformaInvoiceFieldsProps) {
  const dueDateLabel = formatProformaDueDateLabel(
    computeProformaInvoiceDueAt(new Date(), invoiceDueDays)
  );

  return (
    <View style={styles.invoiceFieldsGroup}>
      {onBillingCompanyNameChange ? (
        <View style={styles.invoiceCompanyContainer}>
          <Text style={[styles.invoiceCompanyLabel, { color: colors.text }]}>
            Company Name{' '}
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
            accessibilityLabel="Company Name (Optional)"
            autoCapitalize="words"
            autoComplete="organization"
            maxLength={200}
            onChangeText={onBillingCompanyNameChange}
            placeholder="e.g. Acme Corporation Ltd"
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
            testID="invoice-billing-company-name-input"
            value={billingCompanyName}
          />
          <Text
            style={[styles.invoiceCompanyHint, { color: colors.textSecondary }]}
          >
            Shown on your proforma invoice above your name for company or
            procurement billing.
          </Text>
        </View>
      ) : null}

      {onInvoiceDueDaysChange ? (
        <View style={styles.invoiceDueDateContainer}>
          <Text style={[styles.invoiceCompanyLabel, { color: colors.text }]}>
            Payment Due Date
          </Text>
          <View
            accessibilityLabel="Payment Due Date"
            accessibilityRole="radiogroup"
            style={styles.invoiceDueChipRow}
          >
            {PROFORMA_INVOICE_DUE_DAY_PRESETS.map((preset) => {
              const selected = invoiceDueDays === preset.days;
              return (
                <Pressable
                  key={preset.days}
                  accessibilityLabel={preset.label}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected, selected }}
                  onPress={() => onInvoiceDueDaysChange(preset.days)}
                  style={[
                    styles.invoiceDueChip,
                    {
                      backgroundColor: selected ? colors.primary : colors.card,
                      borderColor: selected ? colors.primary : colors.border,
                    },
                  ]}
                  testID={`invoice-due-days-${preset.days}`}
                >
                  <Text
                    style={[
                      styles.invoiceDueChipText,
                      {
                        color: selected
                          ? colors.primaryForeground
                          : colors.text,
                      },
                    ]}
                  >
                    {preset.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text
            style={[styles.invoiceCompanyHint, { color: colors.textSecondary }]}
          >
            Due by{' '}
            <Text style={[styles.invoiceDueDateStrong, { color: colors.text }]}>
              {dueDateLabel}
            </Text>
            .
          </Text>
        </View>
      ) : null}
    </View>
  );
}
