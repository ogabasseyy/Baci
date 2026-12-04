import type {
  PayOnDeliveryManagementState,
  PayOnDeliveryRule,
  PayOnDeliverySelectorItem,
} from '@baci/shared/contracts';
import Ionicons from '@react-native-vector-icons/ionicons';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTheme } from '@/hooks/useTheme';
import { payOnDeliveryScreenStyles as styles } from './pay-on-delivery-screen.styles';
import { searchMobilePodTargets } from './pod-admin-api';
import {
  findActiveAllowAllRule,
  findBrandAllowRule,
  formatAllProductsBanner,
  getPodCatalogMode,
  mergeVisibleBrandTargets,
} from './pod-summary';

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
  const [brands, setBrands] = useState<PayOnDeliverySelectorItem[]>([]);
  const [loadingBrands, setLoadingBrands] = useState(false);
  const [brandSearch, setBrandSearch] = useState('');

  useEffect(() => {
    if (!merchantId) return;
    let cancelled = false;
    const trimmed = brandSearch.trim();
    const run = () => {
      setLoadingBrands(true);
      void searchMobilePodTargets({
        merchantId,
        targetType: 'brand',
        search: trimmed,
      })
        .then((items) => {
          if (!cancelled) setBrands(items);
        })
        .catch(() => {
          if (!cancelled) setBrands([]);
        })
        .finally(() => {
          if (!cancelled) setLoadingBrands(false);
        });
    };
    const timer = trimmed ? setTimeout(run, 250) : null;
    if (!trimmed) run();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [merchantId, brandSearch]);

  const visibleBrands = mergeVisibleBrandTargets(brands, state.rules);

  const showEmptyBanner =
    state.settings.masterEnabled && state.settings.activeAllowRuleCount === 0;

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.border },
        shadows.sm,
      ]}
    >
      <View>
        <Text style={[styles.cardTitle, { color: colors.text }]}>
          Which products qualify?
        </Text>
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
                if (
                  option === 'selected' &&
                  mode === 'all' &&
                  activeAllowAllRule
                ) {
                  onSwitchToSelectedOnly(activeAllowAllRule);
                }
              }}
              style={({ pressed }) => [
                styles.segmentedBtn,
                active && { backgroundColor: colors.card },
                { transform: [{ scale: pressed ? 0.97 : 1 }] },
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
          <Text
            style={{ color: colors.textSecondary, fontSize: 12, marginTop: 4 }}
          >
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
          <Text style={{ color: colors.text, fontSize: 13, flex: 1 }}>
            {formatAllProductsBanner(state.rules)}
          </Text>
          <Pressable
            onPress={onAddException}
            disabled={busy}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.outlineBtn,
              {
                borderColor: colors.border,
                marginTop: 8,
                transform: [{ scale: pressed ? 0.97 : 1 }],
              },
            ]}
          >
            <Text
              style={{ color: colors.text, fontWeight: '600', fontSize: 13 }}
            >
              Add exception
            </Text>
          </Pressable>
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          {(brands.length > 8 || brandSearch.length > 0) && (
            <TextInput
              value={brandSearch}
              onChangeText={setBrandSearch}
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

          {loadingBrands && visibleBrands.length === 0 ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : visibleBrands.length === 0 ? (
            <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
              {brandSearch
                ? `No brands matching "${brandSearch}".`
                : 'No brands found in your catalog yet.'}
            </Text>
          ) : (
            <View style={styles.chipWrap}>
              {visibleBrands.map((brand) => {
                const existingRule = findBrandAllowRule(state.rules, brand.id);
                const isAllowed = Boolean(existingRule?.active);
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
              styles.outlineBtn,
              {
                borderColor: colors.border,
                transform: [{ scale: pressed ? 0.97 : 1 }],
              },
            ]}
          >
            <Text
              style={{ color: colors.text, fontWeight: '600', fontSize: 13 }}
            >
              + Add category, product, or exception
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}
