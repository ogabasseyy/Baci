import { formatOrderItemDisplayName } from '@baci/shared';
import { Text, View } from 'react-native';
import { SPACING } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import type { AmendmentPreview } from '@/lib/paid-order-amendment-api';

export function PaidOrderChangeComparison({
  preview,
  money,
}: {
  preview: AmendmentPreview;
  money: (minor: number) => string;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        backgroundColor: colors.backgroundLight,
        borderColor: colors.border,
        borderWidth: 1,
        borderRadius: 16,
        padding: SPACING.lg,
        gap: SPACING.md,
      }}
    >
      {[preview.beforeLine, preview.afterLine].map((line, index) => (
        <View
          key={index === 0 ? 'original' : 'revised'}
          style={{ gap: SPACING.xs }}
        >
          <Text
            style={{
              color: index === 0 ? colors.textSecondary : colors.primary,
              fontSize: 13,
              fontWeight: '600',
            }}
          >
            {index === 0 ? 'Original item' : 'Replacement'}
          </Text>
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'baseline',
              gap: SPACING.sm,
              justifyContent: 'space-between',
            }}
          >
            <Text
              style={{
                color: colors.text,
                flexShrink: 1,
                fontSize: 16,
                fontWeight: '600',
              }}
            >
              {formatOrderItemDisplayName({
                baseName: line.name,
                variantName: line.variantName,
                condition: line.condition,
              })}{' '}
              × {line.quantity}
            </Text>
            <Text
              style={{
                color: colors.text,
                fontWeight: '600',
                fontVariant: ['tabular-nums'],
              }}
            >
              {money(line.unitPriceMinor)}
            </Text>
          </View>
        </View>
      ))}
      <View
        style={{
          backgroundColor: colors.primaryLight,
          borderRadius: 12,
          padding: SPACING.md,
        }}
      >
        <Text
          style={{
            color: colors.text,
            fontSize: 18,
            fontWeight: '700',
            fontVariant: ['tabular-nums'],
          }}
        >
          {preview.adjustmentMinor === 0
            ? 'Same price'
            : preview.adjustmentMinor > 0
              ? `Extra payment ${money(preview.adjustmentMinor)}`
              : `Refund owed ${money(-preview.adjustmentMinor)}`}
        </Text>
      </View>
    </View>
  );
}
