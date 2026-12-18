import { useEffect, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { RADIUS, SPACING } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import {
  type AmendmentReplacement,
  paidOrderAmendment,
} from '@/lib/paid-order-amendment-api';
import { PaidOrderChangeAction } from './PaidOrderChangeAction';

interface Props {
  orderId: string;
  lineId: string;
  currentName?: string;
  search: string;
  disabled: boolean;
  busy: boolean;
  onSearchChange: (search: string) => void;
  onSelect: (item: AmendmentReplacement) => void;
}

type SearchResult = {
  key: string;
  entries: AmendmentReplacement[];
  error?: string;
};

export function PaidOrderReplacementPicker({
  orderId,
  lineId,
  currentName,
  search,
  disabled,
  busy,
  onSearchChange,
  onSelect,
}: Props) {
  const { colors } = useTheme();
  const [result, setResult] = useState<SearchResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  const trimmed = search.trim();
  const suggestedTerm = currentName?.match(/[\p{L}\p{N}]{2,80}/u)?.[0] ?? '';
  const query = trimmed || suggestedTerm;
  const queryKey =
    !disabled && lineId && query.length >= 2
      ? JSON.stringify([orderId, lineId, query, attempt])
      : '';
  const currentResult = result?.key === queryKey ? result : null;

  useEffect(() => {
    if (!queryKey) return;
    const controller = new AbortController();
    const timer = setTimeout(
      () => {
        void (async () => {
          try {
            const entries = await paidOrderAmendment.search(
              orderId,
              lineId,
              query,
              controller.signal
            );
            if (!controller.signal.aborted)
              setResult({ key: queryKey, entries });
          } catch (error) {
            if (!controller.signal.aborted) {
              setResult({
                key: queryKey,
                entries: [],
                error:
                  error instanceof Error
                    ? error.message
                    : 'Could not load replacements.',
              });
            }
          }
        })();
      },
      trimmed ? 280 : 0
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [queryKey, orderId, lineId, query, trimmed]);

  return (
    <View style={{ gap: SPACING.xs }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: SPACING.md,
          backgroundColor: colors.backgroundLight,
          borderColor: colors.border,
          borderWidth: 1,
          borderRadius: RADIUS.lg,
          minHeight: 52,
          paddingHorizontal: SPACING.md,
        }}
      >
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ position: 'relative', width: 22, height: 22 }}
        >
          <View
            style={{
              position: 'absolute',
              top: 2,
              left: 2,
              width: 13,
              height: 13,
              borderRadius: 7,
              borderWidth: 2,
              borderColor: colors.textSecondary,
            }}
          />
          <View
            style={{
              position: 'absolute',
              width: 8,
              height: 2,
              backgroundColor: colors.textSecondary,
              top: 15,
              left: 12,
              transform: [{ rotate: '45deg' }],
            }}
          />
        </View>
        <TextInput
          accessibilityLabel="Find a replacement"
          placeholder="Search products or SKU"
          placeholderTextColor={colors.textSecondary}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          value={search}
          maxLength={80}
          editable={!disabled && !busy}
          onChangeText={onSearchChange}
          style={{
            flex: 1,
            minHeight: 48,
            paddingVertical: SPACING.sm,
            color: colors.text,
            fontSize: 16,
          }}
        />
      </View>

      {!disabled && (
        <View
          style={{
            backgroundColor: colors.backgroundLight,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: RADIUS.lg,
            overflow: 'hidden',
          }}
        >
          <Text
            accessibilityRole="header"
            style={{
              color: colors.textSecondary,
              fontSize: 13,
              fontWeight: '600',
              paddingHorizontal: SPACING.md,
              paddingVertical: SPACING.sm,
            }}
          >
            {trimmed
              ? currentResult && !currentResult.error
                ? 'Search results'
                : 'Catalog search'
              : 'Suggested replacements'}
          </Text>
          {currentResult?.entries.map((item) => {
            const [name, ...details] = item.label.split(' · ');
            return (
              <PaidOrderChangeAction
                key={`${item.kind}:${item.id}`}
                accessibilityLabel={item.label}
                label={name || item.label}
                detail={details.join(' · ')}
                variant="result"
                disabled={busy}
                onPress={() => onSelect(item)}
              />
            );
          })}
          {currentResult?.error ? (
            <View style={{ paddingHorizontal: SPACING.md }}>
              <Text
                accessibilityLiveRegion="polite"
                style={{ color: colors.textSecondary }}
              >
                {currentResult.error}
              </Text>
              <PaidOrderChangeAction
                label="Retry search"
                variant="quiet"
                onPress={() => setAttempt(attempt + 1)}
                disabled={busy}
              />
            </View>
          ) : !currentResult?.entries.length ? (
            <Text
              accessibilityLiveRegion="polite"
              style={{
                color: colors.textSecondary,
                paddingHorizontal: SPACING.md,
                paddingBottom: SPACING.md,
              }}
            >
              {!queryKey
                ? 'Enter at least 2 characters.'
                : !currentResult
                  ? trimmed
                    ? 'Searching…'
                    : 'Finding suggestions…'
                  : trimmed
                    ? 'No matches. Try a different name or SKU.'
                    : 'Search the catalog to find other eligible replacements.'}
            </Text>
          ) : null}
        </View>
      )}
    </View>
  );
}
