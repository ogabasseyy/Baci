import Ionicons, {
  type IoniconsIconName,
} from '@react-native-vector-icons/ionicons';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type Colors from '@/constants/Colors';
import type { Category } from '@/types/product';

const categoryShortcuts: Array<{
  slugs: string[];
  icon: IoniconsIconName;
}> = [
  {
    slugs: ['smartphones', 'phones', 'mobile-phones'],
    icon: 'phone-portrait-outline',
  },
  { slugs: ['laptops', 'computers'], icon: 'laptop-outline' },
  { slugs: ['tablets'], icon: 'tablet-portrait-outline' },
  { slugs: ['audio', 'audio-devices', 'headphones'], icon: 'headset-outline' },
  { slugs: ['gaming', 'game-consoles'], icon: 'game-controller-outline' },
  { slugs: ['wearables', 'smartwatches'], icon: 'watch-outline' },
  { slugs: ['accessories'], icon: 'shapes-outline' },
];

interface SearchDiscoveryProps {
  bottomSpace: number;
  categories: Category[];
  colors: (typeof Colors)['light'];
  onCategoryPress: (slug: string) => void;
  onClearRecentSearches?: () => void;
  onRecentSearch: (query: string) => void;
  recentSearches: string[];
}

export function SearchDiscovery({
  bottomSpace,
  categories,
  colors,
  onCategoryPress,
  onClearRecentSearches,
  onRecentSearch,
  recentSearches,
}: SearchDiscoveryProps) {
  const [showAllCategories, setShowAllCategories] = useState(false);
  const uniqueSearches = new Map<string, string>();
  for (const search of recentSearches) {
    const term = search.trim();
    const key = term.toLowerCase();
    if (key && !uniqueSearches.has(key)) uniqueSearches.set(key, term);
  }
  const categoryBySlug = new Map(
    categories.map((category) => [category.slug, category])
  );
  const shortcuts = categoryShortcuts.flatMap(({ slugs, icon }) => {
    const category = slugs
      .map((slug) => categoryBySlug.get(slug))
      .find(Boolean);
    return category ? [{ category, icon }] : [];
  });
  const shortcutSlugs = new Set(shortcuts.map(({ category }) => category.slug));
  const orderedCategories = [
    ...shortcuts,
    ...categories
      .filter(({ slug }) => !shortcutSlugs.has(slug))
      .map((category) => ({ category, icon: 'grid-outline' as const })),
  ];
  const visibleCategories = showAllCategories
    ? orderedCategories
    : orderedCategories.slice(0, 4);

  return (
    <ScrollView
      testID="search-discovery-scroll"
      style={styles.container}
      contentContainerStyle={{ paddingBottom: bottomSpace }}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {uniqueSearches.size > 0 && (
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text
              accessibilityRole="header"
              style={[styles.title, { color: colors.text }]}
            >
              Recent searches
            </Text>
            {onClearRecentSearches && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear recent searches"
                onPress={onClearRecentSearches}
                style={styles.clearButton}
              >
                <Text
                  style={[styles.clearText, { color: colors.textSecondary }]}
                >
                  Clear
                </Text>
              </Pressable>
            )}
          </View>
          <ScrollView
            horizontal
            contentContainerStyle={styles.recentRow}
            keyboardShouldPersistTaps="handled"
            showsHorizontalScrollIndicator={false}
          >
            {Array.from(uniqueSearches, ([key, search]) => (
              <View key={key} style={styles.recentCell}>
                <Pressable
                  onPress={() => onRecentSearch(search)}
                  accessibilityRole="button"
                  accessibilityLabel={`Recent search: ${search}`}
                >
                  <View
                    style={[
                      styles.recent,
                      {
                        backgroundColor: colors.muted,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <Ionicons
                      name="time-outline"
                      size={16}
                      color={colors.icon}
                    />
                    <Text
                      numberOfLines={1}
                      style={[styles.recentText, { color: colors.text }]}
                    >
                      {search}
                    </Text>
                  </View>
                </Pressable>
              </View>
            ))}
          </ScrollView>
        </View>
      )}
      {visibleCategories.length > 0 && (
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text
              accessibilityRole="header"
              style={[styles.title, { color: colors.text }]}
            >
              Explore categories
            </Text>
            {orderedCategories.length > 4 && (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: showAllCategories }}
                onPress={() => setShowAllCategories(!showAllCategories)}
                style={styles.clearButton}
              >
                <Text
                  style={[styles.clearText, { color: colors.textSecondary }]}
                >
                  {showAllCategories ? 'Show fewer' : 'View all categories'}
                </Text>
              </Pressable>
            )}
          </View>
          <View style={styles.grid}>
            {visibleCategories.map(({ category, icon }) => (
              <View key={category.slug} style={styles.categoryCell}>
                <Pressable
                  onPress={() => onCategoryPress(category.slug)}
                  accessibilityRole="button"
                  accessibilityLabel={`Category: ${category.name}`}
                >
                  <View
                    style={[
                      styles.category,
                      {
                        backgroundColor: colors.card,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.iconTile,
                        { backgroundColor: colors.muted },
                      ]}
                    >
                      <Ionicons name={icon} size={20} color={colors.primary} />
                    </View>
                    <Text style={[styles.categoryText, { color: colors.text }]}>
                      {category.name}
                    </Text>
                    <Ionicons
                      name="chevron-forward"
                      size={14}
                      color={colors.icon}
                    />
                  </View>
                </Pressable>
              </View>
            ))}
          </View>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: 16 },
  section: { marginTop: 12, marginBottom: 8, gap: 8 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
  },
  title: { fontSize: 19, fontWeight: '700' },
  clearButton: {
    minHeight: 44,
    paddingHorizontal: 4,
    justifyContent: 'center',
  },
  clearText: { fontSize: 14, fontWeight: '600' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  recentRow: { gap: 8 },
  recentCell: { maxWidth: 250 },
  categoryCell: { width: '48.5%' },
  recent: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    gap: 7,
  },
  recentText: { fontSize: 14, fontWeight: '500', flexShrink: 1 },
  category: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 64,
    padding: 8,
    borderWidth: 1,
    borderRadius: 16,
    gap: 8,
  },
  iconTile: {
    height: 34,
    width: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryText: { flex: 1, fontSize: 14, fontWeight: '600' },
});
