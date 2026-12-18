import {
  hasActiveSearchRefinements,
  type SearchRefinements,
} from '@baci/shared/lib';
import Ionicons from '@react-native-vector-icons/ionicons';
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  Text,
  View,
} from 'react-native';
import type Colors from '@/constants/Colors';
import type { Category, Product } from '@/types/product';
import { SearchDiscovery } from './SearchDiscovery';
import SearchLoadingCards from './SearchLoadingCards';
import SearchResultsEmptyState from './SearchResultsEmptyState';
import SearchResultsErrorState from './SearchResultsErrorState';
import SearchResultsList from './SearchResultsList';
import styles from './search-screen.styles';

interface SearchScreenBodyProps {
  bottomSpace: number;
  categories: Category[];
  colors: (typeof Colors)['light'];
  committedQuery: string;
  hasMore: boolean;
  hasSearchQuery: boolean;
  insetsBottom: number;
  invalidFilters?: boolean;
  isKeyboardVisible: boolean;
  isLoading: boolean;
  isLoadingMore: boolean;
  isNextPageError: boolean;
  isOnline: boolean;
  isRetrying: boolean;
  keyboardHeight: number;
  onCategoryPress: (slug: string) => void;
  onClearRecentSearches?: () => void;
  onEndReached: () => void;
  onProductPress: (product: Product) => void;
  onRecentSearch: (query: string) => void;
  onRetry: () => void;
  onRetryNextPage: () => void;
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  products: Product[];
  recentSearches: string[];
  refinements?: SearchRefinements;
  resultsKey: string;
  searchError: string | null;
  totalCount: number;
}

export default function SearchScreenBody({
  bottomSpace,
  categories,
  colors,
  committedQuery,
  hasMore,
  hasSearchQuery,
  insetsBottom,
  invalidFilters,
  isKeyboardVisible,
  isLoading,
  isLoadingMore,
  isNextPageError,
  isOnline,
  isRetrying,
  keyboardHeight,
  onCategoryPress,
  onClearRecentSearches,
  onEndReached,
  onProductPress,
  onRecentSearch,
  onRetry,
  onRetryNextPage,
  onScroll,
  products,
  recentSearches,
  refinements,
  resultsKey,
  searchError,
  totalCount,
}: SearchScreenBodyProps) {
  const contentBottomSpace = isKeyboardVisible
    ? keyboardHeight + Math.max(100, bottomSpace)
    : Math.max(100 + insetsBottom, bottomSpace);
  if (!hasSearchQuery) {
    return (
      <SearchDiscovery
        bottomSpace={contentBottomSpace}
        categories={categories}
        colors={colors}
        onCategoryPress={onCategoryPress}
        onClearRecentSearches={onClearRecentSearches}
        onRecentSearch={onRecentSearch}
        recentSearches={recentSearches}
      />
    );
  }
  if (invalidFilters)
    return (
      <View style={styles.loadingContainer}>
        <Text accessibilityRole="alert" style={{ color: colors.text }}>
          Invalid filters. Edit or clear filters to continue.
        </Text>
      </View>
    );
  if (!isOnline) {
    return (
      <View style={styles.emptyContainer}>
        <Ionicons
          name="cloud-offline-outline"
          size={64}
          color={colors.textSecondary}
        />
        <Text style={[styles.emptyTitle, { color: colors.text }]}>
          You're offline
        </Text>
        <Text style={[styles.emptySubtitle, { color: colors.textSecondary }]}>
          Connect to the internet to search products
        </Text>
      </View>
    );
  }

  if (isLoading) return <SearchLoadingCards colors={colors} />;

  // A failed search is never reported as "no results": it keeps the retry
  // path and the query input visible instead. When earlier pages already
  // loaded, the list stays visible and the failure surfaces as a footer.
  if (searchError && products.length === 0) {
    return (
      <SearchResultsErrorState
        colors={colors}
        committedQuery={committedQuery}
        isRetrying={isRetrying}
        onCategoryPress={onCategoryPress}
        onRetry={onRetry}
      />
    );
  }

  if (products.length === 0) {
    // The skip-ahead fetch can return an empty first page that still has a
    // next offset (leading ranked rows vanished mid-read). The results list
    // owns pagination, so rendering the dead-end empty state here would
    // strand the continuation: offer an explicit load-more action instead.
    if (hasMore) {
      return (
        <View style={styles.emptyContainer}>
          <Ionicons
            name="search-outline"
            size={64}
            color={colors.textSecondary}
          />
          <Text style={[styles.emptyTitle, { color: colors.text }]}>
            More results available
          </Text>
          <Text style={[styles.emptySubtitle, { color: colors.textSecondary }]}>
            The top results could not be shown, but more are available.
          </Text>
          <Pressable
            onPress={onRetryNextPage}
            style={[styles.retryButton, { backgroundColor: colors.primary }]}
            accessibilityRole="button"
            accessibilityLabel="Load more results"
          >
            <Text
              style={[
                styles.retryButtonText,
                { color: colors.primaryForeground },
              ]}
            >
              Load more results
            </Text>
          </Pressable>
        </View>
      );
    }
    return (
      <SearchResultsEmptyState
        categories={categories}
        colors={colors}
        committedQuery={committedQuery}
        hasActiveRefinements={
          refinements !== undefined && hasActiveSearchRefinements(refinements)
        }
        onCategoryPress={onCategoryPress}
      />
    );
  }

  // Result-set identity: remounts the list whenever the committed
  // query or any refinement changes. Without this, a cached query B
  // renders in the same FlashList instance (isLoading stays false) and
  // inherits A's scroll offset — landing the shopper mid-list, where a
  // retained near-end position can immediately fire onEndReached and
  // load page two. Returning from a product keeps the identity (and
  // the scroll position) because neither side changes.

  return (
    <SearchResultsList
      bottomSpace={contentBottomSpace}
      colors={colors}
      committedQuery={committedQuery}
      isLoadingMore={isLoadingMore}
      isNextPageError={isNextPageError}
      isRetrying={isRetrying}
      listError={searchError}
      onEndReached={onEndReached}
      onProductPress={onProductPress}
      onRetry={onRetry}
      onRetryNextPage={onRetryNextPage}
      products={products}
      resultsKey={resultsKey}
      totalCount={totalCount}
      onScroll={onScroll}
    />
  );
}
