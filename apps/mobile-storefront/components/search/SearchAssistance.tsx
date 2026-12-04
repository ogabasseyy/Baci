import {
  buildCatalogSearchSuggestions,
  type SearchAssistanceProposal,
  type SearchSuggestionProduct,
} from '@baci/shared/lib';
import Ionicons from '@react-native-vector-icons/ionicons';
import { Pressable, ScrollView, Text } from 'react-native';
import type Colors from '@/constants/Colors';
import { resolveSearchAssistanceCurrency } from './search-assistance-currency';
export default function SearchAssistance({
  query,
  resultQuery,
  products,
  onApply,
  colors,
  currency,
  activeFilters = {},
}: {
  query: string;
  resultQuery: string;
  products: SearchSuggestionProduct[];
  onApply: (proposal: SearchAssistanceProposal) => void;
  colors: (typeof Colors)['light'];
  currency?: string;
  activeFilters?: SearchAssistanceProposal['filters'];
}) {
  const suggestions = buildCatalogSearchSuggestions(
    query,
    resultQuery,
    products,
    {
      currency: resolveSearchAssistanceCurrency(currency),
      activeFilters,
    }
  );
  if (!suggestions.length) return null;
  return (
    <ScrollView
      testID="search-suggestion-row"
      horizontal
      keyboardShouldPersistTaps="always"
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingTop: 8 }}
    >
      {suggestions.map((suggestion) => (
        <Pressable
          key={suggestion.label}
          accessibilityRole="button"
          accessibilityLabel={`Search suggestion: ${suggestion.label}`}
          onPress={() => onApply(suggestion.proposal)}
          style={{
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: 20,
            paddingHorizontal: 14,
            minHeight: 44,
            justifyContent: 'center',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            backgroundColor: colors.card,
          }}
        >
          <Ionicons
            name={
              suggestion.proposal.filters.maxPrice !== undefined
                ? 'pricetag-outline'
                : 'options-outline'
            }
            size={14}
            color={colors.icon}
          />
          <Text style={{ color: colors.text }}>{suggestion.label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}
