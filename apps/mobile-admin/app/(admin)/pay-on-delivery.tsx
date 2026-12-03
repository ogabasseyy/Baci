import Ionicons from '@react-native-vector-icons/ionicons';
import { Stack } from 'expo-router';
import {
  Pressable,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PayOnDeliveryLocationsCard } from '@/components/pay-on-delivery/PayOnDeliveryLocationsCard';
import { PayOnDeliveryRuleCard } from '@/components/pay-on-delivery/PayOnDeliveryRuleCard';
import { PayOnDeliveryRuleEditorModal } from '@/components/pay-on-delivery/PayOnDeliveryRuleEditorModal';
import { payOnDeliveryScreenStyles as styles } from '@/components/pay-on-delivery/pay-on-delivery-screen.styles';
import { usePayOnDeliveryScreenState } from '@/components/pay-on-delivery/usePayOnDeliveryScreenState';
import { ScreenSkeleton } from '@/components/ui/ScreenSkeleton';
import { useMerchant } from '@/hooks/useMerchant';
import { useTheme } from '@/hooks/useTheme';

export default function PayOnDeliveryScreen() {
  const { colors, shadows } = useTheme();
  const { merchant, isLoading: merchantLoading } = useMerchant();
  const merchantId = merchant?.id ?? '';

  const {
    state,
    isLoading,
    isError,
    refetch,
    enabled,
    setEnabled,
    minSubtotal,
    setMinSubtotal,
    maxSubtotal,
    setMaxSubtotal,
    busy,
    editorOpen,
    editingRule,
    openNewRule,
    openEditRule,
    closeEditor,
    handleSaveSettings,
    handleSaveLocations,
    handleAllowAllProducts,
    handleUpsertRule,
    handleDeleteRule,
  } = usePayOnDeliveryScreenState(merchantId);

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
            accessibilityRole="button"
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

          <PayOnDeliveryLocationsCard
            locationMode={state.settings.locationMode}
            locations={state.locations}
            shippingZones={state.shippingZones}
            merchantCountryCode={state.merchantCountryCode}
            settingsVersion={state.settings.settingsVersion}
            busy={busy}
            onSaveLocations={handleSaveLocations}
          />

          {showEmptyBanner && (
            <View
              style={[
                styles.warningCard,
                {
                  borderColor: colors.warning,
                  backgroundColor: colors.warningLight,
                },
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
                onPress={() => void handleAllowAllProducts()}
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
              onPress={openNewRule}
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
            <PayOnDeliveryRuleCard
              key={rule.id}
              rule={rule}
              busy={busy}
              onToggleActive={(target, nextActive) =>
                void handleUpsertRule({
                  ruleId: target.id,
                  expectedRowVersion: target.rowVersion,
                  targetType: target.targetType,
                  targetId: target.targetId,
                  effect: target.effect,
                  minimumProductSubtotal: target.minimumProductSubtotal,
                  maximumProductSubtotal: target.maximumProductSubtotal,
                  active: nextActive,
                })
              }
              onEdit={openEditRule}
              onDelete={handleDeleteRule}
            />
          ))}
        </ScrollView>

        <PayOnDeliveryRuleEditorModal
          visible={editorOpen}
          merchantId={merchantId}
          currency={state.settings.currency}
          editingRule={editingRule}
          saving={busy}
          onClose={closeEditor}
          onSubmit={handleUpsertRule}
        />
      </SafeAreaView>
    </>
  );
}
