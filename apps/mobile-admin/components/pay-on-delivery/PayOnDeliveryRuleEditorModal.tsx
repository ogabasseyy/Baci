import type {
  PayOnDeliveryRule,
  PayOnDeliveryRuleEffect,
  PayOnDeliverySelectorItem,
  PayOnDeliveryTargetType,
} from '@baci/shared/contracts';
import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '@/hooks/useTheme';
import { searchMobilePodTargets } from './pod-admin-api';

interface PayOnDeliveryRuleEditorModalProps {
  visible: boolean;
  merchantId: string;
  currency: string;
  editingRule: PayOnDeliveryRule | null;
  saving: boolean;
  onClose: () => void;
  onSubmit: (input: {
    ruleId: string | null;
    expectedRowVersion: number;
    targetType: PayOnDeliveryTargetType;
    targetId: string | null;
    effect: PayOnDeliveryRuleEffect;
    minimumProductSubtotal: string | null;
    maximumProductSubtotal: string | null;
    active: boolean;
  }) => Promise<void>;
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

function parseAmount(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return num.toFixed(2);
}

export function PayOnDeliveryRuleEditorModal({
  visible,
  merchantId,
  currency,
  editingRule,
  saving,
  onClose,
  onSubmit,
}: PayOnDeliveryRuleEditorModalProps) {
  const { colors } = useTheme();
  const [effect, setEffect] = useState<PayOnDeliveryRuleEffect>('allow');
  const [targetType, setTargetType] =
    useState<PayOnDeliveryTargetType>('brand');
  const [targetId, setTargetId] = useState<string | null>(null);
  const [selectedLabel, setSelectedLabel] = useState('');
  const [search, setSearch] = useState('');
  const [options, setOptions] = useState<PayOnDeliverySelectorItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [minSubtotal, setMinSubtotal] = useState('');
  const [maxSubtotal, setMaxSubtotal] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setError(null);
    if (editingRule) {
      setEffect(editingRule.effect);
      setTargetType(editingRule.targetType);
      setTargetId(editingRule.targetId);
      setSelectedLabel(editingRule.targetLabel ?? '');
      setMinSubtotal(editingRule.minimumProductSubtotal ?? '');
      setMaxSubtotal(editingRule.maximumProductSubtotal ?? '');
    } else {
      setEffect('allow');
      setTargetType('brand');
      setTargetId(null);
      setSelectedLabel('');
      setMinSubtotal('');
      setMaxSubtotal('');
    }
    setSearch('');
  }, [visible, editingRule]);

  useEffect(() => {
    if (!visible || targetType === 'all') {
      setOptions([]);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      void searchMobilePodTargets({ merchantId, targetType, search })
        .then((items) => {
          if (!cancelled) setOptions(items);
        })
        .catch(() => {
          if (!cancelled) setOptions([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [visible, merchantId, targetType, search]);

  const handleSave = async () => {
    setError(null);
    if (targetType !== 'all' && !targetId) {
      setError(`Select a ${targetType} first.`);
      return;
    }
    const minVal =
      effect === 'allow' && minSubtotal.trim()
        ? parseAmount(minSubtotal)
        : null;
    const maxVal =
      effect === 'allow' && maxSubtotal.trim()
        ? parseAmount(maxSubtotal)
        : null;

    if (effect === 'allow' && minSubtotal.trim() && minVal === null) {
      setError('Minimum subtotal must be a valid non-negative number.');
      return;
    }
    if (effect === 'allow' && maxSubtotal.trim() && maxVal === null) {
      setError('Maximum subtotal must be a valid non-negative number.');
      return;
    }
    if (minVal !== null && maxVal !== null && Number(minVal) > Number(maxVal)) {
      setError('Maximum must be greater than or equal to minimum.');
      return;
    }

    await onSubmit({
      ruleId: editingRule?.id ?? null,
      expectedRowVersion: editingRule?.rowVersion ?? 0,
      targetType,
      targetId: targetType === 'all' ? null : targetId,
      effect,
      minimumProductSubtotal: minVal,
      maximumProductSubtotal: maxVal,
      active: editingRule ? editingRule.active : true,
    });
  };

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
              const selected = effect === choice;
              return (
                <Pressable
                  key={choice}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setEffect(choice);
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
              const selected = targetType === opt.value;
              return (
                <Pressable
                  key={opt.value}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setTargetType(opt.value);
                    setTargetId(null);
                    setSelectedLabel('');
                    setSearch('');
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

          {targetType !== 'all' && (
            <View style={styles.section}>
              <Text style={[styles.label, { color: colors.text }]}>
                Choose {targetType}
                {selectedLabel ? ` (${selectedLabel})` : ''}
              </Text>
              <TextInput
                value={search}
                onChangeText={setSearch}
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
                            setTargetId(item.id);
                            setSelectedLabel(item.label);
                          }}
                          style={[
                            styles.optionRow,
                            { borderBottomColor: colors.border },
                            active && {
                              backgroundColor: `${colors.primary}18`,
                            },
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
          )}

          {effect === 'allow' && (
            <View style={styles.section}>
              <Text style={[styles.label, { color: colors.text }]}>
                Optional subtotal bounds ({currency})
              </Text>
              <View style={styles.row}>
                <TextInput
                  value={minSubtotal}
                  onChangeText={setMinSubtotal}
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
                  value={maxSubtotal}
                  onChangeText={setMaxSubtotal}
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

          {error && (
            <Text style={{ color: colors.notification, marginTop: 8 }}>
              {error}
            </Text>
          )}
        </ScrollView>

        <View style={[styles.footer, { borderTopColor: colors.border }]}>
          <Pressable
            onPress={() => void handleSave()}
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

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
    borderBottomWidth: 1,
  },
  title: { fontSize: 17, fontWeight: '700' },
  body: { padding: 16, gap: 12 },
  label: { fontSize: 14, fontWeight: '600', marginTop: 4 },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    minHeight: 44,
    justifyContent: 'center',
  },
  section: { gap: 8, marginTop: 4 },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    minHeight: 44,
  },
  flex1: { flex: 1 },
  optionList: {
    borderWidth: 1,
    borderRadius: 10,
    overflow: 'hidden',
  },
  optionRow: {
    padding: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    minHeight: 44,
    justifyContent: 'center',
  },
  footer: { padding: 16, borderTopWidth: 1 },
  saveBtn: {
    borderRadius: 12,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
