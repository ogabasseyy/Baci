import type { NegotiationCartLine } from '@baci/shared';
import Ionicons from '@react-native-vector-icons/ionicons';
import { Pressable, Text, View } from 'react-native';
import { formatCurrency } from '@/lib/utils';
import { formatNegotiationItemMeta } from './format-negotiation-item-meta';
import { negotiationCardStyles as styles } from './NegotiationCard.styles';
import { NegotiationItemMetaChips } from './NegotiationItemMetaChips';

interface NegotiationCartSnapshotColors {
  backgroundLight: string;
  border: string;
  text: string;
  textSecondary: string;
}

interface NegotiationCartSnapshotProps {
  cartSnapshot: NegotiationCartLine[];
  colors: NegotiationCartSnapshotColors;
  expanded: boolean;
  currency?: string;
  negotiationId: string;
  onToggleCart: (id: string) => void;
}

function buildCartToggleLabel(count: number, expanded: boolean) {
  if (expanded) {
    return {
      accessibilityLabel: 'Hide cart items',
      visibleLabel: 'Hide items',
    };
  }

  const itemWord = count === 1 ? 'item' : 'items';
  return {
    accessibilityLabel: `View ${count} cart ${itemWord}`,
    visibleLabel: `View ${count} ${itemWord}`,
  };
}

function formatCartLineMeta(line: NegotiationCartLine) {
  return formatNegotiationItemMeta({
    name: line.name,
    variant_name: line.variant_name,
    condition: line.condition,
  });
}

export function NegotiationCartSnapshot({
  cartSnapshot,
  colors,
  expanded,
  currency = 'NGN',
  negotiationId,
  onToggleCart,
}: NegotiationCartSnapshotProps) {
  const toggleLabel = buildCartToggleLabel(cartSnapshot.length, expanded);

  return (
    <View style={styles.cartSection}>
      <Pressable
        style={styles.cartToggle}
        onPress={() => onToggleCart(negotiationId)}
        accessibilityRole="button"
        accessibilityLabel={toggleLabel.accessibilityLabel}
      >
        <Ionicons name="cart-outline" size={16} color={colors.textSecondary} />
        <Text style={[styles.cartToggleText, { color: colors.textSecondary }]}>
          {toggleLabel.visibleLabel}
        </Text>
        <Ionicons
          name={expanded ? 'chevron-up' : 'chevron-down'}
          size={16}
          color={colors.textSecondary}
        />
      </Pressable>

      {expanded ? (
        <View style={[styles.cartItems, { borderTopColor: colors.border }]}>
          {cartSnapshot.map((line, index) => {
            const lineTotal = line.price * line.quantity;
            const lineMeta = formatCartLineMeta(line);
            const lineVariantKey =
              line.variant_id ?? line.variant_name ?? 'base';
            const lineKey = `${line.product_id}-${lineVariantKey}-${line.name}-${line.quantity}-${line.price}-${line.condition ?? 'any'}-${index}`;
            return (
              <View key={lineKey} style={styles.cartLine}>
                <Text
                  style={[styles.cartLineQty, { color: colors.textSecondary }]}
                >
                  {line.quantity}×
                </Text>
                <View style={styles.cartLineBody}>
                  <Text
                    style={[styles.cartLineName, { color: colors.text }]}
                    numberOfLines={2}
                  >
                    {line.name}
                  </Text>
                  {lineMeta ? (
                    <NegotiationItemMetaChips
                      colors={colors}
                      compact={true}
                      metadata={lineMeta}
                    />
                  ) : null}
                </View>
                <Text style={[styles.cartLinePrice, { color: colors.text }]}>
                  {formatCurrency(
                    lineTotal,
                    {
                      minimumFractionDigits: Number.isInteger(lineTotal)
                        ? 0
                        : 2,
                    },
                    currency
                  )}
                </Text>
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}
