import { merchantAgentCatalog } from '@baci/shared/contracts';
import { type Components, defineRegistry } from '@json-render/react-native';
import { Text, View } from 'react-native';
import { SPACING } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { baciCommerceRenderComponents } from './baci-json-render-commerce';
import { baciJsonRenderStyles as styles } from './baci-json-render-styles';
import {
  resolveTextToneColor,
  resolveToneColors,
} from './baci-json-render-tones';

const JUSTIFY_MAP = {
  start: 'flex-start',
  between: 'space-between',
  end: 'flex-end',
} as const;

const HEADING_SIZE_MAP = {
  sm: 14,
  md: 16,
  lg: 18,
} as const;

const components: Components<typeof merchantAgentCatalog> = {
  ...baciCommerceRenderComponents,

  Card: ({ props, children }) => {
    const { colors } = useTheme();
    const badgeTone = resolveToneColors(colors, props.badgeTone);
    return (
      <View
        style={[
          styles.card,
          { backgroundColor: colors.card, borderColor: colors.border },
        ]}
      >
        {(props.title || props.badge) && (
          <View style={styles.cardHeader}>
            <View style={styles.cardHeaderTitles}>
              {props.title ? (
                <Text style={[styles.cardTitle, { color: colors.text }]}>
                  {props.title}
                </Text>
              ) : null}
              {props.subtitle ? (
                <Text
                  style={[styles.cardSubtitle, { color: colors.textSecondary }]}
                >
                  {props.subtitle}
                </Text>
              ) : null}
            </View>
            {props.badge ? (
              <View style={[styles.pill, { backgroundColor: badgeTone.bg }]}>
                <Text style={[styles.pillText, { color: badgeTone.fg }]}>
                  {props.badge}
                </Text>
              </View>
            ) : null}
          </View>
        )}
        {children}
      </View>
    );
  },

  Column: ({ props, children }) => (
    <View style={[styles.column, { gap: props.gap ?? SPACING.xs }]}>
      {children}
    </View>
  ),

  Row: ({ props, children }) => (
    <View
      style={[
        styles.row,
        {
          gap: props.gap ?? SPACING.xs,
          justifyContent: JUSTIFY_MAP[props.justify ?? 'start'],
          flexWrap: props.wrap === false ? 'nowrap' : 'wrap',
        },
      ]}
    >
      {children}
    </View>
  ),

  Divider: ({ props }) => {
    const { colors } = useTheme();
    return (
      <View
        style={[
          styles.divider,
          {
            backgroundColor: colors.border,
            marginVertical: props.margin ?? 4,
          },
        ]}
      />
    );
  },

  Heading: ({ props }) => {
    const { colors } = useTheme();
    return (
      <Text
        style={[
          styles.heading,
          {
            color: colors.text,
            fontSize: HEADING_SIZE_MAP[props.size ?? 'md'],
          },
        ]}
      >
        {props.text}
      </Text>
    );
  },

  TextBlock: ({ props }) => {
    const { colors } = useTheme();
    return (
      <Text
        style={[
          styles.bodyText,
          {
            color: resolveTextToneColor(colors, props.tone),
            fontWeight: props.bold ? '600' : '400',
          },
        ]}
      >
        {props.text}
      </Text>
    );
  },

  StatusBadge: ({ props }) => {
    const { colors } = useTheme();
    const tone = resolveToneColors(colors, props.tone);
    return (
      <View style={[styles.pill, { backgroundColor: tone.bg }]}>
        <Text style={[styles.pillText, { color: tone.fg }]}>{props.label}</Text>
      </View>
    );
  },

  KeyValueRow: ({ props }) => {
    const { colors } = useTheme();
    return (
      <View style={styles.kvRow}>
        <Text style={[styles.kvLabel, { color: colors.textSecondary }]}>
          {props.label}
        </Text>
        <Text
          style={[
            styles.kvValue,
            {
              color: colors.text,
              fontWeight: props.emphasize ? '700' : '500',
            },
          ]}
        >
          {props.value}
        </Text>
      </View>
    );
  },
};

export const { registry: baciJsonRenderRegistry } = defineRegistry(
  merchantAgentCatalog,
  { components }
);
