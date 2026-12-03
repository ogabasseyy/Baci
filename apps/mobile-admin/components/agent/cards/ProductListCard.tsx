import type {
  ProductListItem,
  ProductListOutput,
} from '@baci/shared/contracts';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { RADIUS, SPACING } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';

interface ProductListCardProps {
  data: ProductListOutput;
  onQuickPrompt: (prompt: string) => void;
  onDismissSheet: () => void;
}

function formatProductPrice(amount: number, currency: string): string {
  return `${currency} ${amount.toLocaleString(undefined, {
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function stockBadgeLabel(
  item: ProductListItem,
  branchName: string | null
): string {
  if (item.trackingMode === 'unmanaged') {
    return 'Untracked';
  }
  if (
    item.trackingMode === 'serialized_strict' ||
    item.trackingMode === 'serialized_then_unlimited'
  ) {
    const scopeText =
      item.stockScope === 'branch' && branchName
        ? branchName
        : item.stockScope === 'branch'
          ? 'Branch'
          : 'Store-wide';
    const totalSuffix =
      item.stockScope === 'branch' && item.totalMerchantUnits !== null
        ? ` (${item.totalMerchantUnits} total)`
        : '';
    return `${item.availableStock ?? 0} units · ${scopeText}${totalSuffix}`;
  }
  return `${item.availableStock ?? 0} in stock · Store-wide`;
}

export function ProductListCard({
  data,
  onQuickPrompt,
  onDismissSheet,
}: ProductListCardProps) {
  const { colors } = useTheme();

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.border },
      ]}
    >
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.text }]}>
          {data.lowStockOnly ? 'Low Stock Products' : 'Products'} (
          {data.items.length})
        </Text>
        <Text style={[styles.scope, { color: colors.primary }]}>
          {data.scope === 'branch' && data.branchName
            ? data.branchName
            : 'Store-wide'}
        </Text>
      </View>

      {data.items.length === 0 ? (
        <Text style={[styles.empty, { color: colors.textSecondary }]}>
          No matching products found.
        </Text>
      ) : (
        data.items.slice(0, 8).map((item) => {
          const isSerialized =
            item.trackingMode === 'serialized_strict' ||
            item.trackingMode === 'serialized_then_unlimited';
          const openEditor = () => {
            onDismissSheet();
            router.push({
              pathname: '/(admin)/product/[id]',
              params: { id: item.id },
            });
          };

          return (
            <View
              key={item.id}
              style={[styles.row, { borderTopColor: colors.border }]}
            >
              <View style={styles.topRow}>
                <Text style={[styles.name, { color: colors.text }]}>
                  {item.name}
                </Text>
                <Text style={[styles.price, { color: colors.text }]}>
                  {formatProductPrice(item.price, item.currency)}
                </Text>
              </View>
              <Text style={[styles.meta, { color: colors.textSecondary }]}>
                {stockBadgeLabel(item, data.branchName)}
                {item.status !== 'active' ? ` · ${item.status}` : ''}
              </Text>
              <View style={styles.actions}>
                {item.requiresProductEditor ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={openEditor}
                    style={[
                      styles.btn,
                      { backgroundColor: colors.primaryLight },
                    ]}
                  >
                    <Text style={[styles.btnText, { color: colors.primary }]}>
                      Open Editor
                    </Text>
                  </Pressable>
                ) : isSerialized ? (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      onPress={openEditor}
                      style={[
                        styles.btn,
                        { backgroundColor: colors.warningLight },
                      ]}
                    >
                      <Text style={[styles.btnText, { color: colors.warning }]}>
                        Manage Units
                      </Text>
                    </Pressable>
                    {item.canQuickPriceEdit && (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() =>
                          onQuickPrompt(
                            `Update the price of ${item.name} (${item.id})`
                          )
                        }
                        style={[
                          styles.btn,
                          { backgroundColor: colors.inputBg },
                        ]}
                      >
                        <Text style={[styles.btnText, { color: colors.text }]}>
                          Edit Price
                        </Text>
                      </Pressable>
                    )}
                  </>
                ) : item.trackingMode === 'unmanaged' ? (
                  <>
                    <View
                      style={[styles.btn, { backgroundColor: colors.inputBg }]}
                    >
                      <Text
                        style={[
                          styles.btnText,
                          { color: colors.textSecondary },
                        ]}
                      >
                        Untracked
                      </Text>
                    </View>
                    {item.canQuickPriceEdit && (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() =>
                          onQuickPrompt(
                            `Update the price of ${item.name} (${item.id})`
                          )
                        }
                        style={[
                          styles.btn,
                          { backgroundColor: colors.primaryLight },
                        ]}
                      >
                        <Text
                          style={[styles.btnText, { color: colors.primary }]}
                        >
                          Edit Price
                        </Text>
                      </Pressable>
                    )}
                  </>
                ) : (
                  <>
                    {item.canQuickRestock && (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() =>
                          onQuickPrompt(
                            `Propose restocking ${item.name} (${item.id}) to ${(item.availableStock ?? 0) + 5} units`
                          )
                        }
                        style={[
                          styles.btn,
                          { backgroundColor: colors.successLight },
                        ]}
                      >
                        <Text
                          style={[styles.btnText, { color: colors.success }]}
                        >
                          Restock +5
                        </Text>
                      </Pressable>
                    )}
                    <Pressable
                      accessibilityRole="button"
                      onPress={openEditor}
                      style={[styles.btn, { backgroundColor: colors.inputBg }]}
                    >
                      <Text style={[styles.btnText, { color: colors.text }]}>
                        Open
                      </Text>
                    </Pressable>
                  </>
                )}
              </View>
            </View>
          );
        })
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.md,
    gap: SPACING.xs,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  title: { fontSize: 15, fontWeight: '700' },
  scope: { fontSize: 11, fontWeight: '600' },
  empty: { fontSize: 13 },
  row: { borderTopWidth: 1, paddingTop: SPACING.xs, gap: 4 },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  name: { fontSize: 13, fontWeight: '600', flex: 1 },
  price: { fontSize: 13, fontWeight: '700' },
  meta: { fontSize: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.xs },
  btn: {
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
  },
  btnText: { fontSize: 12, fontWeight: '600' },
});
