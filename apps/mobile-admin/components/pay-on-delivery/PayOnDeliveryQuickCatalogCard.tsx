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
  const [brandLoadError, setBrandLoadError] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [brandSearch, setBrandSearch] = useState('');

  useEffect(() => {
    void reloadTick;
    if (!merchantId) return;
    let cancelled = false;
    const trimmed = brandSearch.trim();
    const run = () => {
      setLoadingBrands(true);
      setBrandLoadError(false);
      void searchMobilePodTargets({
        merchantId,
        targetType: 'brand',
        search: trimmed,
      })
        .then((items) => !cancelled && setBrands(items))
        .catch(() => {
          if (!cancelled) {
            setBrands([]);
            setBrandLoadError(true);
          }
        })
        .finally(() => !cancelled && setLoadingBrands(false));
    };
    const timer = trimmed ? setTimeout(run, 250) : null;
    if (!trimmed) run();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [merchantId, brandSearch, reloadTick]);

  const visibleBrands = mergeVisibleBrandTargets(brands, state.rules);
  const showEmptyBanner =
    state.settings.masterEnabled && state.settings.activeAllowRuleCount === 0;
  const boxStyle = [
    styles.card,
    { backgroundColor: colors.card, borderColor: colors.border },
    shadows.sm,
  ];
  const outlineStyle = [styles.outlineBtn, { borderColor: colors.border }];
  const btnTextStyle = {
    color: colors.text,
    fontWeight: '600' as const,
    fontSize: 13,
  };

  return (
    <View style={boxStyle}>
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

          {brandLoadError && (
            <View style={styles.rowBetween}>
              <Text style={{ color: colors.notification, fontSize: 13 }}>
                Couldn&apos;t load brands.
              </Text>
              <Pressable
                onPress={() => setReloadTick((prev) => prev + 1)}
                accessibilityRole="button"
                style={outlineStyle}
              >
                <Text style={btnTextStyle}>Retry</Text>
              </Pressable>
            </View>
          )}

          {loadingBrands && visibleBrands.length === 0 ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : visibleBrands.length === 0 ? (
            !brandLoadError && (
              <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
                {brandSearch
                  ? `No brands matching "${brandSearch}".`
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
                    style={[
                      styles.brandChip,
                      {
                        backgroundColor: isAllowed
                          ? colors.successLight
                          : colors.background,
                        borderColor: isAllowed ? colors.success : colors.border,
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
            style={outlineStyle}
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
