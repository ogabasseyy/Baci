import {
  getSearchQuickFilterGroups,
  SEARCH_SORT_OPTIONS,
  type SearchRefinements,
} from '@baci/shared/lib';
import Ionicons from '@react-native-vector-icons/ionicons';
import { Pressable, ScrollView, Text } from 'react-native';
import { ShortcutTileBackdrop } from '@/components/storefront/ShortcutTileBackdrop';
import type Colors from '@/constants/Colors';
import { styles } from './search-refinement-styles';

interface SearchRefinementToolbarProps {
  criteria: SearchRefinements;
  categories: { id: string; name: string }[];
  processors: string[];
  brands: string[];
  conditions?: NonNullable<SearchRefinements['condition']>[];
  colors: (typeof Colors)['light'];
  chipsCount: number;
  filtersExpandedKey: string | null;
  onOpenSort: () => void;
  onOpenFilters: (focus?: string) => void;
}

export function SearchRefinementToolbar({
  criteria,
  categories,
  processors,
  brands,
  conditions,
  colors,
  chipsCount,
  filtersExpandedKey,
  onOpenSort,
  onOpenFilters,
}: SearchRefinementToolbarProps) {
  const choiceCounts: Record<string, number | undefined> = {
    brand: brands.length,
    condition: conditions?.length,
    processor: processors.length,
  };
  const quickGroups = getSearchQuickFilterGroups(
    criteria,
    categories,
    processors
  ).filter(({ key, active }) => active || (choiceCounts[key] ?? 2) > 1);
  const sortLabel = SEARCH_SORT_OPTIONS.find(
    (option) => option.value === criteria.sort
  )?.label;
  const sortActive = criteria.sort !== 'relevance';
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.quick}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Filters"
        accessibilityValue={
          chipsCount ? { text: `${chipsCount} applied` } : undefined
        }
        onPress={() => onOpenFilters()}
        style={styles.quickChip}
      >
        <ShortcutTileBackdrop color={colors.primary} shortEdgesOnly />
        <Ionicons
          name="options-outline"
          size={17}
          color={colors.primaryForeground}
        />
        <Text
          style={[styles.headerDetail, { color: colors.primaryForeground }]}
        >
          Filters
        </Text>
        {chipsCount > 0 && (
          <Text
            style={[
              styles.filterCount,
              {
                backgroundColor: colors.primaryForeground,
                color: colors.primary,
              },
            ]}
          >
            {chipsCount}
          </Text>
        )}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Sort"
        accessibilityValue={{ text: sortLabel }}
        onPress={onOpenSort}
        style={styles.quickChip}
      >
        <ShortcutTileBackdrop color={colors.input} shortEdgesOnly />
        <Ionicons name="swap-vertical-outline" size={17} color={colors.icon} />
        <Text
          numberOfLines={1}
          style={[styles.headerDetail, { color: colors.text }]}
        >
          {sortActive ? sortLabel : 'Sort'}
        </Text>
      </Pressable>
      {quickGroups.map(({ label, key, active }) => (
        <Pressable
          key={key}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{
            selected: active,
            expanded: filtersExpandedKey === key,
          }}
          onPress={() => onOpenFilters(key)}
          style={styles.quickChip}
        >
          <ShortcutTileBackdrop color={colors.input} shortEdgesOnly />
          <Text
            style={[
              styles.headerDetail,
              { color: active ? colors.primary : colors.text },
            ]}
          >
            {label}
          </Text>
          <Ionicons
            name="chevron-down"
            size={12}
            color={active ? colors.primary : colors.icon}
          />
        </Pressable>
      ))}
    </ScrollView>
  );
}
