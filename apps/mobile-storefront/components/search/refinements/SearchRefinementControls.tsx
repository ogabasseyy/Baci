import {
  emptySearchRefinements,
  getSearchRefinementChips,
  parseSearchRefinements,
  SEARCH_SORT_OPTIONS,
  type SearchRefinements,
} from '@baci/shared/lib';
import { formatMoney } from '@baci/shared/money';
import Ionicons from '@react-native-vector-icons/ionicons';
import { useEffect, useRef, useState } from 'react';
import type { ScrollViewInstance } from 'react-native';
import {
  Modal,
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ShortcutTileBackdrop } from '@/components/storefront/ShortcutTileBackdrop';
import AppKeyboardContainer from '@/components/ui/AppKeyboardContainer';
import type Colors from '@/constants/Colors';
import { useKeyboard } from '@/hooks/use-keyboard';
import { SearchRefinementFields } from './SearchRefinementFields';
import { SearchRefinementToolbar } from './SearchRefinementToolbar';
import { styles } from './search-refinement-styles';

interface Props {
  onPanelOpenChange?: (open: boolean) => void;
  processors?: string[];
  conditions?: NonNullable<SearchRefinements['condition']>[];
  criteria: SearchRefinements;
  brands: string[];
  categories: { id: string; name: string }[];
  colors: (typeof Colors)['light'];
  onCommit: (next: SearchRefinements) => void;
  invalidFilters?: boolean;
  facetError?: string | null;
  onRetryFacets?: () => void;
  onPrepare?: () => SearchRefinements | null;
}
export function SearchRefinementControls({
  criteria,
  onPanelOpenChange,
  processors = [],
  conditions,
  brands,
  categories,
  colors,
  onCommit,
  facetError,
  invalidFilters,
  onRetryFacets,
  onPrepare,
}: Props) {
  const [panel, setPanel] = useState<'filters' | 'sort' | null>(null);
  useEffect(() => {
    onPanelOpenChange?.(panel !== null);
  }, [panel, onPanelOpenChange]);
  const [draft, setDraft] = useState(criteria);
  const [minimum, setMinimum] = useState('');
  const [maximum, setMaximum] = useState('');
  const [brandQuery, setBrandQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { dismissKeyboard } = useKeyboard();
  const scroll = useRef<ScrollViewInstance>(null);
  const positions = useRef<Record<string, number>>({});
  const group = useRef('category');
  const open = (next: 'filters' | 'sort', focus = 'price') => {
    const prepared = onPrepare ? onPrepare() : criteria;
    if (!prepared) return;
    dismissKeyboard();
    setDraft(prepared);
    setMinimum(prepared.minPrice?.toString() ?? '');
    setMaximum(prepared.maxPrice?.toString() ?? '');
    setBrandQuery('');
    setError(null);
    group.current = focus;
    setPanel(next);
  };
  const apply = () => {
    const parsed = parseSearchRefinements({
      brand: draft.brands,
      sort: draft.sort,
      category: draft.categoryId,
      condition: draft.condition,
      processor: draft.processor,
      minPrice: minimum,
      maxPrice: maximum,
      minRating: draft.minRating?.toString(),
    });
    if (!parsed.success) {
      setError(parsed.error);
      return;
    }
    setPanel(null);
    onCommit(parsed.data);
  };
  const labelStyle = { color: colors.text };
  const action = (
    label: string,
    onPress: () => void,
    selected = false,
    role: 'button' | 'checkbox' | 'radio' = 'button',
    key = label
  ) => {
    const isSortChoice = panel === 'sort' && role === 'radio';
    const labelColor =
      isSortChoice && selected ? colors.primaryForeground : colors.text;
    return (
      <Pressable
        key={key}
        accessibilityRole={role}
        accessibilityLabel={label}
        accessibilityState={
          role === 'button' ? { selected } : { checked: selected }
        }
        onPress={onPress}
        style={
          isSortChoice
            ? styles.puzzleChoice
            : [
                styles.choice,
                {
                  borderColor: selected ? colors.primary : colors.border,
                  backgroundColor: selected ? colors.muted : colors.card,
                },
              ]
        }
      >
        {isSortChoice && (
          <ShortcutTileBackdrop
            color={selected ? colors.primary : colors.input}
            shortEdgesOnly
            shortEdgeWidth={14}
          />
        )}
        <Text
          style={[isSortChoice && styles.headerDetail, { color: labelColor }]}
        >
          {selected && !isSortChoice ? '✓ ' : ''}
          {label}
        </Text>
        {selected && isSortChoice && (
          <Ionicons name="checkmark" size={20} color={labelColor} />
        )}
      </Pressable>
    );
  };
  const formatPrice = (price: number) =>
    formatMoney(price, 'NGN', { minimumFractionDigits: 0 });
  const chips = getSearchRefinementChips(criteria, categories, formatPrice);
  return (
    <>
      <SearchRefinementToolbar
        criteria={criteria}
        categories={categories}
        processors={processors}
        brands={brands}
        conditions={conditions}
        colors={colors}
        chipsCount={chips.length}
        filtersExpandedKey={panel === 'filters' ? group.current : null}
        onOpenSort={() => open('sort')}
        onOpenFilters={(focus) => open('filters', focus)}
      />
      {(chips.length > 0 || invalidFilters) && (
        <ScrollView
          accessibilityLabel="Applied filters"
          style={{ flexGrow: 0, maxHeight: 80 }}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chips}
        >
          {chips.map((chip) => {
            const label =
              chip.key === 'price' &&
              criteria.minPrice === undefined &&
              criteria.maxPrice !== undefined
                ? `Up to ${formatPrice(criteria.maxPrice)}`
                : chip.label;
            return (
              <Pressable
                key={chip.key}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${label} filter`}
                onPress={() => onCommit(chip.next)}
                style={[
                  styles.appliedPill,
                  {
                    backgroundColor: colors.primaryLowOpacity,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text style={[styles.headerDetail, labelStyle]}>{label}</Text>
                <Ionicons name="close" size={14} color={colors.icon} />
              </Pressable>
            );
          })}
          {(chips.length > 1 || invalidFilters) && (
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                onCommit({ ...emptySearchRefinements(), sort: criteria.sort })
              }
              style={[styles.appliedPill, { borderColor: 'transparent' }]}
            >
              <Text style={[styles.headerDetail, { color: colors.primary }]}>
                Clear all
              </Text>
            </Pressable>
          )}
        </ScrollView>
      )}
      {facetError && (
        <View style={styles.toolbar}>
          <Text style={labelStyle}>Filter options couldn’t load.</Text>
          {action('Retry filters', () => onRetryFacets?.())}
        </View>
      )}
      <Modal
        visible={panel !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setPanel(null)}
        onShow={() =>
          scroll.current?.scrollTo({
            y: positions.current[group.current] ?? 0,
            animated: false,
          })
        }
        accessibilityViewIsModal
      >
        <View style={styles.overlay}>
          <AppKeyboardContainer style={styles.keyboard}>
            <View
              testID="search-refinement-panel"
              style={[
                styles.panel,
                {
                  backgroundColor: colors.card,
                  paddingTop: 12,
                  paddingBottom: insets.bottom + 12,
                  maxHeight: height * 0.72,
                  height: panel === 'filters' ? height * 0.72 : undefined,
                },
              ]}
              accessibilityViewIsModal
            >
              <View style={styles.panelHeader}>
                <Text
                  accessibilityRole="header"
                  style={[styles.heading, labelStyle]}
                >
                  {panel === 'sort' ? 'Sort results' : 'Filters'}
                </Text>
                {action(panel === 'sort' ? 'Close sort' : 'Close filters', () =>
                  setPanel(null)
                )}
              </View>
              <ScrollView
                ref={scroll}
                style={styles.body}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.section}
              >
                {panel === 'sort' ? (
                  SEARCH_SORT_OPTIONS.map((option) =>
                    action(
                      option.label,
                      () => {
                        setPanel(null);
                        // Commit from the prepared draft, not the stale
                        // criteria prop: onPrepare may have committed a new
                        // query and reset refinements for it.
                        onCommit({ ...draft, sort: option.value });
                      },
                      draft.sort === option.value,
                      'radio'
                    )
                  )
                ) : (
                  <SearchRefinementFields
                    focusGroup={group.current}
                    {...{
                      brands,
                      conditions,
                      processors,
                      categories,
                      draft,
                      setDraft,
                      minimum,
                      maximum,
                      setMinimum,
                      setMaximum,
                      brandQuery,
                      setBrandQuery,
                      setError,
                      colors,
                      positions,
                      action,
                    }}
                  />
                )}
              </ScrollView>
              {panel === 'filters' && (
                <View style={[styles.footer, { borderColor: colors.border }]}>
                  {error && (
                    <Text accessibilityRole="alert" style={labelStyle}>
                      {error}
                    </Text>
                  )}
                  <View style={styles.footerActions}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Clear"
                      style={styles.footerAction}
                      onPress={() => {
                        setDraft({
                          ...emptySearchRefinements(),
                          sort: draft.sort,
                        });
                        setMinimum('');
                        setMaximum('');
                        setError(null);
                      }}
                    >
                      <Text
                        style={[
                          styles.footerLabel,
                          { color: colors.textSecondary },
                        ]}
                      >
                        Clear
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Apply filters"
                      onPress={apply}
                      style={[
                        styles.footerAction,
                        styles.footerPrimary,
                        { backgroundColor: colors.primary },
                      ]}
                    >
                      <Text
                        style={[
                          styles.footerLabel,
                          { color: colors.primaryForeground },
                        ]}
                      >
                        Apply filters
                      </Text>
                    </Pressable>
                  </View>
                </View>
              )}
            </View>
          </AppKeyboardContainer>
        </View>
      </Modal>
    </>
  );
}
