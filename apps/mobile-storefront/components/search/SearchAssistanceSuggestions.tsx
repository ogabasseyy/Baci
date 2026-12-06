import { buildProductSearchQuery } from '@baci/shared/lib';
import { formatMoney } from '@baci/shared/money';
import Ionicons from '@react-native-vector-icons/ionicons';
import type { ComponentProps } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { useSearchAssistance } from '@/hooks/use-search-assistance';
import SearchAssistance from './SearchAssistance';
import { resolveSearchAssistanceCurrency } from './search-assistance-currency';

export default function SearchAssistanceSuggestions({
  assistance,
  showCatalogSuggestions,
  ...props
}: ComponentProps<typeof SearchAssistance> & {
  assistance: ReturnType<typeof useSearchAssistance>;
  showCatalogSuggestions: boolean;
}) {
  if (
    !showCatalogSuggestions &&
    !assistance.pending &&
    !assistance.proposal &&
    !assistance.error
  ) {
    return null;
  }
  const { colors } = props;
  const proposal = assistance.proposal;
  const filters = proposal?.filters;
  const minPrice = filters?.minPrice;
  const hasMinPrice = minPrice !== undefined && minPrice > 0;
  const hasOtherFilters = Boolean(
    filters?.brands?.length || filters?.condition || hasMinPrice
  );
  const budget = filters?.maxPrice;
  const hasBudget = budget !== undefined && budget > 0;
  const currency = resolveSearchAssistanceCurrency(props.currency);
  const needsCurrency = !currency && (hasBudget || hasMinPrice);
  const canApply =
    !needsCurrency &&
    (hasOtherFilters ||
      hasBudget ||
      (proposal &&
        buildProductSearchQuery(proposal.query).normalized !==
          buildProductSearchQuery(props.query).normalized));
  const applyLabel =
    hasBudget && !hasOtherFilters && currency
      ? `Apply ${formatMoney(budget, currency, { minimumFractionDigits: 0 })} limit`
      : 'Apply search suggestions';
  const sanitizedProposal = (() => {
    if (!proposal || !filters || (hasBudget && hasMinPrice)) return proposal;
    const {
      maxPrice: currentMaxPrice,
      minPrice: currentMinPrice,
      ...restFilters
    } = filters;
    const normalizedFilters = {
      ...restFilters,
      ...(hasBudget && currentMaxPrice !== undefined
        ? { maxPrice: currentMaxPrice }
        : {}),
      ...(hasMinPrice && currentMinPrice !== undefined
        ? { minPrice: currentMinPrice }
        : {}),
    };
    return { ...proposal, filters: normalizedFilters };
  })();
  return (
    <View>
      {showCatalogSuggestions && <SearchAssistance {...props} />}
      {(assistance.pending || assistance.error || proposal) && (
        <View
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <View style={styles.heading}>
            {assistance.pending ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Ionicons
                name="sparkles-outline"
                size={18}
                color={colors.primary}
              />
            )}
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.title, { color: colors.text }]}
            >
              {assistance.pending
                ? assistance.status || 'Checking your results…'
                : assistance.error
                  ? 'Follow-up unavailable'
                  : 'About these results'}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                assistance.pending ? 'Cancel follow-up' : 'Dismiss suggestions'
              }
              onPress={assistance.dismiss}
              style={styles.close}
            >
              <Ionicons name="close" size={20} color={colors.icon} />
            </Pressable>
          </View>
          {assistance.error && (
            <Text
              accessibilityRole="alert"
              style={[styles.copy, { color: colors.textSecondary }]}
            >
              {assistance.error}
            </Text>
          )}
          {proposal && (
            <>
              <Text style={[styles.copy, { color: colors.textSecondary }]}>
                {proposal.explanation}
              </Text>
              {canApply && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={applyLabel}
                  style={[styles.apply, { backgroundColor: colors.primary }]}
                  onPress={() => {
                    if (sanitizedProposal) {
                      props.onApply(sanitizedProposal);
                    }
                    assistance.dismiss();
                  }}
                >
                  <Ionicons
                    name="options-outline"
                    size={17}
                    color={colors.primaryForeground}
                  />
                  <Text
                    style={[styles.title, { color: colors.primaryForeground }]}
                  >
                    {applyLabel}
                  </Text>
                </Pressable>
              )}
            </>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 16,
    marginBottom: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderWidth: 1,
    borderRadius: 16,
  },
  heading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 32,
  },
  title: { flexShrink: 1, fontSize: 14, fontWeight: '700' },
  close: {
    marginLeft: 'auto',
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copy: { fontSize: 14, lineHeight: 20, paddingBottom: 6 },
  apply: {
    alignSelf: 'flex-start',
    alignItems: 'center',
    flexDirection: 'row',
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 12,
    gap: 8,
    marginTop: 4,
    marginBottom: 4,
  },
});
