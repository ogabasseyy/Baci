import Ionicons from '@react-native-vector-icons/ionicons';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PayOnDeliveryControlsCard } from '@/components/pay-on-delivery/PayOnDeliveryControlsCard';
import { PayOnDeliveryLocationsCard } from '@/components/pay-on-delivery/PayOnDeliveryLocationsCard';
import { PayOnDeliveryQuickCatalogCard } from '@/components/pay-on-delivery/PayOnDeliveryQuickCatalogCard';
import { PayOnDeliveryRuleCard } from '@/components/pay-on-delivery/PayOnDeliveryRuleCard';
import { PayOnDeliveryRuleEditorModal } from '@/components/pay-on-delivery/PayOnDeliveryRuleEditorModal';
import { payOnDeliveryScreenStyles as styles } from '@/components/pay-on-delivery/pay-on-delivery-screen.styles';
import { usePayOnDeliveryScreenState } from '@/components/pay-on-delivery/usePayOnDeliveryScreenState';
import { ScreenSkeleton } from '@/components/ui/ScreenSkeleton';
import { useMerchant } from '@/hooks/useMerchant';
import { useTheme } from '@/hooks/useTheme';

export default function PayOnDeliveryScreen() {
  const { colors } = useTheme();
  const { merchant, isLoading: merchantLoading } = useMerchant();
  const merchantId = merchant?.id ?? '';
  const [rulesOpen, setRulesOpen] = useState(false);

  const {
    state,
    isLoading,
    isError,
    refetch,
    enabled,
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
    handleToggleMaster,
    handleSaveSettings,
    handleSaveLocations,
    handleAllowAllProducts,
    handleSwitchToSelectedOnly,
    handleToggleBrandAllow,
    handleUpsertRule,
    handleDeleteRule,
  } = usePayOnDeliveryScreenState(merchantId);

  if (merchantLoading || isLoading) {
    return (
      <>
        <Stack.Screen options={{ title: 'Pay on Delivery' }} />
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
        <Stack.Screen options={{ title: 'Pay on Delivery' }} />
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

  return (
    <>
      <Stack.Screen options={{ title: 'Pay on Delivery' }} />
      <SafeAreaView
        style={[styles.container, { backgroundColor: colors.background }]}
        edges={['bottom']}
      >
        <ScrollView contentContainerStyle={styles.content}>
          <PayOnDeliveryControlsCard
            state={state}
            enabled={enabled}
            minSubtotal={minSubtotal}
            maxSubtotal={maxSubtotal}
            busy={busy}
            onChangeMinSubtotal={setMinSubtotal}
            onChangeMaxSubtotal={setMaxSubtotal}
            onToggleMaster={(next) => void handleToggleMaster(next)}
            onSaveLimits={() => void handleSaveSettings()}
          />

          <PayOnDeliveryQuickCatalogCard
            merchantId={merchantId}
            state={state}
            busy={busy}
            onAllowAllProducts={() => void handleAllowAllProducts()}
            onSwitchToSelectedOnly={(rule) =>
              void handleSwitchToSelectedOnly(rule)
            }
            onToggleBrandAllow={(brand, rule) =>
              void handleToggleBrandAllow(brand, rule)
            }
            onOpenRuleEditor={openNewRule}
          />

          <PayOnDeliveryLocationsCard
            locationMode={state.settings.locationMode}
            locations={state.locations}
            shippingZones={state.shippingZones}
            merchantCountryCode={state.merchantCountryCode}
            settingsVersion={state.settings.settingsVersion}
            busy={busy}
            onSaveLocations={handleSaveLocations}
          />

          <View style={styles.sectionHeader}>
            <Pressable
              onPress={() => setRulesOpen((prev) => !prev)}
              accessibilityRole="button"
              style={[styles.flex1, styles.badgeRow]}
            >
              <Ionicons
                name={rulesOpen ? 'chevron-up' : 'chevron-down'}
                size={16}
                color={colors.textSecondary}
              />
              <Text style={[styles.cardTitle, { color: colors.text }]}>
                Rules &amp; Exceptions ({state.rules.length})
              </Text>
            </Pressable>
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

          {rulesOpen &&
            state.rules.map((rule) => (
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
