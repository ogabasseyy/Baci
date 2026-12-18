import type {
  PayOnDeliverySelectorItem,
  PayOnDeliveryTargetType,
} from '@baci/shared/contracts';
import * as Haptics from 'expo-haptics';
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTheme } from '@/hooks/useTheme';
import { payOnDeliveryRuleEditorStyles as styles } from './PayOnDeliveryRuleEditorModal.styles';

interface PayOnDeliveryRuleTargetPickerProps {
  targetType: Exclude<PayOnDeliveryTargetType, 'all'>;
  targetId: string | null;
  selectedLabel: string;
  search: string;
  searching: boolean;
  options: readonly PayOnDeliverySelectorItem[];
  onChangeSearch: (value: string) => void;
  onSelectTarget: (item: PayOnDeliverySelectorItem) => void;
}

export function PayOnDeliveryRuleTargetPicker({
  targetType,
  targetId,
  selectedLabel,
  search,
  searching,
  options,
  onChangeSearch,
  onSelectTarget,
}: PayOnDeliveryRuleTargetPickerProps) {
  const { colors } = useTheme();

  return (
    <View style={styles.section}>
      <Text style={[styles.label, { color: colors.text }]}>
        Choose {targetType}
        {selectedLabel ? ` (${selectedLabel})` : ''}
      </Text>
      <TextInput
        value={search}
        onChangeText={onChangeSearch}
        placeholder={`Search ${targetType}s...`}
        placeholderTextColor={colors.textSecondary}
        style={[
          styles.input,
          {
            backgroundColor: colors.card,
            borderColor: colors.border,
            color: colors.text,
          },
        ]}
      />
      {searching ? (
        <ActivityIndicator
          style={{ marginVertical: 12 }}
          color={colors.primary}
        />
      ) : (
        <View
          style={[
            styles.optionList,
            {
              borderColor: colors.border,
              backgroundColor: colors.card,
            },
          ]}
        >
          {options.length === 0 ? (
            <Text
              style={{
                color: colors.textSecondary,
                padding: 12,
                textAlign: 'center',
              }}
            >
              No matching active {targetType}s found.
            </Text>
          ) : (
            options.map((item) => {
              const active = targetId === item.id;
              return (
                <Pressable
                  key={item.id}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onSelectTarget(item);
                  }}
                  style={[
                    styles.optionRow,
                    { borderBottomColor: colors.border },
                    active && { backgroundColor: `${colors.primary}18` },
                  ]}
                >
                  <Text
                    style={{
                      color: active ? colors.primary : colors.text,
                      fontWeight: active ? '700' : '500',
                    }}
                  >
                    {item.label}
                  </Text>
                  {item.subtitle && (
                    <Text
                      style={{
                        color: colors.textSecondary,
                        fontSize: 12,
                        marginTop: 2,
                      }}
                    >
                      {item.subtitle}
                    </Text>
                  )}
                </Pressable>
              );
            })
          )}
        </View>
      )}
    </View>
  );
}
