import Ionicons from '@react-native-vector-icons/ionicons';
import { type ComponentRef, useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { RADIUS, SPACING } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';

const REASONS = [
  'Customer requested an upgrade',
  'Customer changed their mind',
  'Selected item was out of stock',
  'Wrong item was ordered',
] as const;

export function PaidOrderChangeReasonField({
  reason,
  onChange,
  disabled,
  customerAgreed,
  onToggleAgreement,
}: {
  reason: string;
  onChange: (reason: string) => void;
  disabled: boolean;
  customerAgreed: boolean;
  onToggleAgreement: () => void;
}) {
  const { colors } = useTheme();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [typing, setTyping] = useState(false);
  const query = reason.trim().toLowerCase();
  const suggestions =
    typing && !disabled && query
      ? REASONS.filter((entry) => {
          const label = entry.toLowerCase();
          return label !== query && label.includes(query);
        })
      : [];

  return (
    <View style={{ gap: SPACING.sm }}>
      <Text
        accessibilityRole="header"
        style={{ color: colors.text, fontSize: 17, fontWeight: '700' }}
      >
        Reason for the change
      </Text>
      <View
        style={{
          backgroundColor: colors.backgroundLight,
          borderColor: suggestions.length ? colors.primary : colors.border,
          borderRadius: RADIUS.md,
          borderWidth: 1,
          overflow: 'hidden',
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: SPACING.sm,
            paddingHorizontal: SPACING.md,
          }}
        >
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <Ionicons
              name="search-outline"
              size={18}
              color={colors.textSecondary}
            />
          </View>
          <TextInput
            ref={input}
            accessibilityLabel="Reason for the change"
            placeholder="Start typing a reason"
            placeholderTextColor={colors.textSecondary}
            maxLength={500}
            autoCorrect={false}
            editable={!disabled}
            value={reason}
            onChangeText={(text) => {
              setTyping(true);
              onChange(text);
            }}
            onSubmitEditing={() => setTyping(false)}
            returnKeyType="done"
            style={{
              color: colors.text,
              flex: 1,
              fontSize: 16,
              minHeight: SPACING.touchTarget,
            }}
          />
        </View>
        {suggestions.map((entry) => (
          <Pressable
            key={entry}
            accessibilityRole="button"
            onPress={() => {
              onChange(entry);
              setTyping(false);
              input.current?.blur();
            }}
            style={{
              minHeight: SPACING.touchTarget,
              padding: SPACING.md,
              justifyContent: 'center',
              borderTopWidth: 1,
              borderColor: colors.border,
            }}
          >
            <Text style={{ color: colors.text, fontSize: 15 }}>{entry}</Text>
          </Pressable>
        ))}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: customerAgreed, disabled }}
          disabled={disabled}
          onPress={onToggleAgreement}
          style={{
            minHeight: SPACING.touchTarget,
            paddingHorizontal: SPACING.md,
            paddingVertical: SPACING.sm,
            flexDirection: 'row',
            alignItems: 'center',
            gap: SPACING.sm,
            borderTopWidth: 1,
            borderColor: colors.border,
            backgroundColor: customerAgreed
              ? colors.primaryLight
              : colors.backgroundLight,
            opacity: disabled ? 0.65 : 1,
          }}
        >
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <Ionicons
              name={customerAgreed ? 'checkbox' : 'square-outline'}
              size={19}
              color={customerAgreed ? colors.primary : colors.textSecondary}
            />
          </View>
          <Text
            style={{
              color: colors.text,
              fontSize: 15,
              fontWeight: '600',
              flex: 1,
            }}
          >
            Customer agreed
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
