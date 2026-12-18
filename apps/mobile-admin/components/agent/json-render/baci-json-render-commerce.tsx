import type { MerchantAgentCatalog } from '@baci/shared/contracts';
import type { Components } from '@json-render/react-native';
import { Pressable, Text, View } from 'react-native';
import { useTheme } from '@/hooks/useTheme';
import { baciJsonRenderStyles as styles } from './baci-json-render-styles';
import {
  resolvePaymentBadgeTone,
  resolveToneColors,
} from './baci-json-render-tones';

type CommerceKeys =
  | 'MetricTile'
  | 'OrderItemTile'
  | 'ProductItemTile'
  | 'Callout'
  | 'ActionButton';

export const baciCommerceRenderComponents: Pick<
  Components<MerchantAgentCatalog>,
  CommerceKeys
> = {
  MetricTile: ({ props }) => {
    const { colors } = useTheme();
    const tone = resolveToneColors(colors, props.tone ?? 'primary');
    return (
      <View
        style={[
          styles.tile,
          { backgroundColor: colors.inputBg, borderColor: colors.border },
        ]}
      >
        <View style={styles.tileHeader}>
          <Text style={[styles.tileLabel, { color: colors.textSecondary }]}>
            {props.label}
          </Text>
          {props.badge ? (
            <View style={[styles.pill, { backgroundColor: tone.bg }]}>
              <Text style={[styles.pillText, { color: tone.fg }]}>
                {props.badge}
              </Text>
            </View>
          ) : null}
        </View>
        <Text style={[styles.tileValue, { color: colors.text }]}>
          {props.value}
        </Text>
        {props.sublabel ? (
          <Text style={[styles.tileSub, { color: colors.textSecondary }]}>
            {props.sublabel}
          </Text>
        ) : null}
      </View>
    );
  },

  OrderItemTile: ({ props, children }) => {
    const { colors } = useTheme();
    const payTone = resolveToneColors(
      colors,
      resolvePaymentBadgeTone(props.paymentStatus)
    );
    return (
      <View
        style={[
          styles.tile,
          { backgroundColor: colors.inputBg, borderColor: colors.border },
        ]}
      >
        <View style={styles.tileHeader}>
          <View style={styles.flexOne}>
            <Text style={[styles.itemTitle, { color: colors.text }]}>
              {props.orderNumber}
            </Text>
            <Text style={[styles.tileSub, { color: colors.textSecondary }]}>
              {props.customerName}
              {props.meta ? ` · ${props.meta}` : ''}
            </Text>
          </View>
          <Text style={[styles.itemAmount, { color: colors.text }]}>
            {props.totalLabel}
          </Text>
        </View>
        <View style={styles.badgeRow}>
          <View style={[styles.pill, { backgroundColor: payTone.bg }]}>
            <Text style={[styles.pillText, { color: payTone.fg }]}>
              {props.paymentStatus.replace('_', ' ')}
            </Text>
          </View>
          <View style={[styles.pill, { backgroundColor: colors.card }]}>
            <Text style={[styles.pillText, { color: colors.textSecondary }]}>
              {props.shippingStatus.replace('_', ' ')}
            </Text>
          </View>
        </View>
        {children}
      </View>
    );
  },

  ProductItemTile: ({ props, children }) => {
    const { colors } = useTheme();
    const tone = resolveToneColors(colors, props.statusTone ?? 'neutral');
    return (
      <View
        style={[
          styles.tile,
          { backgroundColor: colors.inputBg, borderColor: colors.border },
        ]}
      >
        <View style={styles.tileHeader}>
          <View style={styles.flexOne}>
            <Text style={[styles.itemTitle, { color: colors.text }]}>
              {props.name}
            </Text>
            {props.sku ? (
              <Text style={[styles.tileSub, { color: colors.textSecondary }]}>
                SKU: {props.sku}
              </Text>
            ) : null}
          </View>
          <Text style={[styles.itemAmount, { color: colors.text }]}>
            {props.priceLabel}
          </Text>
        </View>
        <View style={[styles.pill, { backgroundColor: tone.bg }]}>
          <Text style={[styles.pillText, { color: tone.fg }]}>
            {props.stockLabel}
          </Text>
        </View>
        {children}
      </View>
    );
  },

  Callout: ({ props }) => {
    const { colors } = useTheme();
    const tone = resolveToneColors(colors, props.tone ?? 'info');
    return (
      <View
        style={[
          styles.callout,
          { backgroundColor: tone.bg, borderColor: tone.fg },
        ]}
      >
        {props.title ? (
          <Text style={[styles.calloutTitle, { color: tone.fg }]}>
            {props.title}
          </Text>
        ) : null}
        <Text style={[styles.calloutMsg, { color: colors.text }]}>
          {props.message}
        </Text>
      </View>
    );
  },

  ActionButton: ({ props, emit }) => {
    const { colors } = useTheme();
    const variant = props.variant ?? 'secondary';
    const bg =
      variant === 'primary'
        ? colors.primary
        : variant === 'warning'
          ? colors.warningLight
          : variant === 'outline'
            ? colors.card
            : colors.primaryLight;
    const fg =
      variant === 'primary'
        ? colors.textOnPrimary
        : variant === 'warning'
          ? colors.warning
          : variant === 'outline'
            ? colors.text
            : colors.primary;

    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => emit('press')}
        style={({ pressed }) => [
          styles.actionBtn,
          {
            backgroundColor: bg,
            borderColor: variant === 'outline' ? colors.border : 'transparent',
            borderWidth: variant === 'outline' ? 1 : 0,
            opacity: pressed ? 0.8 : 1,
          },
        ]}
      >
        <Text style={[styles.actionBtnText, { color: fg }]}>{props.label}</Text>
      </Pressable>
    );
  },
};
