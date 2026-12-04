import type {
  PayOnDeliveryRule,
  PayOnDeliveryRuleEffect,
  PayOnDeliveryTargetType,
} from '@baci/shared/contracts';
import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import {
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '@/hooks/useTheme';
import { payOnDeliveryRuleEditorStyles as styles } from './PayOnDeliveryRuleEditorModal.styles';
import { PayOnDeliveryRuleTargetPicker } from './PayOnDeliveryRuleTargetPicker';
import {
  type PayOnDeliveryRuleSubmitInput,
  usePayOnDeliveryRuleEditorState,
} from './usePayOnDeliveryRuleEditorState';

interface PayOnDeliveryRuleEditorModalProps {
  visible: boolean;
  merchantId: string;
  currency: string;
  editingRule: PayOnDeliveryRule | null;
  defaultEffect?: PayOnDeliveryRuleEffect;
  saving: boolean;
  onClose: () => void;
  onSubmit: (input: PayOnDeliveryRuleSubmitInput) => Promise<void>;
}

const TARGET_OPTIONS: ReadonlyArray<{
  value: PayOnDeliveryTargetType;
  label: string;
}> = [
  { value: 'product', label: 'Product' },
  { value: 'brand', label: 'Brand' },
  { value: 'category', label: 'Category' },
  { value: 'all', label: 'All' },
];

export function PayOnDeliveryRuleEditorModal({
  visible,
  merchantId,
  currency,
  editingRule,
  defaultEffect = 'allow',
  saving,
  onClose,
  onSubmit,
}: PayOnDeliveryRuleEditorModalProps) {
  const { colors } = useTheme();
  const state = usePayOnDeliveryRuleEditorState({
    visible,
    merchantId,
    editingRule,
    defaultEffect,
    onSubmit,
  });

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView
        style={[styles.container, { backgroundColor: colors.background }]}
      >
        <View style={[styles.header, { borderBottomColor: colors.border }]}>
          <Text style={[styles.title, { color: colors.text }]}>
            {editingRule ? 'Edit Rule' : 'Add Pay on Delivery Rule'}
          </Text>
          <Pressable
            onPress={onClose}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Close rule editor"
          >
            <Ionicons name="close" size={24} color={colors.text} />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.body}>
          <Text style={[styles.label, { color: colors.text }]}>Decision</Text>
          <View style={styles.row}>
            {(['allow', 'deny'] as const).map((choice) => {
              const selected = state.effect === choice;
              return (
                <Pressable
                  key={choice}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    state.setEffect(choice);
                  }}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: selected ? colors.primary : colors.card,
                      borderColor: selected ? colors.primary : colors.border,
                    },
                  ]}
                  accessibilityRole="button"
                >
                  <Text
                    style={{
                      color: selected ? colors.textOnPrimary : colors.text,
                      fontWeight: '600',
                    }}
                  >
                    {choice === 'allow' ? 'Allow POD' : 'Deny POD'}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={[styles.label, { color: colors.text }]}>Applies to</Text>
          <View style={styles.row}>
            {TARGET_OPTIONS.map((opt) => {
              const selected = state.targetType === opt.value;
              return (
                <Pressable
                  key={opt.value}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    state.selectTargetType(opt.value);
                  }}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: selected ? colors.primary : colors.card,
                      borderColor: selected ? colors.primary : colors.border,
                    },
                  ]}
                  accessibilityRole="button"
                >
                  <Text
                    style={{
                      color: selected ? colors.textOnPrimary : colors.text,
                      fontWeight: '600',
                      fontSize: 13,
                    }}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {state.targetType !== 'all' && (
            <PayOnDeliveryRuleTargetPicker
              targetType={state.targetType}
              targetId={state.targetId}
              selectedLabel={state.selectedLabel}
              search={state.search}
              searching={state.searching}
              options={state.options}
              onChangeSearch={state.setSearch}
              onSelectTarget={state.selectTarget}
            />
          )}

          {state.effect === 'allow' && (
            <View style={styles.section}>
              <Text style={[styles.label, { color: colors.text }]}>
                Optional subtotal bounds ({currency})
              </Text>
              <View style={styles.row}>
                <TextInput
                  value={state.minSubtotal}
                  onChangeText={state.setMinSubtotal}
                  keyboardType="decimal-pad"
                  placeholder="Min subtotal"
                  placeholderTextColor={colors.textSecondary}
                  style={[
                    styles.input,
                    styles.flex1,
                    {
                      backgroundColor: colors.card,
                      borderColor: colors.border,
                      color: colors.text,
                    },
                  ]}
                />
                <TextInput
                  value={state.maxSubtotal}
                  onChangeText={state.setMaxSubtotal}
                  keyboardType="decimal-pad"
                  placeholder="Max subtotal"
                  placeholderTextColor={colors.textSecondary}
                  style={[
                    styles.input,
                    styles.flex1,
                    {
                      backgroundColor: colors.card,
                      borderColor: colors.border,
                      color: colors.text,
                    },
                  ]}
                />
              </View>
            </View>
          )}

          {state.error && (
            <Text style={{ color: colors.notification, marginTop: 8 }}>
              {state.error}
            </Text>
          )}
        </ScrollView>

        <View style={[styles.footer, { borderTopColor: colors.border }]}>
          <Pressable
            onPress={() => void state.handleSave()}
            disabled={saving}
            style={({ pressed }) => [
              styles.saveBtn,
              {
                backgroundColor: colors.primary,
                opacity: saving ? 0.6 : 1,
                transform: [{ scale: pressed ? 0.97 : 1 }],
              },
            ]}
            accessibilityRole="button"
          >
            <Text
              style={{
                color: colors.textOnPrimary,
                fontWeight: '700',
                fontSize: 15,
              }}
            >
              {saving ? 'Saving...' : editingRule ? 'Update Rule' : 'Save Rule'}
            </Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </Modal>
  );
}
