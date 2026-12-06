import {
  findActiveAllowAllRule,
  findBrandAllowRule,
  formatAllProductsBanner,
  getPodCatalogMode,
  mergeVisibleBrandTargets,
  type PayOnDeliveryManagementState,
  type PayOnDeliveryRule,
  type PayOnDeliverySelectorItem,
} from '@baci/shared/contracts';
import Ionicons from '@react-native-vector-icons/ionicons';
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTheme } from '@/hooks/useTheme';
import { payOnDeliveryScreenStyles as styles } from './pay-on-delivery-screen.styles';
import { usePodBrandTargets } from './usePodBrandTargets';

interface PayOnDeliveryQuickCatalogCardProps {
  merchantId: string;
  state: PayOnDeliveryManagementState;
  busy: boolean;
  onAllowAllProducts: () => void;
  onSwitchToSelectedOnly: (allowAllRule: PayOnDeliveryRule) => void;
  onToggleBrandAllow: (
    brand: PayOnDeliverySelectorItem,
    existingRule: PayOnDeliveryRule | null
  ) => void;
  onAddException: () => void;
  onOpenRuleEditor: () => void;
}

export function PayOnDeliveryQuickCatalogCard({
  merchantId,
  state,
  busy,
  onAllowAllProducts,
  onSwitchToSelectedOnly,
  onToggleBrandAllow,
  onAddException,
  onOpenRuleEditor,
}: PayOnDeliveryQuickCatalogCardProps) {
  const { colors, shadows } = useTheme();
  const mode = getPodCatalogMode(state.rules);
  const activeAllowAllRule = findActiveAllowAllRule(state.rules);
  const brandState = usePodBrandTargets(merchantId);
  const visibleBrands = mergeVisibleBrandTargets(
    brandState.brands,
    state.rules
  );
  const selectedBrandCount = state.rules.filter(
    (r) =>
      r.targetType === 'brand' &&
      r.active &&
      r.effect === 'allow' &&
      r.isTargetValid
  ).length;
  const showEmptyBanner =
    state.settings.masterEnabled && state.settings.activeAllowRuleCount === 0;
  const outlineStyle = [styles.outlineBtn, { borderColor: colors.border }];
  const btnTextStyle = {
    color: colors.text,
    fontWeight: '600' as const,
    fontSize: 13,
  };

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.border },
        shadows.sm,
      ]}
    >
      <View style={{ gap: 2 }}>
        <View style={styles.rowBetween}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>
            Which products qualify?
          </Text>
          {mode === 'selected' && selectedBrandCount > 0 && (
            <View
              style={[
                styles.statusPill,
                { backgroundColor: colors.successLight },
              ]}
            >
              <Text
                style={{
                  color: colors.success,
                  fontSize: 11,
                  fontWeight: '700',
                }}
              >
                {selectedBrandCount} selected
              </Text>
            </View>
          )}
        </View>
        <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
          Tap brands to allow Pay on Delivery—changes save immediately.
        </Text>
      </View>

      <View
        style={[
          styles.segmentedTrack,
          { backgroundColor: colors.background, borderColor: colors.border },
        ]}
      >
        {(['all', 'selected'] as const).map((option) => {
          const active = mode === option;
          return (
            <Pressable
              key={option}
              disabled={busy}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => {
                if (option === 'all' && mode !== 'all') onAllowAllProducts();
                else if (option === 'selected' && activeAllowAllRule) {
                  onSwitchToSelectedOnly(activeAllowAllRule);
                }
              }}
              style={[
                styles.segmentedBtn,
                active && { backgroundColor: colors.card },
              ]}
            >
              <Text
                style={{
                  color: active ? colors.text : colors.textSecondary,
                  fontWeight: active ? '700' : '500',
                  fontSize: 13,
                }}
              >
                {option === 'all' ? 'All products' : 'Selected only'}
              </Text>
            </Pressable>
          );
        })}
      </View>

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
          <Text style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>
            No products are eligible yet
          </Text>
          <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
            Tap a brand below or allow all products.
          </Text>
        </View>
      )}

      {mode === 'all' ? (
        <View
          style={[
            styles.infoBanner,
            {
              backgroundColor: colors.successLight,
              borderColor: colors.success,
            },
          ]}
        >
          <Text style={{ color: colors.text, fontSize: 13 }}>
            {formatAllProductsBanner(state.rules)}
          </Text>
          <Pressable
            onPress={onAddException}
            disabled={busy}
            accessibilityRole="button"
            style={[...outlineStyle, { marginTop: 8 }]}
          >
            <Text style={btnTextStyle}>Add exception</Text>
          </Pressable>
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          {(brandState.brands.length > 8 ||
            brandState.brandSearch.length > 0) && (
            <TextInput
              value={brandState.brandSearch}
              onChangeText={brandState.setBrandSearch}
              placeholder="Filter brands..."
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
          )}

          {brandState.brandLoadError && (
            <View style={styles.rowBetween}>
              <Text style={{ color: colors.notification, fontSize: 13 }}>
                Couldn&apos;t load brands.
              </Text>
              <Pressable
                onPress={brandState.retryBrands}
                accessibilityRole="button"
                style={outlineStyle}
              >
                <Text style={btnTextStyle}>Retry</Text>
              </Pressable>
            </View>
          )}

          {brandState.loadingBrands && visibleBrands.length === 0 ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : visibleBrands.length === 0 ? (
            !brandState.brandLoadError && (
              <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
                {brandState.brandSearch
                  ? `No brands matching "${brandState.brandSearch}".`
                  : 'No brands found in your catalog yet.'}
              </Text>
            )
          ) : (
            <View style={styles.chipWrap}>
              {visibleBrands.map((brand) => {
                const existingRule = findBrandAllowRule(state.rules, brand.id);
                const isAllowed = Boolean(
                  existingRule?.active && existingRule.effect === 'allow'
                );
                return (
                  <Pressable
                    key={brand.id}
                    disabled={busy}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isAllowed }}
                    onPress={() => onToggleBrandAllow(brand, existingRule)}
                    style={({ pressed }) => [
                      styles.brandChip,
                      {
                        backgroundColor: isAllowed
                          ? colors.successLight
                          : colors.background,
                        borderColor: isAllowed ? colors.success : colors.border,
                        transform: [{ scale: pressed ? 0.97 : 1 }],
                      },
                    ]}
                  >
                    {isAllowed && (
                      <Ionicons
                        name="checkmark"
                        size={14}
                        color={colors.success}
                      />
                    )}
                    <Text
                      style={{
                        color: isAllowed ? colors.success : colors.text,
                        fontWeight: isAllowed ? '700' : '500',
                        fontSize: 13,
                      }}
                    >
                      {brand.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}

          <Pressable
            onPress={onOpenRuleEditor}
            disabled={busy}
            accessibilityRole="button"
            style={({ pressed }) => [
              ...outlineStyle,
              {
                alignSelf: 'stretch',
                transform: [{ scale: pressed ? 0.98 : 1 }],
              },
            ]}
          >
            <Text style={btnTextStyle}>
              + Add category, product, or exception
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}
