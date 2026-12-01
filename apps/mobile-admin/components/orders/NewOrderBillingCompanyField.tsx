import {
  filterInvoiceBankSuggestions,
  formatReceiptBilledToName,
} from '@baci/shared';
import Ionicons from '@react-native-vector-icons/ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { ThemeColors } from '@/constants/theme';
import { styles as orderStyles } from './new-order.styles';

interface NewOrderBillingCompanyFieldProps {
  colors: ThemeColors;
  customerName: string;
  onChange: (value: string) => void;
  value: string;
}

export function NewOrderBillingCompanyField({
  colors,
  customerName,
  onChange,
  value,
}: NewOrderBillingCompanyFieldProps) {
  const [isFocused, setIsFocused] = useState(false);
  const suggestions = isFocused ? filterInvoiceBankSuggestions(value, 5) : [];
  const billedToPreview = value.trim()
    ? formatReceiptBilledToName(customerName, value)
    : '';

  return (
    <View
      style={[
        localStyles.container,
        { borderTopColor: colors.border, borderTopWidth: 1 },
      ]}
    >
      <View style={localStyles.headerRow}>
        <View
          style={[
            orderStyles.iconBox,
            { backgroundColor: colors.backgroundLight },
          ]}
        >
          <Ionicons color={colors.primary} name="business-outline" size={20} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[orderStyles.listLabel, { color: colors.text }]}>
            Bill To Company / Bank
          </Text>
          <Text style={[localStyles.helperText, { color: colors.textMuted }]}>
            Optional — e.g. bank financing for this customer
          </Text>
        </View>
      </View>

      <View
        style={[
          localStyles.inputRow,
          {
            backgroundColor: colors.background,
            borderColor: isFocused ? colors.primary : colors.border,
          },
        ]}
      >
        <TextInput
          accessibilityLabel="Bill to company or bank"
          autoCapitalize="words"
          autoCorrect={false}
          maxLength={200}
          onBlur={() => setIsFocused(false)}
          onChangeText={onChange}
          onFocus={() => setIsFocused(true)}
          placeholder="Type bank or company name..."
          placeholderTextColor={colors.textMuted}
          style={[localStyles.input, { color: colors.text }]}
          value={value}
        />
        {value.length > 0 ? (
          <Pressable
            accessibilityLabel="Clear company or bank name"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => onChange('')}
            style={localStyles.clearButton}
          >
            <Ionicons color={colors.textMuted} name="close-circle" size={18} />
          </Pressable>
        ) : null}
      </View>

      {suggestions.length > 0 ? (
        <View
          accessibilityRole="list"
          style={[
            localStyles.suggestionsList,
            {
              backgroundColor: colors.background,
              borderColor: colors.border,
            },
          ]}
        >
          {suggestions.map((bankName, index) => (
            <Pressable
              accessibilityLabel={`Select ${bankName}`}
              accessibilityRole="button"
              key={bankName}
              onPress={() => {
                onChange(bankName);
                setIsFocused(false);
              }}
              style={({ pressed }) => [
                localStyles.suggestionRow,
                index > 0 && {
                  borderTopColor: colors.border,
                  borderTopWidth: StyleSheet.hairlineWidth,
                },
                pressed && { backgroundColor: colors.backgroundLight },
              ]}
            >
              <Ionicons
                color={colors.textMuted}
                name="business-outline"
                size={15}
              />
              <Text
                numberOfLines={1}
                style={[localStyles.suggestionText, { color: colors.text }]}
              >
                {bankName}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {billedToPreview ? (
        <Text
          style={[localStyles.previewText, { color: colors.textSecondary }]}
        >
          Invoice Billed To:{' '}
          <Text style={{ color: colors.text, fontWeight: '600' }}>
            {billedToPreview}
          </Text>
        </Text>
      ) : null}
    </View>
  );
}

const localStyles = StyleSheet.create({
  container: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  helperText: {
    fontSize: 12,
    marginTop: 1,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    minHeight: 44,
  },
  input: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 10,
  },
  clearButton: {
    paddingLeft: 8,
  },
  suggestionsList: {
    borderRadius: 10,
    borderWidth: 1,
    overflow: 'hidden',
  },
  suggestionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  suggestionText: {
    flex: 1,
    fontSize: 14,
  },
  previewText: {
    fontSize: 12,
  },
});
