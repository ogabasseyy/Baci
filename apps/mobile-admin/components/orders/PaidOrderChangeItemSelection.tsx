import { formatOrderItemDisplayName } from '@baci/shared';
import { Text, View } from 'react-native';
import { SPACING } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import type { AmendmentReplacement } from '@/lib/paid-order-amendment-api';
import { createPaidOrderChangeActionRenderer } from './createPaidOrderChangeActionRenderer';
import type { OrderDetailsItem } from './order-details.types';
import { PaidOrderReplacementPicker } from './PaidOrderReplacementPicker';

export function PaidOrderChangeItemSelection({
  orderId,
  items,
  lineId,
  search,
  busy,
  disabled,
  onLineChange,
  onSearchChange,
  onSelect,
}: {
  orderId: string;
  items: Pick<
    OrderDetailsItem,
    'id' | 'name' | 'variant_name' | 'condition' | 'display_condition'
  >[];
  lineId: string;
  search: string;
  busy: boolean;
  disabled: boolean;
  onLineChange: (lineId: string) => void;
  onSearchChange: (search: string) => void;
  onSelect: (replacement: AmendmentReplacement) => void;
}) {
  const { colors } = useTheme();
  const action = createPaidOrderChangeActionRenderer(busy);
  const currentItem = items.find((item) => item.id === lineId);
  return (
    <>
      {items.length === 1 && currentItem ? (
        <View
          style={{
            backgroundColor: colors.backgroundLight,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: 14,
            padding: SPACING.md,
            gap: SPACING.xs,
          }}
        >
          <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
            Current item
          </Text>
          <Text
            style={{
              color: colors.text,
              fontSize: 16,
              fontWeight: '600',
            }}
          >
            {formatOrderItemDisplayName({
              baseName: currentItem.name,
              variantName: currentItem.variant_name,
              condition: currentItem.display_condition ?? currentItem.condition,
            })}
          </Text>
        </View>
      ) : null}
      {items.length > 1 ? (
        <Text
          style={{
            color: colors.text,
            fontSize: 15,
            fontWeight: '600',
          }}
        >
          Which item are you replacing?
        </Text>
      ) : null}
      {items.length > 1 &&
        items.map((item) =>
          action(
            formatOrderItemDisplayName({
              baseName: item.name,
              variantName: item.variant_name,
              condition: item.display_condition ?? item.condition,
            }),
            () => onLineChange(item.id),
            disabled,
            lineId === item.id,
            item.id
          )
        )}
      <PaidOrderReplacementPicker
        orderId={orderId}
        lineId={lineId}
        currentName={currentItem?.name}
        search={search}
        disabled={disabled}
        busy={busy}
        onSearchChange={onSearchChange}
        onSelect={onSelect}
      />
    </>
  );
}
