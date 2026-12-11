import { MAX_SEARCH_ASSISTANCE_QUERY_LENGTH } from '@baci/shared/lib';
import Ionicons from '@react-native-vector-icons/ionicons';
import { type ReactNode, useEffect, useRef } from 'react';
import type { TextInputInstance } from 'react-native';
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AppKeyboardDock from '@/components/ui/AppKeyboardDock';
import type Colors from '@/constants/Colors';
import { BRAND } from '@/constants/Colors';
import {
  MAX_SEARCH_QUERY_LENGTH,
  MIN_SEARCH_QUERY_LENGTH,
} from '@/constants/search';
import {
  getSearchHintLabel,
  isSearchableQuery,
} from '@/hooks/is-searchable-query';
import styles from './search-screen.styles';

interface SearchResultsHeaderProps {
  suggestions?: ReactNode;
  onBottomSpaceChange?: (height: number) => void;
  showBackButton?: boolean;
  autoFocus?: boolean;
  availableHeight?: number;
  colors: (typeof Colors)['light'];
  onBack: () => void;
  onClearQuery: () => void;
  onQueryChange: (query: string) => void;
  onSubmitQuery: () => void;
  query: string;
  followUp?: {
    term: string;
    text: string;
    canSend: boolean;
    onEdit: () => void;
    onChange: (value: string) => void;
    onSend: () => void;
  };
  showMinLengthHint?: boolean;
  catalogActivity?: { committedQuery: string; isLoading: boolean };
}

export default function SearchResultsHeader({
  suggestions,
  onBottomSpaceChange,
  showBackButton = true,
  autoFocus,
  availableHeight = 0,
  colors,
  onBack,
  onClearQuery,
  onQueryChange,
  onSubmitQuery,
  query,
  followUp,
  showMinLengthHint = false,
  catalogActivity,
}: SearchResultsHeaderProps) {
  const insets = useSafeAreaInsets();
  const inputRef = useRef<TextInputInstance>(null);
  const focused = useRef(false);
  useEffect(() => {
    if (!autoFocus || focused.current) return;
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
      focused.current = true;
    });
    return () => cancelAnimationFrame(frame);
  }, [autoFocus]);
  // The rejection reason depends on the current input: normalization-empty
  // input like "!!" already satisfies the length rule, so the length-only
  // message would tell the shopper to type characters they already typed.
  const typedQuery = query.trim();
  const hintLabel = getSearchHintLabel(typedQuery);
  const isSearching =
    catalogActivity &&
    typedQuery.length >= MIN_SEARCH_QUERY_LENGTH &&
    isSearchableQuery(typedQuery) &&
    (catalogActivity.isLoading ||
      typedQuery !== catalogActivity.committedQuery.trim());
  return (
    <AppKeyboardDock
      availableHeight={availableHeight}
      onBottomSpaceChange={onBottomSpaceChange}
      bottomInset={insets.bottom}
    >
      <View style={{ backgroundColor: colors.background }}>
        {suggestions}
        <View style={styles.header}>
          {showBackButton && (
            <Pressable
              onPress={onBack}
              style={styles.backButton}
              accessibilityRole="button"
              accessibilityLabel="Go back"
            >
              <Ionicons name="arrow-back" size={24} color={colors.text} />
            </Pressable>
          )}
          <View
            testID="search-input-outline"
            style={[
              styles.searchInputContainer,
              followUp && styles.followUpContainer,
              {
                backgroundColor: colors.muted,
                borderColor: BRAND.primary,
                borderWidth: 2,
              },
            ]}
          >
            {followUp && (
              <View
                style={[
                  styles.searchTag,
                  { backgroundColor: colors.card, borderColor: colors.border },
                ]}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Edit search: ${followUp.term}`}
                  onPress={() => {
                    followUp.onEdit();
                    inputRef.current?.focus();
                  }}
                  style={styles.tagEdit}
                >
                  <Text
                    numberOfLines={1}
                    style={{ color: colors.text, fontWeight: '600' }}
                  >
                    {followUp.term}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Start a new search"
                  onPress={() => {
                    onClearQuery();
                    inputRef.current?.focus();
                  }}
                  style={styles.tagClear}
                >
                  <Ionicons
                    name="close-outline"
                    size={17}
                    color={colors.icon}
                  />
                </Pressable>
              </View>
            )}
            <View style={styles.composeRow}>
              <View style={{ width: 18, height: 18, justifyContent: 'center' }}>
                {isSearching && !followUp ? (
                  <ActivityIndicator
                    size={18}
                    color={BRAND.primary}
                    accessibilityLabel="Searching catalog"
                  />
                ) : (
                  <Ionicons
                    name={followUp ? 'sparkles-outline' : 'search-outline'}
                    size={18}
                    color={colors.icon}
                  />
                )}
              </View>
              <TextInput
                ref={inputRef}
                style={[styles.searchInput, { color: colors.text }]}
                accessibilityLabel={
                  followUp ? 'Ask about these results' : 'Search products'
                }
                placeholder={
                  followUp
                    ? 'Ask about these results…'
                    : 'Search or ask a question…'
                }
                placeholderTextColor={colors.placeholder}
                value={followUp ? followUp.text : query}
                onChangeText={followUp?.onChange ?? onQueryChange}
                onSubmitEditing={followUp?.onSend ?? onSubmitQuery}
                returnKeyType={followUp ? 'send' : 'search'}
                submitBehavior={followUp ? 'submit' : undefined}
                maxLength={
                  followUp
                    ? MAX_SEARCH_ASSISTANCE_QUERY_LENGTH
                    : MAX_SEARCH_QUERY_LENGTH
                }
                autoCapitalize="none"
                autoCorrect={false}
              />
              {followUp ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Send follow-up"
                  accessibilityState={{ disabled: !followUp.canSend }}
                  disabled={!followUp.canSend}
                  style={styles.sendFollowUp}
                  onPress={followUp.onSend}
                >
                  <Ionicons
                    name="arrow-up-circle"
                    size={26}
                    color={
                      followUp.canSend ? BRAND.primary : colors.placeholder
                    }
                  />
                </Pressable>
              ) : query.length > 0 ? (
                <Pressable
                  onPress={onClearQuery}
                  accessibilityRole="button"
                  accessibilityLabel="Clear search"
                >
                  <Ionicons name="close-circle" size={18} color={colors.icon} />
                </Pressable>
              ) : null}
            </View>
          </View>
        </View>
        {showMinLengthHint && !followUp ? (
          <View
            style={styles.hintContainer}
            accessibilityLiveRegion="polite"
            accessibilityLabel={hintLabel}
          >
            <Text style={[styles.hintText, { color: colors.textSecondary }]}>
              {hintLabel}
            </Text>
          </View>
        ) : null}
      </View>
    </AppKeyboardDock>
  );
}
