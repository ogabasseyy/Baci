import type {
  PayOnDeliveryManagementState,
  PayOnDeliveryRule,
} from '@baci/shared/contracts';
import Ionicons from '@react-native-vector-icons/ionicons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PayOnDeliveryRuleEditorModal } from '@/components/pay-on-delivery/PayOnDeliveryRuleEditorModal';
import {
  deleteMobilePodRule,
  fetchMobilePodState,
  saveMobilePodSettings,
  upsertMobilePodRule,
} from '@/components/pay-on-delivery/pod-admin-api';
import { ScreenSkeleton } from '@/components/ui/ScreenSkeleton';
import { useMerchant } from '@/hooks/useMerchant';
import { useTheme } from '@/hooks/useTheme';

function normalizeDecimal(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed.toFixed(2);
}

export default function PayOnDeliveryScreen() {
  const { colors, shadows } = useTheme();
  const { merchant, isLoading: merchantLoading } = useMerchant();
  const queryClient = useQueryClient();
  const merchantId = merchant?.id ?? '';

  const {
    data: state,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ['pod-policy', merchantId],
    queryFn: () => fetchMobilePodState(merchantId),
    enabled: Boolean(merchantId),
  });

  const [enabled, setEnabled] = useState(false);
  const [minSubtotal, setMinSubtotal] = useState('');
  const [maxSubtotal, setMaxSubtotal] = useState('');
  const [busy, setBusy] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<PayOnDeliveryRule | null>(
    null
  );

  useEffect(() => {
    if (!state) return;
    setEnabled(state.settings.masterEnabled);
    setMinSubtotal(state.settings.minimumProductSubtotal ?? '');
    setMaxSubtotal(state.settings.maximumProductSubtotal ?? '');
  }, [state]);

  const applyState = (next: PayOnDeliveryManagementState) => {
    queryClient.setQueryData(['pod-policy', merchantId], next);
    void queryClient.invalidateQueries({
      queryKey: ['payment-settings', merchantId],
    });
  };

  const handleSaveSettings = async () => {
    if (!state || !merchantId) return;
    const minVal = minSubtotal.trim() ? normalizeDecimal(minSubtotal) : null;
    const maxVal = maxSubtotal.trim() ? normalizeDecimal(maxSubtotal) : null;
    if (
      (minSubtotal.trim() && minVal === null) ||
      (maxSubtotal.trim() && maxVal === null)
    ) {
      Alert.alert('Invalid amount', 'Enter a valid non-negative subtotal.');
      return;
    }
    if (minVal !== null && maxVal !== null && Number(minVal) > Number(maxVal)) {
      Alert.alert(
        'Invalid bounds',
        'Maximum subtotal must be greater than or equal to minimum.'
      );
      return;
    }
    setBusy(true);
    try {
      const updated = await saveMobilePodSettings({
        merchantId,
        expectedSettingsVersion: state.settings.settingsVersion,
        enabled,
        minimumProductSubtotal: minVal,
        maximumProductSubtotal: maxVal,
        currency: state.settings.currency,
      });
      applyState(updated);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (error) {
      void refetch();
      Alert.alert(
        'Could not save settings',
        error instanceof Error ? error.message : 'Please try again.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleUpsertRule = async (input: {
    ruleId: string | null;
    expectedRowVersion: number;
    targetType: PayOnDeliveryRule['targetType'];
    targetId: string | null;
    effect: PayOnDeliveryRule['effect'];
    minimumProductSubtotal: string | null;
    maximumProductSubtotal: string | null;
    active: boolean;
  }) => {
    if (!state || !merchantId) return;
    setBusy(true);
    try {
      const updated = await upsertMobilePodRule({
        merchantId,
        expectedSettingsVersion: state.settings.settingsVersion,
        ...input,
      });
      applyState(updated);
      setEditorOpen(false);
      setEditingRule(null);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (error) {
      void refetch();
      Alert.alert(
        'Could not save rule',
        error instanceof Error ? error.message : 'Please try again.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteRule = (rule: PayOnDeliveryRule) => {
    if (!state || !merchantId) return;
    Alert.alert(
      'Delete rule',
      `Remove the ${rule.effect} rule for ${rule.targetLabel || 'All products'}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            try {
              const updated = await deleteMobilePodRule({
                merchantId,
                ruleId: rule.id,
                expectedSettingsVersion: state.settings.settingsVersion,
                expectedRowVersion: rule.rowVersion,
              });
              applyState(updated);
            } catch (error) {
              void refetch();
              Alert.alert(
                'Delete failed',
                error instanceof Error ? error.message : 'Please try again.'
              );
            } finally {
              setBusy(false);
            }
          },
        },
      ]
    );
  };

  if (merchantLoading || isLoading) {
    return (
      <>
        <Stack.Screen options={{ title: 'Pay on Delivery Rules' }} />
        <SafeAreaView
          style={[styles.container, { backgroundColor: colors.background }]}
          edges={['bottom']}
        >
          <ScreenSkeleton variant="settings" cards={4} />
        </SafeAreaView>
      </>
    );
  }

  if (isError || !state) {
    return (
      <>
        <Stack.Screen options={{ title: 'Pay on Delivery Rules' }} />
        <SafeAreaView
          style={[styles.centered, { backgroundColor: colors.background }]}
          edges={['bottom']}
        >
          <Text style={{ color: colors.text, marginBottom: 12 }}>
            Failed to load Pay on Delivery settings.
          </Text>
          <Pressable
            onPress={() => void refetch()}
            style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
          >
            <Text style={{ color: colors.textOnPrimary, fontWeight: '600' }}>
              Retry
            </Text>
          </Pressable>
        </SafeAreaView>
      </>
    );
  }

  const showEmptyBanner =
    state.settings.masterEnabled && state.settings.activeAllowRuleCount === 0;

  return (
    <>
      <Stack.Screen options={{ title: 'Pay on Delivery Rules' }} />
      <SafeAreaView
        style={[styles.container, { backgroundColor: colors.background }]}
        edges={['bottom']}
      >
        <ScrollView contentContainerStyle={styles.content}>
          <View
            style={[
              styles.card,
              { backgroundColor: colors.card, borderColor: colors.border },
              shadows.sm,
            ]}
          >
            <View style={styles.rowBetween}>
              <View style={styles.flex1}>
                <Text style={[styles.cardTitle, { color: colors.text }]}>
                  Enable Pay on Delivery
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
                  Store-wide switch and optional subtotal bounds (
                  {state.settings.currency})
                </Text>
              </View>
              <Switch
                accessibilityLabel="Enable Pay on Delivery"
                value={enabled}
                onValueChange={setEnabled}
                disabled={busy}
              />
            </View>

            <View style={styles.inputRow}>
              <TextInput
                value={minSubtotal}
                onChangeText={setMinSubtotal}
                keyboardType="decimal-pad"
                placeholder="Min subtotal"
                placeholderTextColor={colors.textSecondary}
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.background,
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
                  {
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                    color: colors.text,
                  },
                ]}
              />
            </View>

            <Pressable
              onPress={() => void handleSaveSettings()}
              disabled={busy}
              style={({ pressed }) => [
                styles.primaryBtn,
                {
                  backgroundColor: colors.primary,
                  opacity: busy ? 0.6 : 1,
                  transform: [{ scale: pressed ? 0.97 : 1 }],
                },
              ]}
              accessibilityRole="button"
            >
              <Text style={{ color: colors.textOnPrimary, fontWeight: '700' }}>
                Save Settings
              </Text>
            </Pressable>
          </View>

          {showEmptyBanner && (
            <View
              style={[
                styles.warningCard,
                { borderColor: '#F59E0B', backgroundColor: '#F59E0B1A' },
              ]}
            >
              <Text style={[styles.cardTitle, { color: colors.text }]}>
                No products are eligible yet
              </Text>
              <Text
                style={{
                  color: colors.textSecondary,
                  fontSize: 13,
                  marginVertical: 6,
                }}
              >
                Add an Allow rule for a device, brand, or category — or allow
                all products.
              </Text>
              <Pressable
                onPress={() =>
                  void handleUpsertRule({
                    ruleId: null,
                    expectedRowVersion: 0,
                    targetType: 'all',
                    targetId: null,
                    effect: 'allow',
                    minimumProductSubtotal: null,
                    maximumProductSubtotal: null,
                    active: true,
                  })
                }
                disabled={busy}
                style={[styles.outlineBtn, { borderColor: colors.border }]}
                accessibilityRole="button"
              >
                <Text style={{ color: colors.text, fontWeight: '600' }}>
                  Allow all products
                </Text>
              </Pressable>
            </View>
          )}

          <View style={styles.sectionHeader}>
            <View style={styles.flex1}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>
                Eligibility Rules ({state.rules.length})
              </Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                Product → Brand → Category (+ subcategories) → All
              </Text>
            </View>
            <Pressable
              onPress={() => {
                setEditingRule(null);
                setEditorOpen(true);
              }}
              disabled={busy}
              style={({ pressed }) => [
                styles.addBtn,
                {
                  backgroundColor: colors.primary,
                  transform: [{ scale: pressed ? 0.97 : 1 }],
                },
              ]}
              accessibilityRole="button"
            >
              <Ionicons name="add" size={18} color={colors.textOnPrimary} />
              <Text style={{ color: colors.textOnPrimary, fontWeight: '600' }}>
                Add Rule
              </Text>
            </Pressable>
          </View>

          {state.rules.map((rule) => (
            <View
              key={rule.id}
              style={[
                styles.card,
                { backgroundColor: colors.card, borderColor: colors.border },
                shadows.sm,
              ]}
            >
              <View style={styles.rowBetween}>
                <View style={styles.flex1}>
                  <Text style={[styles.ruleTitle, { color: colors.text }]}>
                    {rule.effect === 'allow' ? 'ALLOW' : 'DENY'} ·{' '}
                    {rule.targetType.toUpperCase()} ·{' '}
                    {rule.targetLabel || 'All products'}
                  </Text>
                  {!rule.isTargetValid && (
                    <Text style={{ color: '#D97706', fontSize: 12 }}>
                      Target is inactive or archived
                    </Text>
                  )}
                </View>
                <Switch
                  value={rule.active}
                  disabled={busy || (!rule.active && !rule.isTargetValid)}
                  onValueChange={(nextActive) =>
                    void handleUpsertRule({
                      ruleId: rule.id,
                      expectedRowVersion: rule.rowVersion,
                      targetType: rule.targetType,
                      targetId: rule.targetId,
                      effect: rule.effect,
                      minimumProductSubtotal: rule.minimumProductSubtotal,
                      maximumProductSubtotal: rule.maximumProductSubtotal,
                      active: nextActive,
                    })
                  }
                />
              </View>
              <View style={styles.ruleActions}>
                <Pressable
                  onPress={() => {
                    setEditingRule(rule);
                    setEditorOpen(true);
                  }}
                  hitSlop={10}
                  accessibilityRole="button"
                >
                  <Text style={{ color: colors.primary, fontWeight: '600' }}>
                    Edit
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => handleDeleteRule(rule)}
                  hitSlop={10}
                  accessibilityRole="button"
                >
                  <Text
                    style={{ color: colors.notification, fontWeight: '600' }}
                  >
                    Delete
                  </Text>
                </Pressable>
              </View>
            </View>
          ))}
        </ScrollView>

        <PayOnDeliveryRuleEditorModal
          visible={editorOpen}
          merchantId={merchantId}
          currency={state.settings.currency}
          editingRule={editingRule}
          saving={busy}
          onClose={() => {
            setEditorOpen(false);
            setEditingRule(null);
          }}
          onSubmit={handleUpsertRule}
        />
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  content: { padding: 16, gap: 14, paddingBottom: 40 },
  card: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    gap: 12,
  },
  warningCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  flex1: { flex: 1 },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  ruleTitle: { fontSize: 14, fontWeight: '600' },
  inputRow: { flexDirection: 'row', gap: 10 },
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 44,
  },
  primaryBtn: {
    borderRadius: 10,
    minHeight: 44,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outlineBtn: {
    borderRadius: 10,
    borderWidth: 1,
    minHeight: 44,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
    marginTop: 6,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: 4,
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    minHeight: 44,
    borderRadius: 10,
  },
  ruleActions: {
    flexDirection: 'row',
    gap: 20,
    paddingTop: 4,
  },
});
